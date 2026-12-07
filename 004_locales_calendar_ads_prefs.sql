-- InstaPilot AI Migration: 004_locales_calendar_ads_prefs.sql
-- Adds 11-locale support with Persian ('fa') default, notification category preferences,
-- child-directed ad flag, AdMob server-verified bonus AI credits, post timezone, and system error logs.

ALTER TABLE users ALTER COLUMN preferred_locale TYPE VARCHAR(12);
ALTER TABLE users ALTER COLUMN preferred_locale SET DEFAULT 'fa';

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_preferred_locale_check;
ALTER TABLE users ADD CONSTRAINT users_preferred_locale_check
  CHECK (preferred_locale IN ('fa', 'en', 'zh-CN', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'ru', 'de'));

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS notification_prefs_json JSONB NOT NULL DEFAULT '{"publishReminder":true,"publishSuccess":true,"publishError":true,"subscriptionExpiry":true,"accountStatus":true,"securityAlert":true,"systemNotice":true}'::jsonb,
  ADD COLUMN IF NOT EXISTS child_directed_ads BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS bonus_ai_credits INTEGER NOT NULL DEFAULT 0;

ALTER TABLE scheduled_posts
  ADD COLUMN IF NOT EXISTS timezone VARCHAR(64) NOT NULL DEFAULT 'UTC';

CREATE TABLE IF NOT EXISTS ad_reward_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  challenge_nonce VARCHAR(128) UNIQUE NOT NULL,
  ad_unit_id VARCHAR(160) NOT NULL,
  reward_type VARCHAR(40) NOT NULL DEFAULT 'ai_credits',
  credits_granted INTEGER NOT NULL DEFAULT 15,
  status VARCHAR(24) NOT NULL CHECK (status IN ('pending', 'claimed', 'expired', 'rejected')),
  ssv_transaction_id VARCHAR(200) UNIQUE,
  ssv_verified BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ NOT NULL,
  claimed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ad_reward_grants_user ON ad_reward_grants(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS system_error_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source VARCHAR(60) NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'error',
  message TEXT NOT NULL,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_system_error_logs_created ON system_error_logs(created_at DESC);
