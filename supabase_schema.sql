-- Run this SQL in your Supabase SQL Editor

CREATE TABLE IF NOT EXISTS licenses (
  license_key TEXT PRIMARY KEY,
  hwid TEXT,
  credits INTEGER NOT NULL DEFAULT 100,
  switch_count INTEGER NOT NULL DEFAULT 0,
  daily_switch_limit INTEGER NOT NULL DEFAULT 50,
  daily_switches_count INTEGER NOT NULL DEFAULT 0,
  switch_cooldown_seconds INTEGER NOT NULL DEFAULT 0,
  last_switch_at TIMESTAMPTZ,
  pool_group TEXT NOT NULL DEFAULT 'default',
  expires_at TEXT DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS accounts (
  id BIGSERIAL PRIMARY KEY,
  label TEXT NOT NULL UNIQUE,
  email TEXT DEFAULT '',
  cookies_json TEXT NOT NULL,
  token TEXT DEFAULT '',
  pool_group TEXT NOT NULL DEFAULT 'default',
  health_status TEXT NOT NULL DEFAULT 'unknown',
  last_checked_at TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_logs (
  id BIGSERIAL PRIMARY KEY,
  license_key TEXT NOT NULL,
  delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed a default test license key
INSERT INTO licenses (license_key, credits, daily_switch_limit, pool_group, active)
VALUES ('LZ-CLOUD-0001-TEST', 100, 50, 'default', TRUE)
ON CONFLICT (license_key) DO NOTHING;
