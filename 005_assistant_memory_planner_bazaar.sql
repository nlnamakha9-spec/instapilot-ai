-- InstaPilot AI Migration: 005_assistant_memory_planner_bazaar.sql
-- Adds CafeBazaar billing support, Central AI Assistant conversations/messages,
-- Persistent Personal Planner & Tasks, and Smart Personal Memory tables.

ALTER TABLE subscription_plans
  ADD COLUMN IF NOT EXISTS bazaar_sku VARCHAR(120);

UPDATE subscription_plans
SET bazaar_sku = myket_sku
WHERE bazaar_sku IS NULL;

ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_billing_source_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_billing_source_check
  CHECK (billing_source IN ('free', 'trial', 'myket', 'cafebazaar', 'admin', 'referral'));

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_provider_check;
ALTER TABLE payments ADD CONSTRAINT payments_provider_check
  CHECK (provider IN ('myket', 'cafebazaar', 'manual', 'promo'));

CREATE TABLE IF NOT EXISTS assistant_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title VARCHAR(180) NOT NULL,
  last_tool VARCHAR(60) NOT NULL DEFAULT 'general_assistant',
  chat_locale VARCHAR(12) NOT NULL DEFAULT 'fa',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assistant_conv_user ON assistant_conversations(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS assistant_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant')),
  body_text TEXT NOT NULL,
  tool_used VARCHAR(60) NOT NULL DEFAULT 'general_assistant',
  detected_intent VARCHAR(120) NOT NULL DEFAULT 'general',
  structured_payload_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assistant_msg_conv ON assistant_messages(conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS planner_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind VARCHAR(24) NOT NULL CHECK (kind IN ('daily', 'weekly', 'monthly', 'goal', 'task', 'project')),
  title VARCHAR(200) NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category VARCHAR(80) NOT NULL DEFAULT 'general',
  due_at TIMESTAMPTZ,
  reminder_at TIMESTAMPTZ,
  is_completed BOOLEAN NOT NULL DEFAULT FALSE,
  progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent >= 0 AND progress_percent <= 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_planner_items_user ON planner_items(user_id, due_at ASC, created_at DESC);

CREATE TABLE IF NOT EXISTS memory_facts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  fact_key VARCHAR(120) NOT NULL,
  fact_value TEXT NOT NULL,
  category VARCHAR(32) NOT NULL CHECK (category IN ('preference', 'goal', 'style', 'context')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  source VARCHAR(24) NOT NULL CHECK (source IN ('user', 'ai_suggested')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_memory_facts_user ON memory_facts(user_id, updated_at DESC);
