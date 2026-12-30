// Braucht eine leere Testdatenbank: TEST_DATABASE_URL=postgres://... npm test
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';

if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL fehlt');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.BASE_URL = 'http://test.local';
const { app } = await import('../src/app.js');
const { migrate, one, pool } = await import('../src/db.js');
const { hashPassword } = await import('../src/auth.js');

const H = { origin: 'http://test.local' };
const form = (path, data = {}, cookie = '', h = H) => app.request(path, { method: 'POST', headers: { ...h, cookie }, body: new URLSearchParams(data) });
const api = async (path, data, cookie) => { const r = await app.request('/api/' + path, { method: 'POST', headers: { ...H, cookie, 'content-type': 'application/json' }, body: JSON.stringify(data) }); return { status: r.status, ...(await r.json()) }; };
const cookieOf = r => r.headers.get('set-cookie').split(';')[0];
const signIn = async (login, password) => cookieOf(await form('/login', { login, password }));
const newCard = async slug => { const r = await form('/n/' + slug); return one('select * from cards where token = $1', [r.headers.get('location').split('/').at(-1).split('?')[0]]); };
const page = (x = {}) => ({ name: 'Neu', prize: 'X', kind: 'eis', color: '#112233', font: 'retro', goal: '8', cooldown: '0', logo: 'keep', photo: 'keep', menu_label: 'Karte', show_game: '1', show_box: '1', ask_name: '1', ...x });
let root, A, B, staff;

before(async () => {
  const { rows: [{ n }] } = await pool.query(`select count(*)::int as n from information_schema.tables where table_schema = 'public'`);
  if (n) throw new Error('Die Testdatenbank ist nicht leer. Abbruch, damit keine echten Daten verändert werden.');
  await migrate(); await migrate();
  await pool.query(`insert into users (login, password, role) values ('chef', $1, 'super')`, [await hashPassword('chef-passwort')]);
  root = await signIn('chef', 'chef-passwort');
  const shop = async (name, login) => {
    const t = await (await form('/admin', { name, login, kind: 'cafe' }, root)).text();
    return signIn(login, t.match(new RegExp(`${login} / ([\\w-]+)`))[1]);
  };
  A = await shop('Café Müßig', 'anna'); B = await shop('Bäcker <b>', 'bernd');
  await form('/laden/personal', { login: 'kasse', password: 'kasse-passwort' }, A);
  staff = await signIn('kasse', 'kasse-passwort');
});
after(async () => { await pool.query('drop schema public cascade; create schema public'); await pool.end(); });

