import pg from 'pg';
import { readFileSync } from 'node:fs';
export function database(env = process.env) {
  if (!env.ATTENDBOT_DATABASE_URL) throw new Error('ATTENDBOT_DATABASE_URL is required');
  // Do not allow URL sslmode to silently override certificate verification.
  const url = new URL(env.ATTENDBOT_DATABASE_URL);
  for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert']) url.searchParams.delete(key);
  const pool = new pg.Pool({ connectionString: url.toString(), max: 4, connectionTimeoutMillis: 10000,
    statement_timeout: 15000, idle_in_transaction_session_timeout: 20000,
    ssl: env.ATTENDBOT_DB_SSL === 'false' ? false : { rejectUnauthorized: true, ...(env.ATTENDBOT_DATABASE_CA ? { ca: env.ATTENDBOT_DATABASE_CA.replaceAll('\\n', '\n') } : {}) } });
  pool.on('error', () => console.error('AttendBot database connection error'));
  return pool;
}
export async function transaction(pool, fn) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    // Transaction-level lock works with Supabase transaction pooling, unlike session locks.
    await c.query('SELECT pg_advisory_xact_lock(827401, 1)');
    const result = await fn(c);
    await c.query('COMMIT');
    return result;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
export async function migrate(pool) {
  await transaction(pool, c => c.query(readFileSync(new URL('../sql/001_initial.sql', import.meta.url), 'utf8')));
}
export async function enqueue(c, id, payload, context = {}, options = {}) {
  await c.query(`INSERT INTO attendbot.outbox(id, method, payload, context, expires_at)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [id, options.method || 'chat.postMessage', payload, context, options.expires || null]);
}
