import { readFileSync } from 'node:fs';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { checkPassword, hashPassword, limited, login, logout, secret, sessionUser } from './auth.js';
import { many, one, pool, tx } from './db.js';
import { icon } from './icon.js';
import { createCard, findCard, redeem, Refused, stamp, undo, undoable } from './stamps.js';
import * as v from './views.js';

export const BASE = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
const ORIGIN = new URL(BASE).origin, SECURE = BASE.startsWith('https:');
const cookie = maxAge => ({ path: '/', httpOnly: true, sameSite: 'Lax', secure: SECURE, maxAge });
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const LOGIN = /^[a-z0-9._@-]{3,40}$/;
const read = p => readFileSync(new URL(p, import.meta.url));

export const app = new Hono();

app.use(async (c, next) => {
  await next();
  c.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
  c.header('Permissions-Policy', 'camera=(self)');
  if (SECURE) c.header('Strict-Transport-Security', 'max-age=31536000');
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
});
app.use(bodyLimit({ maxSize: 300 * 1024 }));
// Schutz vor fremden Webseiten, die Formulare im Namen des Nutzers absenden
app.use(async (c, next) => {
  if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header('origin') !== ORIGIN) return c.text('Anfrage abgelehnt', 403);
  await next();
});
app.onError((e, c) => {
  const api = c.req.path.startsWith('/api/');
  if (e instanceof Refused) return api ? c.json({ error: e.message }, e.status) : c.html(v.plain('Nicht möglich', e.message), e.status);
  if (e.getResponse) return e.getResponse();
  console.error(e);
  return api ? c.json({ error: 'Serverfehler. Bitte noch einmal versuchen.' }, 500) : c.html(v.plain('Fehler', 'Bitte noch einmal versuchen.'), 500);
});
app.notFound(c => c.html(v.plain('Nicht gefunden', 'Diese Seite gibt es nicht.'), 404));

const ip = c => process.env.TRUST_PROXY === '1'
  ? c.req.header('x-forwarded-for')?.split(',').at(-1).trim() ?? '?'
  : (c.env?.incoming ? getConnInfo(c).remote.address : '?');
const str = (b, k, max = 200) => (typeof b[k] === 'string' ? b[k].trim() : '').slice(0, max);
const isDup = e => e.code === '23505';

