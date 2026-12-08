import test from 'node:test';
import assert from 'node:assert/strict';
import { database, migrate, transaction, enqueue } from '../lib/db.js';
import { AttendBot } from '../lib/engine.js';
import { Delivery } from '../lib/delivery.js';
import { config } from '../lib/config.js';

// Refuse destructive setup against anything other than this disposable loopback DB.
const url = process.env.ATTENDBOT_TEST_DATABASE_URL;
if (!url || !['localhost','127.0.0.1'].includes(new URL(url).hostname) || new URL(url).pathname !== '/attendbot_test') throw new Error('Set ATTENDBOT_TEST_DATABASE_URL to the disposable localhost attendbot_test database');
const pool = database({ ATTENDBOT_DATABASE_URL: url, ATTENDBOT_DB_SSL: 'false' });
const otherPool = database({ ATTENDBOT_DATABASE_URL: url, ATTENDBOT_DB_SSL: 'false' });
const cfg = { members: [{ id: 'U08FPM79JFL', name: '鈴木智哉' }], emojis: { home: 'test_home', client: 'test_client', late: 'test_late', leave: 'test_leave' }, group: 'C0CQ6AN3C94', record: 'C08GMH7BLHL' };
const now = new Date('2030-01-07T08:00:00+09:00');
let counter = 0, sent = [], reactions = [];
const fakeSlack = { chat: { postMessage: async payload => { sent.push(payload); return { ok: true, channel: payload.channel.startsWith('U') ? `D${payload.channel.slice(1)}` : payload.channel, ts: `${++counter}.000001` }; } }, reactions: { add: async p => { reactions.push(p); return { ok: true }; } } };
const engine = new AttendBot(pool, cfg);
const delivery = new Delivery(engine, fakeSlack);
async function clear() { await pool.query('TRUNCATE attendbot.late_buttons,attendbot.history,attendbot.attendance,attendbot.events,attendbot.prompts,attendbot.outbox CASCADE'); sent = []; reactions = []; }
async function drain(d = delivery) { for (let i = 0; i < 100; i++) if (!await d.next()) return; throw new Error('Queue did not drain'); }
async function prompts(period = 'morning') { return (await pool.query('SELECT * FROM attendbot.prompts WHERE period=$1 ORDER BY user_id NULLS LAST', [period])).rows; }
function reaction(p, state, user = cfg.members[0].id, seconds = 0) { return { user, item: { type: 'message', channel: p.channel, ts: p.message_ts }, reaction: cfg.emojis[state], event_ts: String(now.getTime() / 1000 + seconds) }; }
async function start() { await engine.schedule(now); await drain(); return prompts(); }

