import test from 'node:test';
import assert from 'node:assert/strict';
import fetch from 'node-fetch';
import { japanTime, displayTime, MORNING } from '../lib/time.js';
import { config } from '../lib/config.js';
import { slackOptions, safeLogger } from '../lib/slack.js';

test('JST boundaries, weekend and schedule minutes are independent of host timezone', () => {
  assert.deepEqual(japanTime(new Date('2030-01-06T23:00:00Z')), { date: '2030-01-07', minute: 480, weekday: true });
  assert.equal(japanTime(new Date('2030-01-07T01:05:00Z')).minute, 605);
  assert.equal(japanTime(new Date('2030-01-07T08:30:00Z')).minute, 1050);
  assert.equal(japanTime(new Date('2030-01-05T00:00:00Z')).weekday, false);
  assert.match(displayTime('2030-01-06T23:00:00Z'), /8:00:00 JST$/);
  assert.equal(MORNING, 'おはようございます。今日の勤務状況をスタンプで教えてください。\n家：在宅 ／ 出：クライアント先 ／ 遅：遅刻');
});
test('disabled configuration needs no secrets and roster contains the five supplied members', () => {
  const c = config({});
  assert.equal(c.enabled, false);
  assert.deepEqual(c.members.map(m => m.id), ['U08FPM79JFL','U08LWA7U28Y','U0C7F8ZKRD1','U08GSJSN43B','U0CM9DUDRAT']);
  assert.equal(c.group, null);
  assert.equal(config({ ATTENDBOT_GROUP_CHANNEL: 'C0CQ6AN3C94' }).group, null);
  assert.notEqual(c.group, c.record);
});
test('live configuration fails closed on missing or duplicate emoji and channel collision', () => {
  assert.throws(() => config({ ATTENDBOT_ENABLED: 'true' }));
  assert.throws(() => config({ ATTENDBOT_GROUP_ENABLED: 'true', ATTENDBOT_GROUP_CHANNEL: 'C08GMH7BLHL' }));
  assert.throws(() => config({ ATTENDBOT_ENABLED: 'true', ATTENDBOT_EMOJI_HOME: 'home', ATTENDBOT_EMOJI_CLIENT: 'home', ATTENDBOT_EMOJI_LATE: 'late', ATTENDBOT_EMOJI_LEAVE: 'leave' }));
});
test('node-fetch@2 used for Web API and Socket Mode authentication; sends never auto-retry', () => {
  const o = slackOptions({});
  assert.equal(o.clientOptions.fetch, fetch);
  assert.equal(o.installerOptions.clientOptions.fetch, fetch);
  assert.deepEqual(o.clientOptions.retryConfig, { retries: 0 });
  assert.equal(o.clientOptions.rejectRateLimitedCalls, true);
});
test('SDK logs never echo arbitrary error, token or payload arguments', () => {
  const captured = [];
  const oldWarn = console.warn, oldError = console.error;
  console.warn = console.error = (...args) => captured.push(args.join(' '));
  try { for (const level of ['debug','info','warn','error']) safeLogger[level]('secret-test-marker', { token: 'secret-test-marker' }); }
  finally { console.warn = oldWarn; console.error = oldError; }
  assert.equal(captured.some(s => s.includes('secret-test-marker')), false);
});
