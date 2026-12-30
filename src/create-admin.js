// Legt den Betreiber-Zugang an oder setzt sein Passwort zurück: npm run admin -- meinname
import { hashPassword, secret } from './auth.js';
import { migrate, one, pool } from './db.js';

const name = process.argv[2]?.toLowerCase();
if (!/^[a-z0-9._@-]{3,40}$/.test(name ?? '')) { console.error('Aufruf: npm run admin -- benutzername'); process.exit(1); }
await migrate();
const pw = secret(12);
const u = await one(`insert into users (login, password, role) values ($1, $2, 'super')
  on conflict (login) do update set password = excluded.password where users.role = 'super' returning id`, [name, await hashPassword(pw)]);
if (u) {
  await pool.query('delete from sessions where user_id = $1', [u.id]);
  console.log(`Betreiber: ${name}\nPasswort:  ${pw}\nBitte notieren, es wird nicht noch einmal angezeigt.`);
} else { console.error('Dieser Benutzername gehört schon zu einem Laden.'); process.exitCode = 1; }
await pool.end();
