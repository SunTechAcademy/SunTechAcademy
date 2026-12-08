import { randomUUID } from 'node:crypto';
import { transaction, enqueue } from './db.js';
import { japanTime, displayTime, MORNING, ETA, LABELS } from './time.js';

export class AttendBot {
  constructor(pool, settings, { testRun = '' } = {}) { this.pool = pool; this.cfg = settings; this.testRun = testRun; }
  text(value) { return (this.testRun ? '【動作確認】' : '') + value; }
  context(extra = {}) { return { testRun: this.testRun, ...extra }; }
  key(...parts) { return [this.testRun || 'production', ...parts].join(':'); }
  async schedule(now = new Date(), force) {
    const { date, minute, weekday } = japanTime(now);
    if (force && !this.testRun) throw new Error('Forced schedules require test mode');
    if (!force && !weekday) return;
    const due = force ? [force] : [
      ...(minute >= 480 && minute < 720 ? ['morning'] : []),
      ...(minute >= 605 && minute < 720 ? ['reminder'] : []),
      ...(minute >= 1050 && minute < 1440 ? ['evening'] : []),
    ];
    await transaction(this.pool, async c => {
      for (const phase of due) {
        const expires = new Date(`${date}T${phase === 'evening' || this.testRun ? '23:59:59' : '12:00:00'}+09:00`);
        if (phase === 'reminder') {
          for (const member of this.cfg.members) {
            const answered = await c.query(`SELECT 1 FROM attendbot.attendance WHERE work_date=$1 AND user_id=$2 AND period='morning' AND test_run=$3`, [date, member.id, this.testRun]);
            if (answered.rowCount) continue;
            // Do not claim somebody is unanswered unless their morning DM was actually sent.
            const prompt = (await c.query(`SELECT * FROM attendbot.prompts WHERE work_date=$1 AND user_id=$2 AND period='morning' AND test_run=$3`, [date, member.id, this.testRun])).rows[0];
            if (!prompt) continue;
            const key = this.key(date, member.id, 'unanswered-report', this.cfg.record);
            await enqueue(c, key, { channel: this.cfg.record, text: this.text(`<@${member.id}> | 朝の勤怠が未回答です（スタンプ未押下） | ${displayTime(now)}`) }, this.context({ unanswered: true, date, user: member.id, occurred: now.toISOString(), sourceChannel: prompt.channel, sourceTs: prompt.message_ts }), { expires });
          }
          continue;
        }
        const targets = this.cfg.members.map(m => ({ channel: m.id, user: m.id }));
        if (this.cfg.group) targets.push({ channel: this.cfg.group, user: null });
        for (const target of targets) {
          const key = this.key(date, phase, target.user || 'group', target.channel);
          await enqueue(c, key, { channel: target.channel, text: this.text(phase === 'morning' ? MORNING : '本日の勤務が終わったら「退」のスタンプで教えてください。') }, this.context({ prompt: true, date, period: phase, user: target.user }), { expires });
        }
      }
    });
  }
  async reaction(event, eventId, now = new Date()) {
    if (event.item?.type !== 'message' || !this.cfg.members.some(m => m.id === event.user)) return false;
    const state = Object.keys(this.cfg.emojis).find(k => this.cfg.emojis[k] === event.reaction);
    if (!state) return false;
    return transaction(this.pool, async c => {
      const prompt = (await c.query('SELECT * FROM attendbot.prompts WHERE channel=$1 AND message_ts=$2 AND test_run=$3', [event.item.channel, event.item.ts, this.testRun])).rows[0];
      if (!prompt || prompt.work_date !== japanTime(now).date || (prompt.user_id && prompt.user_id !== event.user)) return false;
      if (!prompt.user_id && prompt.channel !== this.cfg.group) return false;
      if ((prompt.period === 'evening') !== (state === 'leave')) return false;
      const id = eventId || `${event.user}:${event.item.channel}:${event.item.ts}:${event.reaction}:${event.event_ts}`;
      if (!(await c.query('INSERT INTO attendbot.events(id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id', [id])).rowCount) return false;
      const current = (await c.query(`SELECT * FROM attendbot.attendance WHERE work_date=$1 AND user_id=$2 AND period=$3 AND test_run=$4`, [prompt.work_date, event.user, prompt.period, this.testRun])).rows[0];
      const occurred = Number.isFinite(Number(event.event_ts)) ? new Date(Number(event.event_ts) * 1000) : now;
      if (current && ((current.state === state && current.source_channel === prompt.channel && current.source_ts === prompt.message_ts) || new Date(current.occurred_at) > occurred)) return false;
      const revision = randomUUID();
      await c.query(`INSERT INTO attendbot.attendance(work_date,user_id,period,test_run,state,occurred_at,revision,source_channel,source_ts)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(work_date,user_id,period,test_run) DO UPDATE SET
        state=EXCLUDED.state,occurred_at=EXCLUDED.occurred_at,revision=EXCLUDED.revision,eta=NULL,source_channel=EXCLUDED.source_channel,source_ts=EXCLUDED.source_ts`,
      [prompt.work_date, event.user, prompt.period, this.testRun, state, occurred, revision, prompt.channel, prompt.message_ts]);
      await this.record(c, revision, { date: prompt.work_date, user: event.user, state, occurred, channel: prompt.channel, ts: prompt.message_ts });
      const payload = { channel: prompt.channel, thread_ts: prompt.message_ts };
      if (state === 'late') {
        const button = randomUUID();
        await c.query(`INSERT INTO attendbot.late_buttons(id,work_date,user_id,test_run,channel,revision) VALUES($1,$2,$3,$4,$5,$6)`, [button, prompt.work_date, event.user, this.testRun, prompt.channel, revision]);
        const text = this.text(`<@${event.user}>さん、到着見込みを選んでください。`);
        await enqueue(c, this.key('reply', revision), { ...payload, text, blocks: [
          { type: 'section', text: { type: 'mrkdwn', text } },
          { type: 'actions', elements: ETA.map((label, index) => ({ type: 'button', text: { type: 'plain_text', text: label }, action_id: `attend_eta_${index}`, value: `${button}:${index}` })) },
        ] }, this.context({ button }));
      } else {
        await enqueue(c, this.key('reply', revision), { ...payload, text: this.text(`<@${event.user}>さん！${state === 'leave' ? '今日もお疲れ様でした！' : '今日も頑張ってください！'}`) }, this.context());
      }
      return true;
    });
  }
  async arrival(body, now = new Date()) {
    const action = body.actions?.[0];
    const match = /^([0-9a-f-]{36}):([0-3])$/.exec(action?.value || '');
    if (!match || action.action_id !== `attend_eta_${match[2]}`) return false;
    return transaction(this.pool, async c => {
      const b = (await c.query('SELECT * FROM attendbot.late_buttons WHERE id=$1 AND test_run=$2', [match[1], this.testRun])).rows[0];
      // Bind the button to its owner, the actual Slack message, current date and attendance revision.
      if (b?.channel.startsWith('C') && b.channel !== this.cfg.group) return false;
      if (!b || b.user_id !== body.user?.id || b.channel !== body.channel?.id || b.message_ts !== body.container?.message_ts || b.selected_at || b.work_date !== japanTime(now).date) return false;
      const eta = ETA[Number(match[2])];
      const updated = await c.query(`UPDATE attendbot.attendance SET eta=$1 WHERE work_date=$2 AND user_id=$3 AND test_run=$4 AND period='morning' AND state='late' AND revision=$5 RETURNING *`, [eta, b.work_date, b.user_id, this.testRun, b.revision]);
      if (!updated.rowCount) return false;
      await c.query('UPDATE attendbot.late_buttons SET selected_at=$1 WHERE id=$2', [now, b.id]);
      const a = updated.rows[0];
      await this.record(c, `eta:${b.id}`, { date: b.work_date, user: b.user_id, state: 'late', occurred: now, eta, channel: a.source_channel, ts: a.source_ts });
      await enqueue(c, this.key('eta-reply', b.id), { channel: b.channel, thread_ts: a.source_ts, text: this.text(`<@${b.user_id}>さん、到着見込み「${eta}」を記録しました。`) }, this.context());
      return true;
    });
  }
  async record(c, id, { date, user, state, occurred, eta, channel, ts }) {
    await c.query(`INSERT INTO attendbot.history(id,work_date,user_id,state,occurred_at,eta,source_channel,source_ts,test_run) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`, [id, date, user, state, occurred, eta || null, channel, ts, this.testRun]);
    const text = this.text(`<@${user}> | ${LABELS[state]} | ${displayTime(occurred)}${state === 'late' ? ` | 到着見込み：${eta || '未選択'}` : ''}`);
    await enqueue(c, this.key('record', id), { channel: this.cfg.record, text }, this.context());
  }
}
