import { database, migrate } from './db.js';
let pool;
try { pool = database(); await migrate(pool); console.log('AttendBot schema ready'); }
catch { console.error('AttendBot migration failed; verify database access/configuration'); process.exitCode = 1; }
finally { await pool?.end(); }
