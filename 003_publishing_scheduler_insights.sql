-- InstaPilot AI Migration: 003_publishing_scheduler_insights.sql
-- Adds Content Publishing & Reels Scheduling, Automation Idempotency, DM Human Handoff,
-- Multi-Locale User Preference ('en', 'fa', 'de', 'ar', 'tr'), and Insights Cache.

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_preferred_locale_check;
ALTER TABLE users ADD CONSTRAINT users_preferred_locale_check
  CHECK (preferred_locale IN ('en', 'fa', 'de', 'ar', 'tr'));

ALTER TABLE automation_rules DROP CONSTRAINT IF EXISTS automation_rules_trigger_type_check;
ALTER TABLE automation_rules ADD CONSTRAINT automation_rules_trigger_type_check
  CHECK (trigger_type IN ('dm_keyword', 'comment_keyword', 'story_reply', 'scheduled_post', 'faq_auto_reply'));

ALTER TABLE automation_rules
  ADD COLUMN IF NOT EXISTS account_handle VARCHAR(80) NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_faq BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS scheduled_for TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_executed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE dm_messages
  ADD COLUMN IF NOT EXISTS handoff_to_human BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS handoff_note TEXT;

CREATE TABLE IF NOT EXISTS scheduled_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
  account_handle VARCHAR(80) NOT NULL,
  media_type VARCHAR(20) NOT NULL CHECK (media_type IN ('IMAGE', 'VIDEO', 'REELS')),
  caption TEXT NOT NULL,
  media_url TEXT NOT NULL,
  cover_url TEXT,
  share_to_feed BOOLEAN NOT NULL DEFAULT TRUE,
  scheduled_at TIMESTAMPTZ,
  status VARCHAR(24) NOT NULL CHECK (status IN ('draft', 'scheduled', 'publishing', 'published', 'failed', 'cancelled')),
  external_container_id VARCHAR(160),
  external_media_id VARCHAR(160),
  permalink TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  error_reason TEXT,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_posts_due ON scheduled_posts(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_scheduled_posts_user ON scheduled_posts(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS automation_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rule_id UUID NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
  idempotency_key VARCHAR(200) UNIQUE NOT NULL,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS usage_counters (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  counter_type VARCHAR(40) NOT NULL,
  period_key VARCHAR(20) NOT NULL,
  count_val INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, counter_type, period_key)
);

CREATE TABLE IF NOT EXISTS instagram_insights_cache (
  account_id UUID NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
  period VARCHAR(20) NOT NULL,
  payload_json JSONB NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, period)
);
