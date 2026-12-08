CREATE SCHEMA IF NOT EXISTS attendbot;
CREATE TABLE IF NOT EXISTS attendbot.outbox (
  id text PRIMARY KEY,
  method text NOT NULL CHECK (method IN ('chat.postMessage', 'reactions.add')),
  payload jsonb NOT NULL,
  context jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','uncertain','failed','cancelled')),
  result jsonb,
  error_code text,
  available_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS outbox_pending ON attendbot.outbox(status, available_at);
CREATE TABLE IF NOT EXISTS attendbot.prompts (
  id text PRIMARY KEY REFERENCES attendbot.outbox(id),
  work_date text NOT NULL,
  period text NOT NULL,
  user_id text,
  channel text NOT NULL,
  message_ts text NOT NULL,
  test_run text NOT NULL DEFAULT '',
  UNIQUE(channel, message_ts)
);
CREATE TABLE IF NOT EXISTS attendbot.events (
  id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS attendbot.attendance (
  work_date text NOT NULL,
  user_id text NOT NULL,
  period text NOT NULL,
  test_run text NOT NULL DEFAULT '',
  state text NOT NULL,
  occurred_at timestamptz NOT NULL,
  eta text,
  revision text NOT NULL,
  source_channel text NOT NULL,
  source_ts text NOT NULL,
  PRIMARY KEY(work_date, user_id, period, test_run)
);
CREATE TABLE IF NOT EXISTS attendbot.history (
  id text PRIMARY KEY,
  work_date text NOT NULL,
  user_id text NOT NULL,
  state text NOT NULL,
  occurred_at timestamptz NOT NULL,
  eta text,
  source_channel text NOT NULL,
  source_ts text NOT NULL,
  test_run text NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS attendbot.late_buttons (
  id text PRIMARY KEY,
  work_date text NOT NULL,
  user_id text NOT NULL,
  test_run text NOT NULL DEFAULT '',
  channel text NOT NULL,
  message_ts text,
  revision text NOT NULL,
  selected_at timestamptz
);
