import { setTimeout as sleep } from 'node:timers/promises';
import { config } from './config.js';
import { database } from './db.js';
import { AttendBot } from './engine.js';
import { Delivery } from './delivery.js';
import { createSlack } from './slack.js';

let app, pool, stopping = false;
let heartbeat = Date.now();
const watchdog = setInterval(() => {
  if (Date.now() - heartbeat > 120000) { console.error('AttendBot worker stalled; restarting'); process.exit(1); }
}, 30000);
const stop = () => { stopping = true; };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
// Never let runtime/SDK errors dump token-bearing request objects to stderr.
for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, () => { console.error('AttendBot unexpected runtime failure; restarting'); process.exit(1); });
}
try {
  const settings = config();
  const args = process.argv.slice(2);
  const testPhase = args[0] === '--test' ? args[1] : undefined;
  const testRun = testPhase && args[2] === '--run' ? args[3] : '';
  if (args.length && (!['morning','reminder','evening'].includes(testPhase) || !/^[a-zA-Z0-9_-]{1,40}$/.test(testRun || '') || args.length !== 4)) throw new Error('Invalid test arguments');
  if (!settings.enabled) {
    console.log('AttendBot disabled: no Slack connection, no database writes');
    while (!stopping) { heartbeat = Date.now(); await sleep(1000); }
  } else {
    pool = database();
    await pool.query('SELECT 1 FROM attendbot.outbox LIMIT 1');
    const engine = new AttendBot(pool, settings, { testRun });
    app = createSlack(settings);
    app.event('reaction_added', async ({ event, body }) => { await engine.reaction(event, body.event_id); });
    app.action(/^attend_eta_[0-3]$/, async ({ ack, body }) => {
      await ack();
      await engine.arrival(body);
    });
    app.error(async () => { console.error('AttendBot event processing failed; inspect database availability'); });
    await app.start();
    console.log(testRun ? 'AttendBot test worker started' : 'AttendBot worker started (Asia/Tokyo)');
    const delivery = new Delivery(engine, app.client);
    while (!stopping) {
      heartbeat = Date.now();
      await engine.schedule(new Date(), testPhase);
      // One request per second avoids a burst into the record channel.
      await delivery.next();
      await sleep(1100);
    }
  }
} catch {
  console.error('AttendBot worker failed; check required configuration, schema and connectivity');
  process.exitCode = 1;
} finally {
  clearInterval(watchdog);
  const exitDeadline = setTimeout(() => process.exit(1), 20000);
  await app?.stop().catch(() => {});
  await pool?.end().catch(() => {});
  clearTimeout(exitDeadline);
}
