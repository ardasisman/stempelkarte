import { readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';

if (!process.env.DATABASE_URL || !(process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL)) {
  console.error('DATABASE_URL und BASE_URL werden gebraucht, siehe .env.example');
  process.exit(1);
}
const { app, BASE } = await import('./app.js');
const { ensureAdmin } = await import('./auth.js');
const { cleanup, migrate, pool } = await import('./db.js');

for (const f of ['impressum', 'datenschutz'])
  if (readFileSync(new URL(`../content/${f}.txt`, import.meta.url), 'utf8').includes('AUSFÜLLEN')) console.warn(`Achtung: content/${f}.txt ist noch nicht ausgefüllt.`);
if (!BASE.startsWith('https:')) console.warn('Achtung: Ohne https funktioniert die Kamera nur auf localhost.');

await migrate();
await ensureAdmin(process.env.ADMIN_LOGIN, process.env.ADMIN_PASSWORD);
const tidy = () => cleanup().catch(e => console.error('Aufräumen:', e.message));
tidy(); setInterval(tidy, 86400000).unref();
const server = serve({ fetch: app.fetch, port: +(process.env.PORT ?? 3000) }, i => console.log(`Läuft auf Port ${i.port}, öffentlich unter ${BASE}`));
process.on('SIGTERM', () => server.close(() => pool.end().then(() => process.exit(0))));
