import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Send only AttendBot settings to the existing app. Never print their values.
// Staging intentionally leaves sending disabled for the initial shared deployment.
try {
  const env = parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8'));
  const keys = ['SLACK_BOT_TOKEN','SLACK_APP_TOKEN','ATTENDBOT_DATABASE_URL',
    'ATTENDBOT_DATABASE_CA','ATTENDBOT_DB_SSL','ATTENDBOT_GROUP_CHANNEL',
    'ATTENDBOT_GROUP_ENABLED','ATTENDBOT_RECORD_CHANNEL','ATTENDBOT_EMOJI_HOME','ATTENDBOT_EMOJI_CLIENT',
    'ATTENDBOT_EMOJI_LATE','ATTENDBOT_EMOJI_LEAVE'];
  const required = ['SLACK_BOT_TOKEN','SLACK_APP_TOKEN','ATTENDBOT_DATABASE_URL',
    'ATTENDBOT_EMOJI_HOME','ATTENDBOT_EMOJI_CLIENT','ATTENDBOT_EMOJI_LATE','ATTENDBOT_EMOJI_LEAVE'];
  if (required.some(k => !env[k])) throw new Error('Missing settings');
  const input = keys.filter(k => env[k]).map(k => `${k}=${JSON.stringify(env[k])}`).join('\n') + '\nATTENDBOT_ENABLED=false\n';
  // Secrets go only through stdin, not command-line arguments or console output.
  const result = spawnSync('fly', ['secrets','import','--stage','--app','suntechacademy'], { input, encoding:'utf8' });
  if (result.status !== 0) throw new Error('Secret staging failed');
  console.log('AttendBot secrets staged for suntechacademy; sending remains disabled until explicitly enabled.');
} catch {
  console.error('AttendBot secret staging failed; check .env and Fly login. No secret values displayed.');
  process.exitCode = 1;
}
