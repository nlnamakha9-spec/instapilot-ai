-- InstaPilot AI Commercial PostgreSQL Schema & Initial Seed
-- Migration: 001_initial_schema.sql

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  firebase_uid VARCHAR(128) UNIQUE NOT NULL,
  email VARCHAR(200) UNIQUE NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  referral_code VARCHAR(32) UNIQUE NOT NULL,
  referred_by_user_id UUID REFERENCES users(id),
  preferred_locale VARCHAR(5) NOT NULL DEFAULT 'en' CHECK (preferred_locale IN ('en', 'fa')),
  fcm_token TEXT,
  trial_used BOOLEAN NOT NULL DEFAULT FALSE,
  referral_bonus_days INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS subscription_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) UNIQUE NOT NULL CHECK (code IN (
    'free', 'pro_monthly', 'pro_quarterly', 'pro_six_months', 'pro_yearly', 'business_monthly', 'business_yearly'
  )),
  name_en VARCHAR(80) NOT NULL,
  name_fa VARCHAR(80) NOT NULL,
  price_toman BIGINT NOT NULL CHECK (price_toman >= 0),
  duration_days INTEGER NOT NULL CHECK (duration_days >= 1),
  myket_sku VARCHAR(100) NOT NULL,
  max_ig_accounts INTEGER NOT NULL DEFAULT 1,
  monthly_ai_limit INTEGER NOT NULL DEFAULT 50,
  daily_automation_limit INTEGER NOT NULL DEFAULT 25,
  max_team_members INTEGER NOT NULL DEFAULT 1,
  analytics_tier VARCHAR(20) NOT NULL DEFAULT 'basic' CHECK (analytics_tier IN ('basic', 'advanced')),
  advanced_automation BOOLEAN NOT NULL DEFAULT FALSE,
  content_scheduling BOOLEAN NOT NULL DEFAULT FALSE,
  support_priority VARCHAR(20) NOT NULL DEFAULT 'standard' CHECK (support_priority IN ('standard', 'priority')),
  trial_days INTEGER NOT NULL DEFAULT 3,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_code VARCHAR(40) NOT NULL REFERENCES subscription_plans(code),
  status VARCHAR(20) NOT NULL CHECK (status IN ('trial', 'active', 'expired', 'cancelled', 'revoked')),
  billing_source VARCHAR(20) NOT NULL CHECK (billing_source IN ('free', 'trial', 'myket', 'admin', 'referral')),
  start_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  auto_renew BOOLEAN NOT NULL DEFAULT FALSE,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  payment_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_user_status ON subscriptions(user_id, status, expires_at DESC);

CREATE TABLE IF NOT EXISTS discount_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(40) UNIQUE NOT NULL,
  discount_type VARCHAR(20) NOT NULL CHECK (discount_type IN ('percentage', 'fixed')),
  discount_value BIGINT NOT NULL CHECK (discount_value > 0),
  max_uses INTEGER NOT NULL DEFAULT 100,
  current_uses INTEGER NOT NULL DEFAULT 0,
  one_time_per_user BOOLEAN NOT NULL DEFAULT TRUE,
  campaign_name VARCHAR(100) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_id UUID REFERENCES subscriptions(id),
  plan_code VARCHAR(40) NOT NULL REFERENCES subscription_plans(code),
  provider VARCHAR(20) NOT NULL DEFAULT 'myket',
  sku VARCHAR(100) NOT NULL,
  order_id VARCHAR(160) UNIQUE NOT NULL,
  purchase_token_hash VARCHAR(128) UNIQUE NOT NULL,
  original_amount_toman BIGINT NOT NULL,
  discount_amount_toman BIGINT NOT NULL DEFAULT 0,
  final_amount_toman BIGINT NOT NULL,
  discount_code_id UUID REFERENCES discount_codes(id),
  status VARCHAR(20) NOT NULL CHECK (status IN ('pending', 'verified', 'failed', 'refunded')),
  environment VARCHAR(20) NOT NULL CHECK (environment IN ('production', 'demo_sandbox')),
  receipt_payload_encrypted TEXT,
  error_reason TEXT,
  verified_at TIMESTAMPTZ,
  refunded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status, created_at DESC);

