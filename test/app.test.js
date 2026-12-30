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
const newCard = async slug => { const r = await form('/n/' + slug); return one('select * from cards where token = $1', [r.headers.get('location').split('/').at(-1)]); };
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
  const ok = { name: 'Neu', prize: 'X', kind: 'eis', color: '#112233', goal: '8', cooldown: '0', logo: '' };
  assert.match((await form('/laden', ok, B)).headers.get('location'), /saved/);
  for (const bad of [{ color: 'red;x' }, { goal: '7' }, { kind: 'constructor' }, { logo: 'data:image/svg+xml;base64,AA' }, { cooldown: '-1' }])
    assert.match((await form('/laden', { ...ok, ...bad }, B)).headers.get('location'), /invalid/);
});
test('Namen werden maskiert', async () => {
  await form('/laden', { name: '<script>x</script>', prize: '"><img>', kind: 'eis', color: '#112233', goal: '8', cooldown: '0', logo: '' }, B);
  const t = await (await app.request('/n/baecker-b')).text();
  assert.ok(!t.includes('<script>x') && !t.includes('<img>') && t.includes('&lt;script&gt;x'));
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
test('Anmeldung wird nach 10 Fehlversuchen gebremst', async () => {
  let r; for (let i = 0; i < 11; i++) r = await form('/login', { login: 'niemand', password: 'falsch' });
  assert.equal(r.status, 429);
});
