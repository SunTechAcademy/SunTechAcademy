import bolt from '@slack/bolt';
import fetch from 'node-fetch';
// SDK logs can contain request tokens or Socket Mode URLs. Never forward their arguments.
export const safeLogger = {
  debug() {}, info() {}, warn() { console.warn('AttendBot Slack SDK warning'); },
  error() { console.error('AttendBot Slack SDK error'); },
  setLevel() {}, getLevel() { return 'warn'; }, setName() {},
};
export function slackOptions(settings) {
  return {
    token: settings.botToken, appToken: settings.appToken, socketMode: true,
    logger: safeLogger,
    clientOptions: { fetch, timeout: 15000, retryConfig: { retries: 0 }, rejectRateLimitedCalls: true },
    // apps.connections.open must also use node-fetch, not just chat.postMessage/auth.test.
    installerOptions: { clientOptions: { fetch, timeout: 15000 } },
  };
}
export function createSlack(settings) { return new bolt.App(slackOptions(settings)); }
