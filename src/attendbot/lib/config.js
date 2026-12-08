import { readFileSync } from 'node:fs';

export function config(env = process.env) {
  const enabled = env.ATTENDBOT_ENABLED === 'true';
  const members = JSON.parse(readFileSync(env.ATTENDBOT_MEMBERS_FILE || new URL('../members.json', import.meta.url), 'utf8'));
  if (!Array.isArray(members) || !members.length || members.some(m => !/^U[A-Z0-9]+$/.test(m.id) || typeof m.name !== 'string' || !m.name.trim()) || new Set(members.map(m => m.id)).size !== members.length) throw new Error('Invalid members configuration');
  const emojis = { home: env.ATTENDBOT_EMOJI_HOME, client: env.ATTENDBOT_EMOJI_CLIENT, late: env.ATTENDBOT_EMOJI_LATE, leave: env.ATTENDBOT_EMOJI_LEAVE };
  if (enabled && (Object.values(emojis).some(e => !e || !/^[a-zA-Z0-9_+-]+$/.test(e)) || new Set(Object.values(emojis)).size !== 4)) throw new Error('Configure four distinct Slack emoji names');
  if (enabled && (!env.SLACK_BOT_TOKEN || !env.SLACK_APP_TOKEN || !env.ATTENDBOT_DATABASE_URL)) throw new Error('Missing required AttendBot secrets');
  const group = env.ATTENDBOT_GROUP_ENABLED === 'true' ? (env.ATTENDBOT_GROUP_CHANNEL || 'C0CQ6AN3C94') : null;
  const record = env.ATTENDBOT_RECORD_CHANNEL || 'C08GMH7BLHL';
  if (![group, record].filter(c => c !== null).every(c => /^C[A-Z0-9]+$/.test(c)) || group === record) throw new Error('Invalid or overlapping channel configuration');
  return { enabled, members, emojis, group, record, botToken: env.SLACK_BOT_TOKEN, appToken: env.SLACK_APP_TOKEN };
}
