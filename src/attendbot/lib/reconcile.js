// Operator-only recovery. This command never calls Slack. Stop the worker first.
import { database } from './db.js';
import { AttendBot } from './engine.js';
import { Delivery } from './delivery.js';
import { config } from './config.js';
let pool;
try {
  const [action, id, channel, ts, ...rest] = process.argv.slice(2);
  if (!['--not-sent','--sent','--cancel'].includes(action) || !id || rest.length || (action === '--sent' ? !/^[CD][A-Z0-9]+$/.test(channel || '') || !/^\d+\.\d+$/.test(ts || '') : channel || ts)) throw new Error('Invalid recovery arguments');
  pool = database();
  const job = (await pool.query('SELECT * FROM attendbot.outbox WHERE id=$1', [id])).rows[0];
  if (!job || !['uncertain','failed','sending'].includes(job.status)) throw new Error('Job is not recoverable');
  if (action === '--sent') {
    const settings = config({ ...process.env, ATTENDBOT_ENABLED: 'true' });
    const engine = new AttendBot(pool, settings, { testRun: job.context.testRun || '' });
    await new Delivery(engine, null).complete(job, { channel, ts });
  } else {
    await pool.query(`UPDATE attendbot.outbox SET status=$2,error_code=NULL,available_at=now(),updated_at=now() WHERE id=$1`, [id, action === '--cancel' ? 'cancelled' : 'pending']);
  }
  console.log('AttendBot recovery saved; review before restarting worker');
} catch { console.error('AttendBot recovery failed; check arguments/configuration and job status'); process.exitCode = 1; }
finally { await pool?.end(); }