CREATE TABLE IF NOT EXISTS discount_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  discount_code_id UUID NOT NULL REFERENCES discount_codes(id),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payment_id UUID REFERENCES payments(id),
  discount_toman BIGINT NOT NULL,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referred_user_id UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  referral_code VARCHAR(32) NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('pending', 'qualified', 'rewarded', 'rejected')),
  reward_days INTEGER NOT NULL DEFAULT 7,
  rewarded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (referrer_user_id <> referred_user_id)
);

CREATE TABLE IF NOT EXISTS instagram_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  handle VARCHAR(60) NOT NULL,
  display_name VARCHAR(80) NOT NULL,
  connection_mode VARCHAR(20) NOT NULL CHECK (connection_mode IN ('demo', 'production')),
  external_ig_id VARCHAR(128),
  access_token_encrypted TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'paused', 'disconnected')),
  followers_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS automation_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ig_account_id UUID NOT NULL REFERENCES instagram_accounts(id) ON DELETE CASCADE,
  name VARCHAR(100) NOT NULL,
  trigger_type VARCHAR(30) NOT NULL CHECK (trigger_type IN ('dm_keyword', 'comment_keyword', 'story_reply', 'scheduled_post')),
  trigger_keywords TEXT NOT NULL,
  ai_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ai_tone VARCHAR(60) NOT NULL DEFAULT 'Friendly',
  response_template TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  executions_today INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month_key CHAR(7) NOT NULL,
  requests_used INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, month_key)
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject VARCHAR(120) NOT NULL,
  message TEXT NOT NULL,
  priority VARCHAR(20) NOT NULL CHECK (priority IN ('standard', 'priority')),
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved')),
  admin_reply TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type VARCHAR(60) NOT NULL,
  title_en VARCHAR(140) NOT NULL,
  title_fa VARCHAR(140) NOT NULL,
  body_en TEXT NOT NULL,
  body_fa TEXT NOT NULL,
  fcm_message_id VARCHAR(200),
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id),
  actor_email VARCHAR(200) NOT NULL,
  action VARCHAR(100) NOT NULL,
  target_type VARCHAR(60) NOT NULL,
  target_id VARCHAR(128) NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS system_settings (
  key VARCHAR(64) PRIMARY KEY,
  value_json JSONB NOT NULL,
  updated_by VARCHAR(200),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Default 7 Commercial Subscription Plans
INSERT INTO subscription_plans (
  code, name_en, name_fa, price_toman, duration_days, myket_sku,
  max_ig_accounts, monthly_ai_limit, daily_automation_limit, max_team_members,
  analytics_tier, advanced_automation, content_scheduling, support_priority, trial_days
) VALUES
  ('free', 'Free', 'رایگان', 0, 3650, 'instapilot_free', 1, 50, 20, 1, 'basic', FALSE, FALSE, 'standard', 0),
  ('pro_monthly', 'Pro Monthly', 'حرفه‌ای ماهانه', 299000, 30, 'instapilot_pro_monthly', 3, 2500, 500, 1, 'advanced', TRUE, TRUE, 'standard', 3),
  ('pro_quarterly', 'Pro Quarterly', 'حرفه‌ای سه‌ماهه', 799000, 90, 'instapilot_pro_quarterly', 3, 3000, 600, 1, 'advanced', TRUE, TRUE, 'standard', 3),
  ('pro_six_months', 'Pro Six Months', 'حرفه‌ای شش‌ماهه', 1490000, 180, 'instapilot_pro_six_months', 3, 3500, 700, 1, 'advanced', TRUE, TRUE, 'standard', 3),
  ('pro_yearly', 'Pro Yearly', 'حرفه‌ای سالانه', 2990000, 365, 'instapilot_pro_yearly', 3, 5000, 1000, 2, 'advanced', TRUE, TRUE, 'priority', 3),
  ('business_monthly', 'Business Monthly', 'تجاری ماهانه', 699000, 30, 'instapilot_business_monthly', 10, 15000, 5000, 10, 'advanced', TRUE, TRUE, 'priority', 3),
  ('business_yearly', 'Business Yearly', 'تجاری سالانه', 6990000, 365, 'instapilot_business_yearly', 10, 25000, 10000, 20, 'advanced', TRUE, TRUE, 'priority', 3)
ON CONFLICT (code) DO NOTHING;