test('Stempeln, Sperrzeit, Übertrag, Einlösen, Rückgängig', async () => {
  const k = await newCard('cafe-muessig'), url = `http://test.local/k/${k.token}`;
  assert.equal((await api('karte', { code: url }, staff)).id, k.id);
  assert.equal((await api('karte', { code: k.code.toLowerCase() }, staff)).id, k.id);
  const request = randomUUID();
  assert.equal((await api('stempeln', { id: k.id, amount: 5, request }, staff)).stamps, 5);
  assert.equal((await api('stempeln', { id: k.id, amount: 5, request }, staff)).stamps, 5, 'Wiederholung bucht nicht doppelt');
  const early = await api('stempeln', { id: k.id, amount: 1, request: randomUUID() }, staff);
  assert.equal(early.status, 409); assert.match(early.error, /in 3 Min/);
  assert.equal((await api('einloesen', { id: k.id, request: randomUUID() }, staff)).status, 409);
  await pool.query(`update events set created_at = now() - interval '4 minutes'`);
  await pool.query('update cards set stamps = 7 where id = $1', [k.id]);
  assert.equal((await api('stempeln', { id: k.id, amount: 5, request: randomUUID() }, staff)).stamps, 12);
  const red = await api('einloesen', { id: k.id, request: randomUUID() }, staff);
  assert.equal(red.stamps, 2);
  assert.equal((await api('rueckgaengig', { id: k.id, event: red.undo }, staff)).stamps, 12);
  assert.equal((await api('rueckgaengig', { id: k.id, event: red.undo }, staff)).stamps, 12, 'Doppeltippen nimmt nur einen zurück');
});
test('Gleichzeitige Buchungen ergeben nur eine', async () => {
  const k = await newCard('cafe-muessig');
  const r = await Promise.all(Array.from({ length: 8 }, () => api('stempeln', { id: k.id, amount: 1, request: randomUUID() }, staff)));
  assert.equal(r.filter(x => x.status === 200).length, 1);
  assert.equal((await one('select stamps from cards where id = $1', [k.id])).stamps, 1);
});
test('Läden sind getrennt', async () => {
  const k = await newCard('cafe-muessig');
  assert.equal((await api('karte', { code: `x/k/${k.token}` }, B)).status, 404);
  assert.equal((await api('karte', { code: k.code }, B)).status, 404);
  assert.equal((await api('stempeln', { id: k.id, amount: 1, request: randomUUID() }, B)).status, 404);
  const u = await one(`select id from users where login = 'kasse'`);
  await form(`/laden/personal/${u.id}/sperren`, {}, B);
  assert.equal((await one('select active from users where id = $1', [u.id])).active, true);
  assert.match((await form('/laden/personal', { login: 'kasse', password: 'uebernahme-123' }, B)).headers.get('location'), /taken/);
});
test('Rollen, Herkunft und Eingaben werden geprüft', async () => {
  assert.equal((await api('karte', { code: 'x' }, '')).status, 401);
  assert.equal((await app.request('/laden', { headers: { cookie: staff } })).status, 403);
  assert.equal((await app.request('/admin', { headers: { cookie: A } })).status, 403);
  assert.equal((await form('/logout', {}, A, { origin: 'http://boese.example' })).status, 403);
  assert.equal((await form('/logout', {}, A, {})).status, 403);
  const k = await newCard('cafe-muessig');
  for (const amount of [0, 6, -1, 1.5, '1']) assert.equal((await api('stempeln', { id: k.id, amount, request: randomUUID() }, staff)).status, 400);
  const ok = page();
  assert.match((await form('/laden/gestalten', ok, B)).headers.get('location'), /saved/);
  for (const bad of [{ color: 'red;x' }, { goal: '7' }, { kind: 'constructor' }, { logo: 'data:image/svg+xml;base64,AA' }, { cooldown: '-1' }, { font: 'x;}' }, { instagram: 'a/b' }, { photo: 'data:image/png;base64,' + Buffer.from('<svg onload=x>').toString('base64') }])
    assert.match((await form('/laden/gestalten', { ...ok, ...bad }, B)).headers.get('location'), /invalid/);
});
test('Namen werden maskiert', async () => {
  await form('/laden/gestalten', page({ name: '<script>x</script>', prize: '"><img>', m0: '<script>x', m1: '<script>x', m2: '', m3: '', wifi_name: '<script>x' }), B);
  for (const p of ['', '/karte', '/angebot', '/wlan', '/meinung']) {
    const t = await (await app.request('/n/baecker-b' + p)).text();
    assert.ok(!t.includes('<script>x') && !t.includes('<img>') && t.includes('&lt;script&gt;x'), p);
  }
});
test('Ladenseite: Bilder, Knöpfe, Angaben und Nachrichten', async () => {
  const jpg = Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.alloc(20)]);
  const get = async p => (await app.request('/n/baecker-b' + p));
  await form('/laden/gestalten', page({ photo: 'data:image/jpeg;base64,' + jpg.toString('base64'), ask_bday: '1' }), B);
  const src = (await (await get('')).text()).match(/\/bild\/baecker-b\/photo\?v=\d+/)[0], r = await app.request(src);
  assert.equal(r.headers.get('content-type'), 'image/jpeg'); assert.deepEqual(Buffer.from(await r.arrayBuffer()), jpg);
  assert.equal((await get('/angebot')).status, 404); assert.equal((await get('/wlan')).status, 404);
  assert.equal((await form('/n/baecker-b', { month: '2', day: '30' })).status, 400);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', month: 'numeric', day: 'numeric' }).formatToParts().map(x => [x.type, x.value]));
  const j = await form('/n/baecker-b', { name: 'Mia', month: p.month, day: p.day });
  const token = j.headers.get('location').match(/k\/([\w-]+)/)[1], seen = await api('karte', { code: '/k/' + token }, B);
  assert.match(seen.html, /Karte von Mia/); assert.match(seen.html, /Hat heute Geburtstag/);
  assert.match(await (await app.request('/n/baecker-b', { headers: { cookie: cookieOf(j) } })).text(), /0 von 8 Stempeln/);
  await form('/laden/gestalten', page({ photo: '', ask_name: '' }), B);
  const k = await form('/n/baecker-b', { name: 'Geheim', month: '1', day: '1' });
  const c = await one('select * from cards where token = $1', [k.headers.get('location').match(/k\/([\w-]+)/)[1]]);
  assert.deepEqual([c.first_name, c.bday_month], ['', null], 'Nicht abgefragte Angaben werden nicht gespeichert');
  assert.equal((await app.request(src)).status, 404);
  assert.match((await form('/n/baecker-b/meinung', { body: 'Mehr Kuchen!' })).headers.get('location'), /danke/);
  const m = await one('select * from messages');
  await form(`/laden/meinung/${m.id}/loeschen`, {}, A); assert.ok(await one('select 1 from messages'), 'Fremder Laden darf nicht löschen');
  await form(`/laden/meinung/${m.id}/loeschen`, {}, B); assert.equal(await one('select 1 from messages'), undefined);
});
test('Sperren wirkt sofort, Karte lässt sich löschen', async () => {
  const k = await newCard('cafe-muessig');
  const s = await one(`select id from shops where slug = 'cafe-muessig'`);
  await form(`/admin/${s.id}/sperren`, {}, root);
  assert.equal((await api('stempeln', { id: k.id, amount: 1, request: randomUUID() }, staff)).status, 403);
  assert.equal((await form('/n/cafe-muessig')).status, 403);
  await form(`/admin/${s.id}/freigeben`, {}, root);
  assert.equal((await api('stempeln', { id: k.id, amount: 1, request: randomUUID() }, staff)).status, 200);
  assert.equal((await form(`/k/${k.token}/loeschen`)).status, 200);
  assert.equal((await app.request('/k/' + k.token)).status, 404);
  assert.equal((await app.request('/laden', { headers: { cookie: A } })).status, 200);
  const u = await one(`select id from users where login = 'kasse'`);
  await form(`/laden/personal/${u.id}/sperren`, {}, A);
  assert.equal((await api('karte', { code: 'x' }, staff)).status, 401);
});
test('Betreiber wird nur beim ersten Mal angelegt', async () => {
  const { ensureAdmin } = await import('../src/auth.js');
  await ensureAdmin('zweiter', 'zweites-passwort');
  assert.equal(await one(`select 1 from users where login = 'zweiter'`), undefined);
  await pool.query(`delete from users where role = 'super'`);
  await ensureAdmin('Erster', 'erstes-passwort');
  assert.ok(await signIn('erster', 'erstes-passwort'));
});
test('Übersicht zeigt die letzten 7 Tage, Personal hat eine eigene Seite', async () => {
  const get = async (p, cookie) => { const r = await app.request(p, { headers: { cookie } }); return [r.status, await r.text()]; };
  const [, t] = await get('/laden', A), n = [...t.matchAll(/<li class="(?:max)?"><span>(\d+)<\/span><i/g)].map(x => +x[1]);
  const { sum } = await one(`select coalesce(sum(delta), 0)::int as sum from events e join shops s on s.id = e.shop_id join users u on u.shop_id = s.id and u.role = 'owner'
    where u.login = 'anna' and e.type = 'stamp' and undone_at is null`);
  assert.equal(n.length, 7); assert.equal(n[6], sum); assert.ok(sum > 0);
  assert.match((await get('/laden/personal', A))[1], /kasse/);
  assert.doesNotMatch((await get('/laden/personal', B))[1], /kasse/);
});
test('Einmal-Link setzt das Betreiber-Passwort genau einmal', async () => {
  const { createHash } = await import('node:crypto'), hash = t => createHash('sha256').update(t).digest('hex');
  delete process.env.SETUP_LINK;
  assert.equal((await app.request('/einrichten/geheim')).status, 404);
  process.env.SETUP_LINK = `${hash('geheim')}:${Date.now() - 1}`;
  assert.equal((await app.request('/einrichten/geheim')).status, 404, 'abgelaufen');
  process.env.SETUP_LINK = `${hash('geheim')}:${Date.now() + 60000}`;
  assert.equal((await app.request('/einrichten/falsch')).status, 404);
  assert.equal((await app.request('/einrichten/geheim')).status, 200);
  const pw = 'ganz-neues-passwort';
  assert.equal((await form('/einrichten/geheim', { password: pw, again: 'anders-anders' })).status, 400);
  const r = await Promise.all([1, 2, 3].map(() => form('/einrichten/geheim', { password: pw, again: pw })));
  assert.deepEqual(r.map(x => x.status).sort(), [303, 404, 404]);
  assert.equal((await app.request('/einrichten/geheim')).status, 404);
  assert.equal((await app.request('/admin', { headers: { cookie: await signIn('erster', pw) } })).status, 200);
});
test('Anmeldung wird nach 10 Fehlversuchen gebremst', async () => {
  let r; for (let i = 0; i < 11; i++) r = await form('/login', { login: 'niemand', password: 'falsch' });
  assert.equal(r.status, 429);
});
