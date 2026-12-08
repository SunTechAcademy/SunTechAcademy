import { transaction, enqueue } from './db.js';

// Only explicitly known API errors are logged; never serialize SDK errors/request bodies.
const knownErrors = new Set(['invalid_auth','token_revoked','account_inactive','channel_not_found','not_in_channel','missing_scope','invalid_name','invalid_arguments','message_not_found','is_archived','no_permission','not_authed']);
export class Delivery {
  constructor(engine, client) { this.engine = engine; this.pool = engine.pool; this.client = client; }
  async next() {
    const job = await transaction(this.pool, async c => {
      await c.query(`UPDATE attendbot.outbox SET status='uncertain',error_code='interrupted_delivery',updated_at=now() WHERE status='sending' AND updated_at < now() - interval '2 minutes'`);
      await c.query(`UPDATE attendbot.outbox SET status='cancelled',updated_at=now() WHERE status='pending' AND expires_at < now()`);
      for (;;) {
        const row = (await c.query(`SELECT * FROM attendbot.outbox WHERE status='pending' AND available_at<=now()
          AND COALESCE(context->>'testRun','')=$1 ORDER BY created_at,id LIMIT 1 FOR UPDATE`, [this.engine.testRun])).rows[0];
        if (!row) return null;
        // Discard queued group posts/replies/reactions when that destination is disabled.
        if (row.payload.channel?.startsWith('C') && row.payload.channel !== this.engine.cfg.group && row.payload.channel !== this.engine.cfg.record) {
          await c.query(`UPDATE attendbot.outbox SET status='cancelled',updated_at=now() WHERE id=$1`, [row.id]);
          continue;
        }
        if (row.context.reminder) {
          await c.query(`UPDATE attendbot.outbox SET status='cancelled',updated_at=now() WHERE id=$1`, [row.id]);
          continue;
        }
        if (row.context.unanswered) {
          const answered = await c.query(`SELECT 1 FROM attendbot.attendance WHERE work_date=$1 AND user_id=$2 AND period='morning' AND test_run=$3`, [row.context.date, row.context.user, this.engine.testRun]);
          if (answered.rowCount) { await c.query(`UPDATE attendbot.outbox SET status='cancelled',updated_at=now() WHERE id=$1`, [row.id]); continue; }
        }
        await c.query(`UPDATE attendbot.outbox SET status='sending',updated_at=now() WHERE id=$1`, [row.id]);
        return row;
      }
    });
    if (!job) return false;
    let result;
    try {
      if (job.method === 'chat.postMessage') result = await this.client.chat.postMessage(job.payload);
      else result = await this.client.reactions.add(job.payload);
    } catch (error) {
      if (job.method === 'reactions.add' && error.data?.error === 'already_reacted') result = { ok: true };
      else {
        const rateLimited = error.code === 'slack_webapi_rate_limited_error';
        const definitive = error.code === 'slack_webapi_platform_error';
        const status = rateLimited ? 'pending' : definitive ? 'failed' : 'uncertain';
        const code = rateLimited ? 'rate_limited' : knownErrors.has(error.data?.error) ? error.data.error : definitive ? 'slack_rejected' : 'delivery_unknown';
        const delay = Math.min(3600, Math.max(1, Number(error.retryAfter) || 60));
        await this.pool.query(`UPDATE attendbot.outbox SET status=$2,error_code=$3,available_at=now()+($4 * interval '1 second'),updated_at=now() WHERE id=$1`, [job.id, status, code, delay]);
        console.warn(`AttendBot delivery ${status}: ${code}`);
        return true;
      }
    }
    await this.complete(job, result);
    return true;
  }
  async complete(job, result) {
    // If this commit fails after Slack accepted a message, leave 'sending'. Never blindly resend it.
    await transaction(this.pool, async c => {
      if (job.method === 'chat.postMessage' && (!result.channel || !result.ts)) throw new Error('Incomplete Slack result');
      const receipt = { channel: result.channel, ts: result.ts };
      await c.query(`UPDATE attendbot.outbox SET status='sent',result=$2,error_code=NULL,updated_at=now() WHERE id=$1`, [job.id, receipt]);
      const ctx = job.context;
      if (ctx.prompt) {
        await c.query(`INSERT INTO attendbot.prompts(id,work_date,period,user_id,channel,message_ts,test_run) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`, [job.id, ctx.date, ctx.period, ctx.user, result.channel, result.ts, this.engine.testRun]);
        const states = ctx.period === 'morning' ? ['home','client','late'] : ['leave'];
        for (const state of states) await enqueue(c, `${job.id}:emoji:${state}`, { channel: result.channel, timestamp: result.ts, name: this.engine.cfg.emojis[state] }, this.engine.context(), { method: 'reactions.add', expires: job.expires_at });
      }
      if (ctx.button) await c.query('UPDATE attendbot.late_buttons SET message_ts=$1 WHERE id=$2', [result.ts, ctx.button]);
      if (ctx.unanswered) await c.query(`INSERT INTO attendbot.history(id,work_date,user_id,state,occurred_at,source_channel,source_ts,test_run) VALUES($1,$2,$3,'unanswered',$4,$5,$6,$7) ON CONFLICT DO NOTHING`, [job.id, ctx.date, ctx.user, ctx.occurred, ctx.sourceChannel, ctx.sourceTs, this.engine.testRun]);
    });
    return true;
  }
}
