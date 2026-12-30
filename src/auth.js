import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { one, pool, tx } from './db.js';

const kdf = promisify(scrypt);
const OPT = { N: 16384, r: 8, p: 5 };
const sha = t => createHash('sha256').update(t).digest('hex');

export const secret = (bytes = 16) => randomBytes(bytes).toString('base64url');

export async function hashPassword(pw) {
  const salt = randomBytes(16);
  return salt.toString('hex') + ':' + (await kdf(pw, salt, 32, OPT)).toString('hex');
}
export async function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await kdf(pw, Buffer.from(salt, 'hex'), 32, OPT), Buffer.from(hash, 'hex'));
}

const dummy = hashPassword(secret());
export async function login(name, pw) {
  const u = await one('select u.* from users u where login = $1 and active', [name]);
  // Auch bei unbekanntem Namen rechnen, damit die Antwortzeit nichts verrät
  const ok = await checkPassword(pw, u?.password ?? (await dummy));
  if (!u || !ok) return null;
  const token = secret(32), days = u.role === 'staff' ? 90 : 14;
  await pool.query(`insert into sessions values ($1, $2, now() + $3 * interval '1 day')`, [sha(token), u.id, days]);
  return { user: u, token, maxAge: days * 86400 };
}
export const sessionUser = token => token
  ? one(`select u.id, u.login, u.role, u.shop_id from sessions s join users u on u.id = s.user_id
         where s.token_hash = $1 and s.expires_at > now() and u.active`, [sha(token)])
  : null;
export const logout = token => pool.query('delete from sessions where token_hash = $1', [sha(token)]);

// Erster Start ohne Konsole: legt den Betreiber an, solange es keinen gibt. Ändert nie ein bestehendes Passwort.
export async function ensureAdmin(name, pw) {
  if (!name || !pw || await one(`select 1 from users where role = 'super'`)) return;
  await pool.query(`insert into users (login, password, role) values ($1, $2, 'super') on conflict do nothing`, [name.toLowerCase(), await hashPassword(pw)]);
  console.log(`Betreiber-Zugang „${name}“ angelegt.`);
}

// Einmal-Link für den Betreiber: SETUP_LINK = "<sha256 des Tokens>:<Ablauf in Millisekunden>"
export async function setupValid(token) {
  const [hash, until] = (process.env.SETUP_LINK ?? '').split(':');
  return /^[0-9a-f]{64}$/.test(hash) && Date.now() < +until && timingSafeEqual(Buffer.from(sha(token), 'hex'), Buffer.from(hash, 'hex'))
    && !(await one('select 1 from setup_used where token_hash = $1', [hash]));
}
export async function setupPassword(token, pw) {
  if (!(await setupValid(token))) return null;
  const h = await hashPassword(pw);
  return tx(async q => {
    // Der Eintrag gelingt nur einmal, auch bei gleichzeitigen Aufrufen
    if (!(await q.query('insert into setup_used (token_hash) values ($1) on conflict do nothing', [sha(token)])).rowCount) return null;
    const { rows: [u] } = await q.query(`update users set password = $1 where id = (select id from users where role = 'super' and active order by created_at limit 1) returning id, login`, [h]);
    if (!u) throw new Error('Kein Betreiber vorhanden');
    await q.query('delete from sessions where user_id = $1', [u.id]);
    return u.login;
  });
}

// Zähler im Speicher: reicht für einen Server. Bei mehreren Instanzen in die Datenbank verlegen.
const hits = new Map();
export function limited(key, max, minutes) {
  const now = Date.now();
  if (hits.size > 5000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
  let h = hits.get(key);
  if (!h || h.until < now) hits.set(key, h = { n: 0, until: now + minutes * 60000 });
  return ++h.n > max;
}
