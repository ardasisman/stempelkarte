import { readFileSync } from 'node:fs';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { checkPassword, hashPassword, limited, login, logout, secret, sessionUser, setupPassword, setupValid } from './auth.js';
import { many, one, pool, tx } from './db.js';
import { icon } from './icon.js';
import { createCard, findCard, redeem, Refused, stamp, undo, undoable } from './stamps.js';
import * as v from './views.js';

export const BASE = (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000').replace(/\/+$/, '');
const ORIGIN = new URL(BASE).origin, SECURE = BASE.startsWith('https:');
const cookie = maxAge => ({ path: '/', httpOnly: true, sameSite: 'Lax', secure: SECURE, maxAge });
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const LOGIN = /^[a-z0-9._@-]{3,40}$/;
const read = p => readFileSync(new URL(p, import.meta.url));

export const app = new Hono();

app.use(async (c, next) => {
  await next();
  c.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'same-origin');
  c.header('Permissions-Policy', 'camera=(self)');
  if (SECURE) c.header('Strict-Transport-Security', 'max-age=31536000');
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
});
app.use(bodyLimit({ maxSize: 1024 * 1024 }));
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

// 1 = letzter Eintrag in X-Forwarded-For, den der eigene Proxy anhängt.
// render = Angabe von Cloudflare. Render übernimmt fremde Einträge in X-Forwarded-For, der erste ist also fälschbar.
const ip = c => {
  const proxy = process.env.TRUST_PROXY;
  if (proxy === 'render') return c.req.header('cf-connecting-ip') ?? '?';
  if (proxy === '1') return c.req.header('x-forwarded-for')?.split(',').at(-1).trim() ?? '?';
  return c.env?.incoming ? getConnInfo(c).remote.address : '?';
};
const str = (b, k, max = 200) => (typeof b[k] === 'string' ? b[k].trim() : '').slice(0, max);
const isDup = e => e.code === '23505';