// Statische Dateien
for (const [path, file, type] of [
  ['/app.css', '../public/app.css', 'text/css'], ['/card.js', '../public/card.js', 'text/javascript'],
  ['/scan.js', '../public/scan.js', 'text/javascript'], ['/shop.js', '../public/shop.js', 'text/javascript'],
  ['/jsqr.js', '../node_modules/jsqr/dist/jsQR.js', 'text/javascript'],
  ['/figtree.woff2', '../node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2', 'font/woff2'],
]) {
  const body = read(file);
  app.get(path, c => c.body(body, 200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=300' }));
}
const png = (c, size, bg) => c.body(icon(size, bg, v.onColor(bg)), 200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' });
app.get('/icon.png', c => png(c, 180, '#222222'));
app.get('/icon/:file{[a-z0-9-]+-(180|512)\\.png}', async c => {
  const [, slug, size] = c.req.param('file').match(/^(.+)-(180|512)\.png$/);
  const s = await one('select color from shops where slug = $1', [slug]);
  return s ? png(c, +size, s.color) : c.notFound();
});
app.get('/health', async c => { await pool.query('select 1'); return c.text('ok'); });
for (const [path, title] of [['impressum', 'Impressum'], ['datenschutz', 'Datenschutz']]) {
  const text = read(`../content/${path}.txt`).toString();
  app.get('/' + path, c => c.html(v.textPage(title, text)));
}

// Kunden
const shopBySlug = slug => one('select * from shops where slug = $1', [slug]);
const cardCookie = shop => 'karte_' + shop.slug;
const owned = (c, shop) => one('select * from cards where shop_id = $1 and token = $2', [shop.id, getCookie(c, cardCookie(shop)) ?? '']);

app.get('/n/:slug', async c => {
  const shop = await shopBySlug(c.req.param('slug'));
  if (!shop) return c.notFound();
  const card = await owned(c, shop);
  return card ? c.redirect('/k/' + card.token) : c.html(v.joinPage(shop));
});
app.post('/n/:slug', async c => {
  const shop = await shopBySlug(c.req.param('slug'));
  if (!shop) return c.notFound();
  if (!shop.active) throw new Refused('Dieser Laden vergibt gerade keine Karten.', 403);
  let card = await owned(c, shop);
  if (!card) {
    // Großzügig, weil viele Kunden dasselbe WLAN oder Mobilfunknetz teilen
    if (limited('join:' + ip(c), 60, 10)) throw new Refused('Zu viele neue Karten. Bitte in ein paar Minuten noch einmal versuchen.', 429);
    card = await createCard(shop.id);
  }
  setCookie(c, cardCookie(shop), card.token, cookie(34560000));
  return c.redirect('/k/' + card.token, 303);
});
const cardAndShop = async token => {
  const card = await one('select * from cards where token = $1', [token]);
  return card && { card, shop: await one('select * from shops where id = $1', [card.shop_id]) };
};
const cardQr = card => v.qrSvg(`${BASE}/k/${card.token}`);
app.get('/k/:token', async c => {
  const r = await cardAndShop(c.req.param('token'));
  return r ? c.html(v.cardPage(r.shop, r.card, await cardQr(r.card))) : c.notFound();
});
app.get('/k/:token/karte', async c => {
  const r = await cardAndShop(c.req.param('token'));
  return r ? c.html(v.cardView(r.shop, r.card, await cardQr(r.card))) : c.notFound();
});
app.get('/k/:token/manifest.json', async c => {
  const r = await cardAndShop(c.req.param('token'));
  if (!r) return c.notFound();
  return c.json({ name: r.shop.name, short_name: r.shop.name, start_url: '/k/' + r.card.token, scope: '/', display: 'standalone', background_color: r.shop.color, theme_color: r.shop.color,
    icons: [180, 512].map(s => ({ src: `/icon/${r.shop.slug}-${s}.png`, sizes: `${s}x${s}`, type: 'image/png' })) });
});
app.post('/k/:token/loeschen', async c => {
  const r = await cardAndShop(c.req.param('token'));
  if (!r) return c.notFound();
  await pool.query('delete from cards where id = $1', [r.card.id]);
  deleteCookie(c, cardCookie(r.shop), { path: '/' });
  return c.html(v.plain('Karte gelöscht', 'Ihre Karte wurde gelöscht.'));
});

// Anmeldung
const home = u => ({ super: '/admin', owner: '/laden', staff: '/scan' })[u.role];
const MSG = {
  saved: { text: 'Gespeichert.' }, staff: { text: 'Zugang gespeichert.' }, pw: { text: 'Passwort geändert.' },
  invalid: { text: 'Bitte die Eingaben prüfen.', bad: true }, taken: { text: 'Dieser Benutzername ist schon vergeben.', bad: true },
  wrong: { text: 'Das bisherige Passwort stimmt nicht.', bad: true },
};
const msg = c => MSG[c.req.query('m')];
app.get('/', async c => {
  const u = await sessionUser(getCookie(c, 'sitzung'));
  return c.redirect(u ? home(u) : '/login');
});
app.get('/login', c => c.html(v.loginPage()));
app.post('/login', async c => {
  const b = await c.req.parseBody(), name = str(b, 'login', 40).toLowerCase(), pw = typeof b.password === 'string' ? b.password.slice(0, 200) : '';
  if (limited('login:' + ip(c), 60, 15) || limited(`login:${ip(c)}:${name}`, 10, 15))
    return c.html(v.loginPage({ text: 'Zu viele Versuche. Bitte in 15 Minuten noch einmal.', bad: true }), 429);
  const r = await login(name, pw);
  if (!r) return c.html(v.loginPage({ text: 'Benutzername oder Passwort stimmt nicht.', bad: true }), 401);
  setCookie(c, 'sitzung', r.token, cookie(r.maxAge));
  return c.redirect(home(r.user), 303);
});
app.post('/logout', async c => {
  const t = getCookie(c, 'sitzung');
  if (t) await logout(t);
  deleteCookie(c, 'sitzung', { path: '/' });
  return c.redirect('/login', 303);
});

const need = (...roles) => async (c, next) => {
  const u = await sessionUser(getCookie(c, 'sitzung')), api = c.req.path.startsWith('/api/');
  if (!u) return api ? c.json({ error: 'Bitte neu anmelden.' }, 401) : c.redirect('/login', 303);
  if (!roles.includes(u.role)) return api ? c.json({ error: 'Kein Zugriff.' }, 403) : c.html(v.plain('Kein Zugriff', 'Dafür fehlt die Berechtigung.'), 403);
  c.set('user', u);
  if (u.shop_id) c.set('shop', await one('select * from shops where id = $1', [u.shop_id]));
  await next();
};
const all = need('super', 'owner', 'staff'), team = need('owner', 'staff'), owner = need('owner'), admin = need('super');

app.get('/konto', all, c => c.html(v.accountPage(c.get('user'), c.get('shop'), msg(c))));
app.post('/konto', all, async c => {
  const b = await c.req.parseBody(), u = c.get('user'), { password } = await one('select password from users where id = $1', [u.id]);
  if (limited('pw:' + u.id, 10, 15)) throw new Refused('Zu viele Versuche. Bitte in 15 Minuten noch einmal.', 429);
  if (!goodPw(b.password)) return c.redirect('/konto?m=invalid', 303);
  if (!(await checkPassword(String(b.old ?? '').slice(0, 200), password))) return c.redirect('/konto?m=wrong', 303);
  await setPassword(u.id, b.password);
  const r = await login(u.login, b.password);
  setCookie(c, 'sitzung', r.token, cookie(r.maxAge));
  return c.redirect('/konto?m=pw', 303);
});
const goodPw = p => typeof p === 'string' && p.length >= 10 && p.length <= 200;
async function setPassword(userId, pw) {
  const h = await hashPassword(pw);
  await tx(async q => {
    await q.query('update users set password = $2 where id = $1', [userId, h]);
    await q.query('delete from sessions where user_id = $1', [userId]);
  });
}

// Kasse
app.get('/scan', team, c => c.html(v.scanPage(c.get('shop'), c.get('user'))));
const reply = async (c, card) => {
  const shop = c.get('shop');
  return c.json({ id: card.id, stamps: card.stamps, full: card.stamps >= shop.goal, undo: await undoable(card.id), html: String(await v.cardView(shop, card)) });
};
const body = async c => { try { return (await c.req.json()) ?? {}; } catch { throw new Refused('Ungültige Anfrage.', 400); } };
const ids = (...x) => { if (!x.every(i => typeof i === 'string' && UUID.test(i))) throw new Refused('Ungültige Anfrage.', 400); };
app.post('/api/karte', team, async c => {
  const b = await body(c);
  if (!c.get('shop').active) throw new Refused('Dieser Laden ist derzeit gesperrt.', 403);
  const card = await findCard(c.get('user').shop_id, String(b.code ?? '').slice(0, 300));
  if (!card) throw new Refused('Das ist keine Karte von diesem Laden.', 404);
  return reply(c, card);
});
app.post('/api/stempeln', team, async c => {
  const b = await body(c); ids(b.id, b.request);
  if (!Number.isInteger(b.amount) || b.amount < 1 || b.amount > 5) throw new Refused('1 bis 5 Stempel sind möglich.', 400);
  return reply(c, await stamp(c.get('user'), b.id, b.amount, b.request));
});
app.post('/api/einloesen', team, async c => {
  const b = await body(c); ids(b.id, b.request);
  return reply(c, await redeem(c.get('user'), b.id, b.request));
});
app.post('/api/rueckgaengig', team, async c => {
  const b = await body(c); ids(b.id);
  if (!/^\d{1,18}$/.test(b.event)) throw new Refused('Ungültige Anfrage.', 400);
  return reply(c, await undo(c.get('user'), b.id, b.event));
});

// Ladenverwaltung
app.get('/laden', owner, async c => {
  const shop = c.get('shop'), a = [shop.id];
  const [stats, staff, log] = await Promise.all([
    one(`select (select count(*) from cards where shop_id = $1)::int as cards,
      (select coalesce(sum(delta), 0) from events where shop_id = $1 and type = 'stamp' and undone_at is null and created_at > now() - interval '30 days')::int as stamps,
      (select count(*) from events where shop_id = $1 and type = 'redeem' and undone_at is null and created_at > now() - interval '30 days')::int as redeemed,
      (select count(*) from (select card_id from events where shop_id = $1 and card_id is not null and type = 'stamp' and undone_at is null
        group by card_id having count(distinct (created_at at time zone 'Europe/Berlin')::date) > 1) x)::int as regulars`, a),
    many(`select id, login, active from users where shop_id = $1 and role = 'staff' order by login`, a),
    many(`select e.*, u.login, k.code from events e left join users u on u.id = e.user_id left join cards k on k.id = e.card_id
      where e.shop_id = $1 order by e.id desc limit 15`, a),
  ]);
  return c.html(v.shopPage({ shop, user: c.get('user'), m: msg(c), stats, staff, log }));
});
app.post('/laden', owner, async c => {
  const b = await c.req.parseBody(), name = str(b, 'name', 40), prize = str(b, 'prize', 60), logo = str(b, 'logo', 200000), cd = str(b, 'cooldown', 5);
  const ok = name && prize && Object.hasOwn(v.KINDS, b.kind) && /^#[0-9a-f]{6}$/i.test(b.color) && ['6', '8', '10', '12'].includes(b.goal)
    && /^\d+$/.test(cd) && +cd <= 1440 && (logo === '' || /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(logo));
  if (!ok) return c.redirect('/laden?m=invalid', 303);
  await pool.query('update shops set name=$2, prize=$3, kind=$4, color=$5, goal=$6, cooldown_min=$7, logo=$8 where id=$1',
    [c.get('shop').id, name, prize, b.kind, b.color.toLowerCase(), +b.goal, +cd, logo]);
  return c.redirect('/laden?m=saved', 303);
});
app.get('/laden/aushang', owner, async c => {
  const shop = c.get('shop');
  return c.html(v.posterPage(shop, await v.qrSvg(`${BASE}/n/${shop.slug}`)));
});
app.post('/laden/personal', owner, async c => {
  const b = await c.req.parseBody(), name = str(b, 'login', 41).toLowerCase(), shopId = c.get('shop').id;
  if (!LOGIN.test(name) || !goodPw(b.password)) return c.redirect('/laden?m=invalid', 303);
  const old = await one('select id, shop_id, role from users where login = $1', [name]);
  if (old && (old.shop_id !== shopId || old.role !== 'staff')) return c.redirect('/laden?m=taken', 303);
  if (old) await setPassword(old.id, b.password);
  else try {
    await pool.query(`insert into users (shop_id, login, password, role) values ($1, $2, $3, 'staff')`, [shopId, name, await hashPassword(b.password)]);
  } catch (e) { if (isDup(e)) return c.redirect('/laden?m=taken', 303); throw e; }
  return c.redirect('/laden?m=staff', 303);
});
app.post('/laden/personal/:id/:what{sperren|freigeben}', owner, async c => {
  ids(c.req.param('id'));
  const on = c.req.param('what') === 'freigeben';
  await tx(async q => {
    const r = await q.query(`update users set active = $3 where id = $1 and shop_id = $2 and role = 'staff'`, [c.req.param('id'), c.get('shop').id, on]);
    if (r.rowCount && !on) await q.query('delete from sessions where user_id = $1', [c.req.param('id')]);
  });
  return c.redirect('/laden?m=staff', 303);
});

// Betreiber
const adminView = async (c, m) => c.html(v.adminPage({ user: c.get('user'), m, shops: await many(`select s.*,
  (select count(*) from cards where shop_id = s.id)::int as cards,
  (select coalesce(sum(delta), 0) from events where shop_id = s.id and type = 'stamp' and undone_at is null and created_at > now() - interval '30 days')::int as stamps,
  (select string_agg(login, ', ') from users where shop_id = s.id and role = 'owner') as owner from shops s order by s.name`) }));
const slugify = s => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'laden';
app.get('/admin', admin, c => adminView(c, msg(c)));
app.post('/admin', admin, async c => {
  const b = await c.req.parseBody(), name = str(b, 'name', 40), log = str(b, 'login', 41).toLowerCase(), pw = secret(12);
  if (!name || !LOGIN.test(log) || !Object.hasOwn(v.KINDS, b.kind)) return c.redirect('/admin?m=invalid', 303);
  const hash = await hashPassword(pw), slug = slugify(name);
  try {
    await tx(async q => {
      const free = !(await q.query('select 1 from shops where slug = $1', [slug])).rowCount;
      const { rows: [s] } = await q.query('insert into shops (slug, name, kind, prize) values ($1, $2, $3, $4) returning id',
        [free ? slug : `${slug}-${secret(3).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`, name, b.kind, v.KINDS[b.kind].prize]);
      await q.query(`insert into users (shop_id, login, password, role) values ($1, $2, $3, 'owner')`, [s.id, log, hash]);
    });
  } catch (e) { if (isDup(e)) return c.redirect('/admin?m=taken', 303); throw e; }
  return adminView(c, { text: `Laden angelegt. Zugang: ${log} / ${pw} (wird nur jetzt angezeigt)` });
});
app.post('/admin/passwort', admin, async c => {
  const b = await c.req.parseBody(), u = await one(`select id, login from users where login = $1 and role = 'owner'`, [str(b, 'login', 40).toLowerCase()]);
  if (!u) return c.redirect('/admin?m=invalid', 303);
  const pw = secret(12);
  await setPassword(u.id, pw);
  return adminView(c, { text: `Neues Passwort für ${u.login}: ${pw} (wird nur jetzt angezeigt)` });
});
app.post('/admin/:id/:what{sperren|freigeben}', admin, async c => {
  ids(c.req.param('id'));
  await pool.query('update shops set active = $2 where id = $1', [c.req.param('id'), c.req.param('what') === 'freigeben']);
  return c.redirect('/admin?m=saved', 303);
});
