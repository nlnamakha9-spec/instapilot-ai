-- InstaPilot AI Migration: 002_instagram_and_ai_schema.sql
-- Adds real Meta Instagram Login OAuth, encrypted token storage, DM Inbox, Comments, Leads, Automation Logs & Webhooks

ALTER TABLE instagram_accounts
  ADD COLUMN IF NOT EXISTS ig_user_id VARCHAR(128),
  ADD COLUMN IF NOT EXISTS account_type VARCHAR(30) NOT NULL DEFAULT 'BUSINESS',
  ADD COLUMN IF NOT EXISTS profile_picture_url TEXT,
  ADD COLUMN IF NOT EXISTS media_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS permissions_granted JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS instagram_oauth_states (
  state VARCHAR(128) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_redirect_uri TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS dm_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
  conversation_id VARCHAR(160) NOT NULL,
  external_message_id VARCHAR(160) UNIQUE NOT NULL,
  sender_id VARCHAR(128) NOT NULL,
  sender_username VARCHAR(80) NOT NULL,
  sender_name VARCHAR(120) NOT NULL,
  body_text TEXT NOT NULL,
  is_from_page BOOLEAN NOT NULL DEFAULT FALSE,
  sent_at TIMESTAMPTZ NOT NULL,
  window_expires_at TIMESTAMPTZ NOT NULL,
  category VARCHAR(40) NOT NULL DEFAULT 'general',
  purchase_intent VARCHAR(20) NOT NULL DEFAULT 'none',
  importance VARCHAR(20) NOT NULL DEFAULT 'normal',
  suggested_reply TEXT,
  delivery_status VARCHAR(30) NOT NULL DEFAULT 'received',
  delivery_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dm_messages_user_conv ON dm_messages(user_id, conversation_id, sent_at DESC);

CREATE TABLE IF NOT EXISTS ig_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
  media_id VARCHAR(160) NOT NULL,
  media_caption TEXT,
  media_permalink TEXT,
  external_comment_id VARCHAR(160) UNIQUE NOT NULL,
  author_username VARCHAR(80) NOT NULL,
  body_text TEXT NOT NULL,
  commented_at TIMESTAMPTZ NOT NULL,
  is_spam BOOLEAN NOT NULL DEFAULT FALSE,
  spam_reason TEXT,
  is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  topic VARCHAR(40) NOT NULL DEFAULT 'general',
  purchase_intent VARCHAR(20) NOT NULL DEFAULT 'none',
  suggested_reply TEXT,
  reply_text TEXT,
  reply_status VARCHAR(30) NOT NULL DEFAULT 'unreplied',
  error_reason TEXT
);

CREATE TABLE IF NOT EXISTS customer_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
  ig_handle VARCHAR(80) NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  segment VARCHAR(30) NOT NULL CHECK (segment IN ('interested_buyer', 'support', 'vip', 'returning', 'spam')),
  last_intent VARCHAR(20) NOT NULL DEFAULT 'none',
  last_topic VARCHAR(40) NOT NULL DEFAULT 'general',
  last_message_snippet TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, ig_handle)
);

CREATE TABLE IF NOT EXISTS automation_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ig_account_id VARCHAR(128) NOT NULL,
  rule_id UUID,
  action_type VARCHAR(40) NOT NULL,
  target_handle VARCHAR(80) NOT NULL,
  summary TEXT NOT NULL,
  status VARCHAR(30) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  object_type VARCHAR(60) NOT NULL,
  entry_id VARCHAR(128) NOT NULL,
  event_type VARCHAR(80) NOT NULL,
  signature_valid BOOLEAN NOT NULL,
  summary TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