test('PostgreSQL integration with mocked Slack only', async t => {
  try {
    await migrate(pool); await migrate(pool);
    await t.test('DM-only roster sends five prompts and processes all five owners', async () => {
      await clear();
      const members = config({}).members;
      const e = new AttendBot(pool, { ...cfg, members, group: null });
      const d = new Delivery(e, fakeSlack);
      await e.schedule(now); await drain(d);
      assert.deepEqual(new Set(sent.map(m => m.channel)), new Set(members.map(m => m.id)));
      assert.equal(reactions.length, 15);
      for (const prompt of await prompts()) {
        assert.equal(await e.reaction(reaction(prompt, 'home', prompt.user_id), `dm-${prompt.user_id}`, now), true);
      }
      await drain(d);
      assert.equal(sent.filter(m => m.channel === cfg.record).length, 5);
      await e.schedule(new Date('2030-01-07T10:05:00+09:00')); await drain(d);
      assert.ok(!sent.some(m => m.text.includes('未回答')));
      await e.schedule(new Date('2030-01-07T17:30:00+09:00')); await drain(d);
      assert.equal((await prompts('evening')).length, 5);
      assert.ok(!sent.some(m => m.channel === cfg.group));
    });
    await t.test('disabled group ignores old reactions/buttons and cancels queued group delivery', async () => {
      await clear();
      const [, group] = await start();
      await engine.reaction(reaction(group, 'late'), 'old-late', now); await drain();
      const b = (await pool.query('SELECT * FROM attendbot.late_buttons')).rows[0];
      const e = new AttendBot(pool, { ...cfg, group: null });
      assert.equal(await e.reaction(reaction(group, 'home'), 'disabled-group', now), false);
      assert.equal(await e.arrival({ user: { id: cfg.members[0].id }, channel: { id: group.channel }, container: { message_ts: b.message_ts }, actions: [{ action_id: 'attend_eta_0', value: `${b.id}:0` }] }, now), false);
      await transaction(pool, async c => {
        await enqueue(c, 'old-group-reply', { channel: cfg.group, text: 'old reply' }, {});
        await enqueue(c, 'old-group-reaction', { channel: cfg.group, timestamp: group.message_ts, name: cfg.emojis.home }, {}, { method: 'reactions.add' });
      });
      const counts = [sent.length, reactions.length];
      await drain(new Delivery(e, fakeSlack));
      assert.deepEqual([sent.length, reactions.length], counts);
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM attendbot.outbox WHERE id IN ('old-group-reply','old-group-reaction') AND status='cancelled'")).rows[0].n, 2);
    });
    await t.test('8:00 produces one DM and one group prompt across concurrent workers and restart', async () => {
      await clear();
      const other = new AttendBot(otherPool, cfg);
      await Promise.all([engine.schedule(now), other.schedule(now), engine.schedule(now)]);
      await Promise.all([drain(), drain(new Delivery(other, fakeSlack))]);
      assert.equal(sent.length, 2); assert.equal(reactions.length, 6);
      assert.deepEqual(new Set(sent.map(m => m.channel)), new Set(['U08FPM79JFL', cfg.group]));
      assert.ok(sent.every(m => !m.text.startsWith('【動作確認】')));
      await new AttendBot(otherPool, cfg).schedule(now); await drain(); assert.equal(sent.length, 2);
    });
    await t.test('17:30 sends DM and group once; earlier times and weekends do not send checkout', async () => {
      await clear();
      await engine.schedule(new Date('2030-01-05T08:00:00+09:00'));
      await engine.schedule(new Date('2030-01-07T07:59:59+09:00')); await drain(); assert.equal(sent.length, 0);
      await engine.schedule(new Date('2030-01-05T17:30:00+09:00'));
      await engine.schedule(new Date('2030-01-07T17:00:00+09:00'));
      await engine.schedule(new Date('2030-01-07T17:29:59+09:00')); await drain();
      assert.equal(sent.length, 0);
      const evening = new Date('2030-01-07T17:30:00+09:00');
      await Promise.all([engine.schedule(evening), new AttendBot(otherPool, cfg).schedule(evening)]);
      await drain();
      await new AttendBot(otherPool, cfg).schedule(new Date('2030-01-07T18:12:00+09:00')); await drain();
      assert.equal(sent.length, 2);
      assert.deepEqual(new Set(sent.map(m => m.channel)), new Set([cfg.members[0].id, cfg.group]));
      assert.equal(reactions.length, 2);
      assert.ok(reactions.every(r => r.name === cfg.emojis.leave));
      const [p, group] = await prompts('evening');
      assert.equal(await engine.reaction(reaction(p, 'home'), 'bad-evening', now), false);
      await engine.reaction(reaction(p, 'leave'), 'leave', now); await drain();
      assert.ok(sent.some(m => m.channel === p.channel && m.text.includes('今日もお疲れ様でした！')));
      assert.ok(sent.some(m => m.channel === cfg.record && m.text.includes('退勤') && m.text.includes('JST')));
      const e = new AttendBot(pool, { ...cfg, members: [...cfg.members, { id: 'UTESTONLY', name: 'test fixture' }] });
      assert.equal(await e.reaction(reaction(group, 'leave', 'UTESTONLY'), 'group-checkout', now), true);
      await drain();
      assert.ok(sent.some(m => m.channel === cfg.group && m.thread_ts === group.message_ts && m.text.includes('<@UTESTONLY>さん！今日もお疲れ様でした！')));
      assert.ok(sent.some(m => m.channel === cfg.record && m.text.includes('<@UTESTONLY>') && m.text.includes('退勤')));
    });
    await t.test('DM owner and source validation, event redelivery and duplicate status', async () => {
      await clear(); const [dm] = await start();
      assert.equal(await engine.reaction(reaction(dm, 'home', 'UOTHER'), 'other', now), false);
      assert.equal(await engine.reaction({ ...reaction(dm,'home'), item: { type: 'message', channel: dm.channel, ts: 'unknown' } }, 'unknown', now), false);
      assert.equal(await engine.reaction(reaction(dm,'leave'), 'wrong-emoji', now), false);
      await Promise.all([engine.reaction(reaction(dm,'home'),'home-1',now), engine.reaction(reaction(dm,'home'),'home-1',now)]);
      await engine.reaction(reaction(dm,'home'),'home-2',now); await drain();
      assert.equal((await pool.query('SELECT * FROM attendbot.history')).rowCount, 1);
      assert.ok(sent.some(m => m.channel === dm.channel && m.text.includes('<@U08FPM79JFL>さん！今日も頑張ってください！')));
      await engine.schedule(new Date('2030-01-07T10:05:00+09:00')); await drain();
      assert.ok(!sent.some(m => m.text.includes('未回答')));
    });
    await t.test('group responder is dynamic; registered second test fixture is not production roster', async () => {
      await clear(); const [, group] = await start();
      const e = new AttendBot(pool, { ...cfg, members: [...cfg.members, { id: 'UTESTONLY', name: 'test fixture' }] });
      await e.reaction(reaction(group,'client','UTESTONLY'), 'dynamic-group', now); await drain();
      assert.ok(sent.some(m => m.channel === cfg.group && m.text.includes('<@UTESTONLY>さん！')));
      assert.equal((await pool.query('SELECT user_id FROM attendbot.attendance')).rows[0].user_id, 'UTESTONLY');
    });
    await t.test('late buttons reject another member, wrong channel/message, duplicate and stale revision', async () => {
      await clear(); const [, group] = await start();
      await engine.reaction(reaction(group,'late'),'late-1',now); await drain();
      const button = (await pool.query('SELECT * FROM attendbot.late_buttons')).rows[0];
      const body = { user: { id: cfg.members[0].id }, channel: { id: group.channel }, container: { message_ts: button.message_ts }, actions: [{ action_id: 'attend_eta_2', value: `${button.id}:2` }] };
      assert.equal(await engine.arrival({ ...body, user: { id: 'UOTHER' } },now), false);
      assert.equal(await engine.arrival({ ...body, channel: { id: cfg.record } },now), false);
      assert.equal(await engine.arrival({ ...body, container: { message_ts: 'fake' } },now), false);
      assert.equal(await engine.arrival(body,now), true);
      assert.equal(await engine.arrival(body,now), false);
      await drain();
      assert.ok(sent.some(m => m.channel === cfg.record && m.text.includes('到着見込み：30分以上')));
      await engine.reaction(reaction(group,'home',cfg.members[0].id,10),'home-after-late',now);
      assert.equal((await pool.query('SELECT eta FROM attendbot.attendance')).rows[0].eta,null);
      await engine.reaction(reaction(group,'late',cfg.members[0].id,20),'late-again',now); await drain();
      const fresh = (await pool.query('SELECT * FROM attendbot.late_buttons WHERE selected_at IS NULL')).rows[0];
      await engine.reaction(reaction(group,'client',cfg.members[0].id,30),'client-after-late',now);
      assert.equal(await engine.arrival({ ...body, container: { message_ts: fresh.message_ts }, actions: [{ action_id: 'attend_eta_0', value: `${fresh.id}:0` }] },now),false);
      await engine.schedule(new Date('2030-01-07T10:05:00+09:00')); await drain();
      assert.ok(!sent.some(m => m.text.includes('未回答')));
    });
    await t.test('all four ETA values persist; unselected buttons survive worker recreation', async () => {
      for (const [index, label] of ['15分以内','30分以内','30分以上','未定'].entries()) {
        await clear(); const [dm] = await start();
        await engine.reaction(reaction(dm,'late'),`late-option-${index}`,now); await drain();
        const b=(await pool.query('SELECT * FROM attendbot.late_buttons')).rows[0];
        const restarted=new AttendBot(otherPool,cfg);
        const body={user:{id:cfg.members[0].id},channel:{id:dm.channel},container:{message_ts:b.message_ts},actions:[{action_id:`attend_eta_${index}`,value:`${b.id}:${index}`}]};
        assert.equal(await restarted.arrival(body,now),true);
        assert.equal((await pool.query('SELECT eta FROM attendbot.attendance')).rows[0].eta,label);
      }
    });
    await t.test('DM cannot be answered by a different registered member', async () => {
      await clear(); const [dm]=await start();
      const e=new AttendBot(pool,{...cfg,members:[...cfg.members,{id:'UTESTONLY',name:'test fixture'}]});
      assert.equal(await e.reaction(reaction(dm,'home','UTESTONLY'),'wrong-dm-owner',now),false);
      assert.equal((await pool.query('SELECT * FROM attendbot.history')).rowCount,0);
    });
    await t.test('10:05 unanswered report goes only to record channel once and are cancelled if answered before delivery', async () => {
      await clear(); await start();
      await engine.schedule(new Date('2030-01-07T09:05:00+09:00'));
      await engine.schedule(new Date('2030-01-07T10:04:59+09:00')); await drain(); assert.equal(sent.length, 2);
      await engine.schedule(new Date('2030-01-07T10:05:00+09:00')); await drain();
      await engine.schedule(new Date('2030-01-07T10:06:00+09:00')); await drain();
      assert.equal(sent.filter(m => m.text.includes('未回答')).length, 1);
      assert.ok(sent.filter(m => m.text.includes('未回答')).every(m => m.channel === cfg.record));
      assert.equal((await pool.query("SELECT count(*)::int AS n FROM attendbot.history WHERE state='unanswered'")).rows[0].n, 1);
      await transaction(pool, c => enqueue(c, 'legacy-reminder', { channel: 'DOLD', text: 'old reminder' }, { reminder: true, date: '2030-01-07', user: cfg.members[0].id }));
      await drain();
      assert.equal((await pool.query("SELECT status FROM attendbot.outbox WHERE id='legacy-reminder'")).rows[0].status, 'cancelled');
      assert.ok(!sent.some(m => m.channel === 'DOLD'));
      await clear(); const [dm] = await start();
      await engine.schedule(new Date('2030-01-07T10:05:00+09:00'));
      await engine.reaction(reaction(dm,'home'),'answered-before-reminder',now); await drain();
      assert.ok(!sent.some(m => m.text.includes('未回答')));
    });
    await t.test('test run prefix and state cannot suppress production prompts or answers', async () => {
      await clear(); const e = new AttendBot(pool,cfg,{testRun:'manual-test'});
      await e.schedule(now,'morning'); await drain(new Delivery(e,fakeSlack));
      assert.ok(sent.every(m => m.text.startsWith('【動作確認】')));
      const [p] = await prompts(); await e.reaction(reaction(p,'home'),'test-response',now); await drain(new Delivery(e,fakeSlack));
      await engine.schedule(now); await drain();
      assert.equal(sent.filter(m => !m.text.startsWith('【動作確認】')).length, 2);
      await assert.rejects(engine.schedule(now,'morning'));
    });
    await t.test('timeouts and interrupted sends never auto-resend; rate limits retry safely', async () => {
      await clear();
      await transaction(pool,c => enqueue(c,'ambiguous',{channel:cfg.group,text:'test'},{}));
      let calls=0;
      const broken = new Delivery(engine,{chat:{postMessage:async()=>{calls++;throw new Error('secret-marker');}}});
      await broken.next(); await broken.next(); assert.equal(calls,1);
      assert.equal((await pool.query("SELECT status FROM attendbot.outbox WHERE id='ambiguous'")).rows[0].status,'uncertain');
      await pool.query("UPDATE attendbot.outbox SET status='sending',updated_at=now()-interval '3 minutes' WHERE id='ambiguous'");
      await broken.next(); assert.equal(calls,1);
      await transaction(pool,c => enqueue(c,'rate-limit',{channel:cfg.group,text:'test'},{}));
      const limited = new Delivery(engine,{chat:{postMessage:async()=>{throw {code:'slack_webapi_rate_limited_error',retryAfter:10};}}});
      await limited.next();
      assert.equal((await pool.query("SELECT status FROM attendbot.outbox WHERE id='rate-limit'")).rows[0].status,'pending');
      await pool.query("UPDATE attendbot.outbox SET available_at=now() WHERE id='rate-limit'"); await drain();
      assert.equal(sent.length,1);
    });
    await t.test('known API failures hold for repair; already-added reactions succeed', async () => {
      await clear();
      await transaction(pool,c=>enqueue(c,'rejected',{channel:cfg.group,text:'test'},{}));
      const d=new Delivery(engine,{chat:{postMessage:async()=>{throw {code:'slack_webapi_platform_error',data:{error:'not_in_channel'}};}}});
      await d.next();
      assert.equal((await pool.query("SELECT status FROM attendbot.outbox WHERE id='rejected'")).rows[0].status,'failed');
      await transaction(pool,c=>enqueue(c,'emoji',{channel:cfg.group,timestamp:'1.1',name:'test'}, {}, {method:'reactions.add'}));
      const r=new Delivery(engine,{reactions:{add:async()=>{throw {data:{error:'already_reacted'}};}}});
      await r.next();
      assert.equal((await pool.query("SELECT status FROM attendbot.outbox WHERE id='emoji'")).rows[0].status,'sent');
    });
    await t.test('operator receipt recovery restores prompt and emoji jobs without reposting', async () => {
      await clear(); await engine.schedule(now);
      const job=(await pool.query("SELECT * FROM attendbot.outbox WHERE payload->>'channel'=$1",[cfg.members[0].id])).rows[0];
      await pool.query("UPDATE attendbot.outbox SET status='uncertain' WHERE id=$1",[job.id]);
      await delivery.complete(job,{channel:'DRECOVERED',ts:'100.000001'});
      assert.equal(sent.length,0);
      assert.equal((await pool.query("SELECT channel FROM attendbot.prompts WHERE id=$1",[job.id])).rows[0].channel,'DRECOVERED');
      await drain();
      assert.equal(sent.filter(m=>m.channel===cfg.members[0].id).length,0);
      assert.equal(reactions.filter(r=>r.channel==='DRECOVERED').length,3);
    });
    await t.test('expired messages do not send and old-day reactions are ignored', async () => {
      await clear();
      await transaction(pool,c => enqueue(c,'expired',{channel:cfg.group,text:'test'},{},{expires:new Date('2000-01-01')}));
      await drain(); assert.equal(sent.length,0);
      const [dm]=await start();
      assert.equal(await engine.reaction(reaction(dm,'home'),'old-day',new Date('2030-01-08T08:00:00+09:00')),false);
    });
  } finally { await pool.end(); await otherPool.end(); }
});
