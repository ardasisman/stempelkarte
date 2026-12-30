import { readFileSync } from 'node:fs';
import pg from 'pg';

const ca = process.env.DATABASE_CA_FILE;
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  ...(ca ? { ssl: { ca: readFileSync(ca, 'utf8') } } : {}),
});
pool.on('error', e => console.error('Datenbankverbindung:', e.message));

export const many = async (sql, args) => (await pool.query(sql, args)).rows;
export const one = async (sql, args) => (await pool.query(sql, args)).rows[0];

export async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const r = await fn(c);
    await c.query('commit');
    return r;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export const migrate = () => tx(async c => {
  await c.query('select pg_advisory_xact_lock(727401)');
  await c.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
});

export async function cleanup() {
  await pool.query('delete from sessions where expires_at < now()');
  await pool.query(`delete from messages where created_at < now() - interval '12 months'`);
  await pool.query(`delete from cards c where c.created_at < now() - interval '24 months'
    and not exists (select 1 from events e where e.card_id = c.id and e.created_at > now() - interval '24 months')`);
}
