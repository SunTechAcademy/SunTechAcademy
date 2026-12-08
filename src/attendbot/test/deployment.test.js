import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

test('web release remains deployable with AttendBot not configured', () => {
  const r = spawnSync(process.execPath, ['lib/migrate-on-deploy.js'], {
    cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, ATTENDBOT_ENABLED: 'false' }, encoding: 'utf8',
  });
  assert.equal(r.status,0);
  assert.match(r.stdout,/skipped: not configured/);
});
test('enabled Bot with missing database fails release before replacing web image', () => {
  const r = spawnSync(process.execPath, ['lib/migrate-on-deploy.js'], {
    cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, ATTENDBOT_ENABLED: 'true' }, encoding: 'utf8',
  });
  assert.equal(r.status,1);
  assert.match(r.stderr,/migration failed/);
});
test('secret staging targets existing app only, does not forward Laravel settings and does not enable sends', () => {
  const dir=mkdtempSync(join(tmpdir(),'attendbot-secrets-test-'));
  try {
    mkdirSync(join(dir,'scripts'));
    copyFileSync(new URL('../scripts/stage-secrets.js',import.meta.url),join(dir,'scripts/stage-secrets.mjs'));
    writeFileSync(join(dir,'.env'),[
      'SLACK_BOT_TOKEN=fake-bot-secret','SLACK_APP_TOKEN=fake-app-secret',
      'ATTENDBOT_DATABASE_URL=postgresql://fake:password@localhost/test',
      'ATTENDBOT_DATABASE_CA="line-one\\nline-two"',
      'ATTENDBOT_EMOJI_HOME=home','ATTENDBOT_EMOJI_CLIENT=client',
      'ATTENDBOT_EMOJI_LATE=late','ATTENDBOT_EMOJI_LEAVE=leave',
      'ATTENDBOT_ENABLED=true','APP_KEY=do-not-forward','DB_PASSWORD=do-not-forward','TZ=do-not-forward',
    ].join('\n'));
    const fake=join(dir,'fly');
    writeFileSync(fake,`#!${process.execPath}\nconst fs=require('node:fs');fs.writeFileSync(process.env.CAPTURE,JSON.stringify({args:process.argv.slice(2),input:fs.readFileSync(0,'utf8')}));`);
    chmodSync(fake,0o755);
    const r=spawnSync(process.execPath,[join(dir,'scripts/stage-secrets.mjs')],{env:{PATH:dir+':'+process.env.PATH,CAPTURE:join(dir,'capture.json')},encoding:'utf8'});
    assert.equal(r.status,0);
    const data=JSON.parse(readFileSync(join(dir,'capture.json'),'utf8'));
    assert.deepEqual(data.args,['secrets','import','--stage','--app','suntechacademy']);
    const values=parseEnv(data.input);
    assert.equal(values.ATTENDBOT_ENABLED,'false');
    assert.equal(values.ATTENDBOT_DATABASE_CA,'line-one\nline-two');
    for(const k of ['APP_KEY','DB_PASSWORD','TZ']) assert.equal(values[k],undefined);
    assert.ok(!r.stdout.includes('fake-bot-secret')&&!r.stderr.includes('fake-bot-secret'));
  } finally {rmSync(dir,{recursive:true,force:true});}
});