// Statische Dateien
for (const [path, file, type] of [
  ['/app.css', '../public/app.css', 'text/css'], ['/card.js', '../public/card.js', 'text/javascript'],
  ['/scan.js', '../public/scan.js', 'text/javascript'], ['/shop.js', '../public/shop.js', 'text/javascript'],
  ['/sudoku.js', '../public/sudoku.js', 'text/javascript'],
  ...['shrikhand', 'pacifico'].map(f => [`/${f}.woff2`, `../node_modules/@fontsource/${f}/files/${f}-latin-400-normal.woff2`, 'font/woff2']),
  ['/playfair.woff2', '../node_modules/@fontsource/playfair-display/files/playfair-display-latin-800-normal.woff2', 'font/woff2'],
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
app.get('/bild/:slug/:kind{logo|photo}', async c => {
  const r = await one('select i.mime, i.data from images i join shops s on s.id = i.shop_id where s.slug = $1 and i.kind = $2', [c.req.param('slug'), c.req.param('kind')]);
  return r ? c.body(r.data, 200, { 'Content-Type': r.mime, 'Cache-Control': 'public, max-age=31536000, immutable' }) : c.notFound();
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

const HUB = { danke: { text: 'Danke für Ihre Nachricht!' } };
const withShop = fn => async c => { const shop = await shopBySlug(c.req.param('slug')); return shop ? fn(c, shop) : c.notFound(); };
app.get('/n/:slug', withShop(async (c, shop) => c.html(v.hubPage(shop, await owned(c, shop), HUB[c.req.query('m')]))));
app.get('/n/:slug/karte', withShop(async (c, shop) => {
  const card = await owned(c, shop);
  if (card) return c.redirect('/k/' + card.token);
  return shop.active ? c.html(v.joinPage(shop)) : c.redirect('/n/' + shop.slug);
}));
app.get('/n/:slug/angebot', withShop((c, shop) => shop.menu.length ? c.html(v.offerPage(shop)) : c.notFound()));
app.get('/n/:slug/wlan', withShop((c, shop) => shop.wifi_name ? c.html(v.wifiPage(shop)) : c.notFound()));
app.get('/n/:slug/sudoku', withShop((c, shop) => shop.show_game ? c.html(v.gamePage(shop)) : c.notFound()));
app.get('/n/:slug/meinung', withShop((c, shop) => shop.show_box ? c.html(v.boxPage(shop)) : c.notFound()));
app.post('/n/:slug/meinung', withShop(async (c, shop) => {
  if (!shop.show_box || !shop.active) return c.notFound();
  const text = str(await c.req.parseBody(), 'body', 1000);
  if (!text) return c.redirect(`/n/${shop.slug}/meinung`, 303);
  if (limited(`box:${shop.id}:${ip(c)}`, 5, 60)) throw new Refused('Zu viele Nachrichten. Bitte später noch einmal versuchen.', 429);
  await pool.query('insert into messages (shop_id, body) values ($1, $2)', [shop.id, text]);
  return c.redirect(`/n/${shop.slug}?m=danke`, 303);
}));
app.post('/n/:slug', withShop(async (c, shop) => {
  if (!shop.active) throw new Refused('Dieser Laden vergibt gerade keine Karten.', 403);
  let card = await owned(c, shop);
  if (card) return c.redirect('/k/' + card.token, 303);
  // Nur speichern, was der Laden auch abfragt
  const b = await c.req.parseBody(), info = { name: shop.ask_name ? str(b, 'name', 40) : '' };
  if (shop.ask_bday && (b.month || b.day)) {
    const month = +b.month, day = +b.day, d = new Date(Date.UTC(2024, month - 1, day)); // Schaltjahr, damit der 29.2. gilt
    if (!Number.isInteger(month) || !Number.isInteger(day) || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day)
      return c.html(v.joinPage(shop, { text: 'Bitte einen gültigen Geburtstag wählen oder beide Felder leer lassen.', bad: true }), 400);
    Object.assign(info, { month, day });
  }
  // Großzügig, weil viele Kunden dasselbe WLAN oder Mobilfunknetz teilen
  if (limited('join:' + ip(c), 60, 10)) throw new Refused('Zu viele neue Karten. Bitte in ein paar Minuten noch einmal versuchen.', 429);
  card = await createCard(shop.id, info);
  setCookie(c, cardCookie(shop), card.token, cookie(34560000));
  return c.redirect(`/k/${card.token}?neu=1`, 303);
}));
const cardAndShop = async token => {
  const card = await one('select * from cards where token = $1', [token]);
  return card && { card, shop: await one('select * from shops where id = $1', [card.shop_id]) };
};
const cardQr = card => v.qrSvg(`${BASE}/k/${card.token}`);
app.get('/k/:token', async c => {
  const r = await cardAndShop(c.req.param('token'));
  if (!r) return c.notFound();
  // Auf dem iPhone hat die App vom Startbildschirm eigene Cookies, deshalb hier nachtragen
  if (c.req.query('app') && !getCookie(c, cardCookie(r.shop))) setCookie(c, cardCookie(r.shop), r.card.token, cookie(34560000));
  return c.html(v.cardPage(r.shop, r.card, await cardQr(r.card), !!c.req.query('neu')));
});
app.get('/k/:token/karte', async c => {
  const r = await cardAndShop(c.req.param('token'));
  return r ? c.html(v.passView(r.shop, r.card, await cardQr(r.card))) : c.notFound();
});
app.get('/k/:token/manifest.json', async c => {
  const r = await cardAndShop(c.req.param('token'));
  if (!r) return c.notFound();
  return c.json({ name: r.shop.name, short_name: r.shop.name, start_url: `/k/${r.card.token}?app=1`, scope: '/', display: 'standalone', background_color: r.shop.color, theme_color: r.shop.color,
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
  if (limited('login:' + ip(c), 60, 15) || limited(`login:${ip(c)}:${name}`, 10, 15) || limited('konto:' + name, 100, 15))
    return c.html(v.loginPage({ text: 'Zu viele Versuche. Bitte in 15 Minuten noch einmal.', bad: true }), 429);
  const r = await login(name, pw);
  if (!r) return c.html(v.loginPage({ text: 'Benutzername oder Passwort stimmt nicht.', bad: true }), 401);
  setCookie(c, 'sitzung', r.token, cookie(r.maxAge));
  return c.redirect(home(r.user), 303);
});
const LINK_DEAD = 'Dieser Link ist abgelaufen oder wurde schon benutzt.';
app.get('/einrichten/:token', async c => (await setupValid(c.req.param('token'))) ? c.html(v.setupPage()) : c.html(v.plain('Link ungültig', LINK_DEAD), 404));
app.post('/einrichten/:token', async c => {
  if (limited('setup:' + ip(c), 20, 15)) throw new Refused('Zu viele Versuche. Bitte in 15 Minuten noch einmal.', 429);
  const token = c.req.param('token'), b = await c.req.parseBody();
  if (!(await setupValid(token))) throw new Refused(LINK_DEAD, 404);
  if (!goodPw(b.password)) return c.html(v.setupPage({ text: 'Bitte mindestens 10 Zeichen verwenden.', bad: true }), 400);
  if (b.password !== b.again) return c.html(v.setupPage({ text: 'Die beiden Passwörter sind nicht gleich.', bad: true }), 400);
  const name = await setupPassword(token, b.password);
  if (!name) throw new Refused(LINK_DEAD, 404);
  const r = await login(name, b.password);
  setCookie(c, 'sitzung', r.token, cookie(r.maxAge));
  return c.redirect('/admin', 303);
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
const berlinDay = () => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', month: 'numeric', day: 'numeric' }).formatToParts(); return ['month', 'day'].map(t => p.find(x => x.type === t).value).join('-'); };
const reply = async (c, card) => {
  const shop = c.get('shop');
  return c.json({ id: card.id, stamps: card.stamps, full: card.stamps >= shop.goal, undo: await undoable(card.id), html: String(await v.cardView(shop, { ...card, birthday: !!card.bday_day && berlinDay() === `${card.bday_month}-${card.bday_day}` })) });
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
  const [stats, week, log, messages] = await Promise.all([
    one(`select (select count(*) from cards where shop_id = $1)::int as cards,
      (select count(*) from users where shop_id = $1 and role = 'staff' and active)::int as staff,
      (select count(*) from events where shop_id = $1 and type = 'redeem' and undone_at is null and created_at > now() - interval '30 days')::int as redeemed,
      (select count(*) from (select card_id from events where shop_id = $1 and card_id is not null and type = 'stamp' and undone_at is null
        group by card_id having count(distinct (created_at at time zone 'Europe/Berlin')::date) > 1) x)::int as regulars`, a),
    many(`select extract(isodow from d)::int as day, coalesce(sum(e.delta), 0)::int as n
      from generate_series((now() at time zone 'Europe/Berlin')::date - 6, (now() at time zone 'Europe/Berlin')::date, interval '1 day') d
      left join events e on e.shop_id = $1 and e.type = 'stamp' and e.undone_at is null and (e.created_at at time zone 'Europe/Berlin')::date = d::date
      group by d order by d`, a),
    many(`select e.*, u.login, k.code from events e left join users u on u.id = e.user_id left join cards k on k.id = e.card_id
      where e.shop_id = $1 order by e.id desc limit 15`, a),
    many('select id, body, created_at from messages where shop_id = $1 order by id desc limit 50', a),
  ]);
  return c.html(v.shopPage({ shop, user: c.get('user'), m: msg(c), stats, week, log, messages }));
});
app.post('/laden/meinung/:id{\\d{1,18}}/loeschen', owner, async c => {
  await pool.query('delete from messages where id = $1 and shop_id = $2', [c.req.param('id'), c.get('shop').id]);
  return c.redirect('/laden', 303);
});
app.get('/laden/gestalten', owner, c => c.html(v.designPage(c.get('shop'), c.get('user'), msg(c))));
// 'keep' = unverändert, '' = entfernen, sonst Data-URL aus dem Browser. Geprüft wird der Inhalt, nicht der Name.
function parseImage(x) {
  if (x === 'keep' || x === '') return x;
  const m = typeof x === 'string' && x.length < 600000 && /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/]+=*)$/.exec(x);
  if (!m) return null;
  const data = Buffer.from(m[1], 'base64'), hex = data.subarray(0, 8).toString('hex');
  const mime = hex === '89504e470d0a1a0a' ? 'image/png' : hex.startsWith('ffd8ff') ? 'image/jpeg' : null;
  return mime && { data, mime };
}
app.post('/laden/gestalten', owner, async c => {
  const b = await c.req.parseBody({ all: true }), id = c.get('shop').id, cd = str(b, 'cooldown', 5), ig = str(b, 'instagram', 31);
  const name = str(b, 'name', 40), prize = str(b, 'prize', 60), label = str(b, 'menu_label', 30);
  const imgs = { logo: parseImage(b.logo), photo: parseImage(b.photo) };
  const cols = [40, 60, 20, 200].map((max, i) => [b['m' + i] ?? []].flat().map(x => typeof x === 'string' ? x.trim().slice(0, max) : ''));
  const menu = cols[1].map((_, r) => cols.map(col => col[r] ?? '')).filter(r => r[1]);
  const ok = name && prize && label && Object.hasOwn(v.KINDS, b.kind) && Object.hasOwn(v.FONTS, b.font) && /^#[0-9a-f]{6}$/i.test(b.color)
    && ['6', '8', '10', '12'].includes(b.goal) && /^\d+$/.test(cd) && +cd <= 1440 && /^[A-Za-z0-9._]{0,30}$/.test(ig)
    && menu.length <= 150 && imgs.logo !== null && imgs.photo !== null;
  if (!ok) return c.redirect('/laden/gestalten?m=invalid', 303);
  await tx(async q => {
    await q.query(`update shops set name=$2, prize=$3, kind=$4, color=$5, goal=$6, cooldown_min=$7, tagline=$8, font=$9, menu_label=$10, menu=$11,
      wifi_name=$12, wifi_pass=$13, instagram=$14, show_game=$15, show_box=$16, ask_name=$17, ask_bday=$18 where id=$1`,
    [id, name, prize, b.kind, b.color.toLowerCase(), +b.goal, +cd, str(b, 'tagline', 60), b.font, label, JSON.stringify(menu),
      str(b, 'wifi_name', 32), str(b, 'wifi_pass', 63), ig, b.show_game === '1', b.show_box === '1', b.ask_name === '1', b.ask_bday === '1']);
    for (const [kind, x] of Object.entries(imgs)) {
      if (x === 'keep') continue;
      if (x === '') await q.query('delete from images where shop_id = $1 and kind = $2', [id, kind]);
      else await q.query(`insert into images values ($1, $2, $3, $4) on conflict (shop_id, kind) do update set mime = excluded.mime, data = excluded.data`, [id, kind, x.mime, x.data]);
      await q.query(`update shops set ${kind}_v = $2 where id = $1`, [id, x === '' ? 0 : Math.floor(Date.now() / 1000)]);
    }
  });
  return c.redirect('/laden/gestalten?m=saved', 303);
});
app.get('/laden/aushang', owner, async c => {
  const shop = c.get('shop');
  return c.html(v.posterPage(shop, await v.qrSvg(`${BASE}/n/${shop.slug}`)));
});
app.get('/laden/personal', owner, async c => c.html(v.staffPage({ shop: c.get('shop'), user: c.get('user'), m: msg(c),
  staff: await many(`select id, login, active from users where shop_id = $1 and role = 'staff' order by login`, [c.get('shop').id]) })));
app.post('/laden/personal', owner, async c => {
  const b = await c.req.parseBody(), name = str(b, 'login', 41).toLowerCase(), shopId = c.get('shop').id;
  if (!LOGIN.test(name) || !goodPw(b.password)) return c.redirect('/laden/personal?m=invalid', 303);
  const old = await one('select id, shop_id, role from users where login = $1', [name]);
  if (old && (old.shop_id !== shopId || old.role !== 'staff')) return c.redirect('/laden/personal?m=taken', 303);
  if (old) await setPassword(old.id, b.password);
  else try {
    await pool.query(`insert into users (shop_id, login, password, role) values ($1, $2, $3, 'staff')`, [shopId, name, await hashPassword(b.password)]);
  } catch (e) { if (isDup(e)) return c.redirect('/laden/personal?m=taken', 303); throw e; }
  return c.redirect('/laden/personal?m=staff', 303);
});
app.post('/laden/personal/:id/:what{sperren|freigeben}', owner, async c => {
  ids(c.req.param('id'));
  const on = c.req.param('what') === 'freigeben';
  await tx(async q => {
    const r = await q.query(`update users set active = $3 where id = $1 and shop_id = $2 and role = 'staff'`, [c.req.param('id'), c.get('shop').id, on]);
    if (r.rowCount && !on) await q.query('delete from sessions where user_id = $1', [c.req.param('id')]);
  });
  return c.redirect('/laden/personal?m=staff', 303);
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
