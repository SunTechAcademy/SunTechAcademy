import { database } from './db.js';
let pool;
try {
  pool = database();
  console.table((await pool.query('SELECT status, count(*) FROM attendbot.outbox GROUP BY status')).rows);
  console.table((await pool.query(`SELECT id, status, error_code, updated_at FROM attendbot.outbox WHERE status IN ('failed','uncertain','sending') ORDER BY updated_at DESC LIMIT 50`)).rows);
} catch { console.error('AttendBot status failed'); process.exitCode = 1; }
finally { await pool?.end(); }
