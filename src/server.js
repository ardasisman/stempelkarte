import { readFileSync } from 'node:fs';
import { serve } from '@hono/node-server';

for (const k of ['BASE_URL', 'DATABASE_URL']) if (!process.env[k]) { console.error(`${k} fehlt, siehe .env.example`); process.exit(1); }
const { app, BASE } = await import('./app.js');
const { cleanup, migrate, pool } = await import('./db.js');

for (const f of ['impressum', 'datenschutz'])
  if (readFileSync(new URL(`../content/${f}.txt`, import.meta.url), 'utf8').includes('AUSFÜLLEN')) console.warn(`Achtung: content/${f}.txt ist noch nicht ausgefüllt.`);
if (!BASE.startsWith('https:')) console.warn('Achtung: Ohne https funktioniert die Kamera nur auf localhost.');

await migrate();
const tidy = () => cleanup().catch(e => console.error('Aufräumen:', e.message));
tidy(); setInterval(tidy, 86400000).unref();
const server = serve({ fetch: app.fetch, port: +(process.env.PORT ?? 3000) }, i => console.log(`Läuft auf Port ${i.port}, öffentlich unter ${BASE}`));
process.on('SIGTERM', () => server.close(() => pool.end().then(() => process.exit(0))));
