import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import {
  AdRewardGrantRecord,
  AssistantConversationRecord,
  AssistantMessageRecord,
  AuditLogRecord,
  AutomationActivityRecord,
  AutomationRuleRecord,
  CustomerLeadRecord,
  DirectMessageRecord,
  DiscountCodeRecord,
  InstagramAccountRecord,
  InstagramCommentRecord,
  MemoryFactRecord,
  NotificationRecord,
  OAuthStateRecord,
  PaymentRecord,
  PlanCode,
  PlannerItemRecord,
  ReferralRecord,
  ScheduledPostRecord,
  SubscriptionPlanRecord,
  SubscriptionRecord,
  SupportTicketRecord,
  SystemErrorLogRecord,
  UserRecord,
  WebhookEventRecord,
  defaultNotificationPreferences,
} from "../models/types";
import { DataStore, defaultSubscriptionPlans } from "./dataStore";

export class PostgresDataStore implements DataStore {
  public readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 15,
      idleTimeoutMillis: 30_000,
    });
  }

  async init(): Promise<void> {
    const migrationsDir = path.resolve(__dirname, "../../migrations");
    if (fs.existsSync(migrationsDir)) {
      const files = fs
        .readdirSync(migrationsDir)
        .filter((f) => f.endsWith(".sql"))
        .sort();
      for (const file of files) {
        const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
        await this.pool.query(sql);
      }
    }

    // Ensure all 7 default plans exist
    for (const plan of defaultSubscriptionPlans()) {
      const existing = await this.getPlan(plan.code);
      if (!existing) {
        await this.upsertPlan(plan);
      }
    }

    const platform = await this.getSetting("platform");
    if (!platform) {
      await this.setSetting("platform", {
        demoModeEnabled: false,
        myketSandboxEnabled: true,
        trialDays: 3,
        referralRewardDays: 7,
        backupStatus: "Ready (automated daily pg_dump)",
      });
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private mapPlan(row: any): SubscriptionPlanRecord {
    return {
      code: row.code,
      nameEn: row.name_en,
      nameFa: row.name_fa,
      priceToman: Number(row.price_toman),
      durationDays: Number(row.duration_days),
      myketSku: row.myket_sku,
      bazaarSku: row.bazaar_sku || row.myket_sku,
      maxIgAccounts: Number(row.max_ig_accounts),
      monthlyAiLimit: Number(row.monthly_ai_limit),
      dailyAutomationLimit: Number(row.daily_automation_limit),
      maxTeamMembers: Number(row.max_team_members),
      analyticsTier: row.analytics_tier,
      advancedAutomation: Boolean(row.advanced_automation),
      contentScheduling: Boolean(row.content_scheduling),
      supportPriority: row.support_priority,
      trialDays: Number(row.trial_days),
      isActive: Boolean(row.is_active),
      updatedAt: new Date(row.updated_at),
    };
  }

  private mapUser(row: any): UserRecord {
    return {
      id: row.id,
      firebaseUid: row.firebase_uid,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      status: row.status,
      referralCode: row.referral_code,
      referredByUserId: row.referred_by_user_id ?? undefined,
      preferredLocale: row.preferred_locale || "fa",
      fcmToken: row.fcm_token ?? undefined,
      trialUsed: Boolean(row.trial_used),
      referralBonusDays: Number(row.referral_bonus_days),
      bonusAiCredits: Number(row.bonus_ai_credits || 0),
      notificationPrefs: row.notification_prefs_json
        ? { ...defaultNotificationPreferences(), ...row.notification_prefs_json }
        : defaultNotificationPreferences(),
      childDirectedAds: Boolean(row.child_directed_ads),
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
      deletedAt: row.deleted_at ? new Date(row.deleted_at) : undefined,
    };
  }

  private mapSubscription(row: any): SubscriptionRecord {
    return {
      id: row.id,
      userId: row.user_id,
      planCode: row.plan_code,
      status: row.status,
      billingSource: row.billing_source,
      startAt: new Date(row.start_at),
      expiresAt: new Date(row.expires_at),
      autoRenew: Boolean(row.auto_renew),
      cancelledAt: row.cancelled_at ? new Date(row.cancelled_at) : undefined,
      cancellationReason: row.cancellation_reason ?? undefined,
      paymentId: row.payment_id ?? undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  private mapPayment(row: any): PaymentRecord {
    return {
      id: row.id,
      userId: row.user_id,
      subscriptionId: row.subscription_id ?? undefined,
      planCode: row.plan_code,
      provider: row.provider,
      sku: row.sku,
      orderId: row.order_id,
      purchaseTokenHash: row.purchase_token_hash,
      originalAmountToman: Number(row.original_amount_toman),
      discountAmountToman: Number(row.discount_amount_toman),
      finalAmountToman: Number(row.final_amount_toman),
      discountCodeId: row.discount_code_id ?? undefined,
      status: row.status,
      environment: row.environment,
      receiptPayloadEncrypted: row.receipt_payload_encrypted ?? undefined,
      errorReason: row.error_reason ?? undefined,
      verifiedAt: row.verified_at ? new Date(row.verified_at) : undefined,
      refundedAt: row.refunded_at ? new Date(row.refunded_at) : undefined,
      createdAt: new Date(row.created_at),
    };
  }

  private mapDiscount(row: any): DiscountCodeRecord {
    return {
      id: row.id,
      code: row.code,
      discountType: row.discount_type,
      discountValue: Number(row.discount_value),
      maxUses: Number(row.max_uses),
      currentUses: Number(row.current_uses),
      oneTimePerUser: Boolean(row.one_time_per_user),
      campaignName: row.campaign_name,
      expiresAt: new Date(row.expires_at),
      isActive: Boolean(row.is_active),
      createdAt: new Date(row.created_at),
    };
  }

  private mapReferral(row: any): ReferralRecord {
    return {
      id: row.id,
      referrerUserId: row.referrer_user_id,
      referredUserId: row.referred_user_id,
      referralCode: row.referral_code,
      status: row.status,
      rewardDays: Number(row.reward_days),
      rewardedAt: row.rewarded_at ? new Date(row.rewarded_at) : undefined,
      createdAt: new Date(row.created_at),
    };
  }

  private mapIgAccount(row: any): InstagramAccountRecord {
    return {
      id: row.id,
      userId: row.user_id,
      igUserId: row.ig_user_id || row.external_ig_id || "",
      username: row.handle,
      displayName: row.display_name,
      accountType: row.account_type || "BUSINESS",
      profilePictureUrl: row.profile_picture_url ?? undefined,
      followersCount: Number(row.followers_count || 0),
      mediaCount: Number(row.media_count || 0),
      connectionMode: row.connection_mode,
      status: row.status,
      accessTokenEncrypted: row.access_token_encrypted || "",
      tokenExpiresAt: row.token_expires_at ? new Date(row.token_expires_at) : undefined,
      permissionsGranted: Array.isArray(row.permissions_granted) ? row.permissions_granted : [],
      lastSyncedAt: row.last_synced_at ? new Date(row.last_synced_at) : undefined,
      lastError: row.last_error ?? undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at || row.created_at),
    };
  }

  private mapDirectMessage(row: any): DirectMessageRecord {
    return {
      id: row.id,
      userId: row.user_id,
      accountId: row.account_id,
      conversationId: row.conversation_id,
      externalMessageId: row.external_message_id,
      senderId: row.sender_id,
      senderUsername: row.sender_username,
      senderName: row.sender_name,
      text: row.body_text,
      isFromPage: Boolean(row.is_from_page),
      sentAt: new Date(row.sent_at),
      windowExpiresAt: new Date(row.window_expires_at),
      category: row.category,
      purchaseIntent: row.purchase_intent,
      importance: row.importance,
      suggestedReply: row.suggested_reply ?? undefined,
      deliveryStatus: row.delivery_status,
      deliveryError: row.delivery_error ?? undefined,
      handoffToHuman: Boolean(row.handoff_to_human),
      handoffNote: row.handoff_note ?? undefined,
      createdAt: new Date(row.created_at),
    };
  }

  private mapComment(row: any): InstagramCommentRecord {
    return {
      id: row.id,
      userId: row.user_id,
      accountId: row.account_id,
      mediaId: row.media_id,
      mediaCaption: row.media_caption ?? undefined,
      mediaPermalink: row.media_permalink ?? undefined,
      externalCommentId: row.external_comment_id,
      authorUsername: row.author_username,
      text: row.body_text,
      commentedAt: new Date(row.commented_at),
      isSpam: Boolean(row.is_spam),
      spamReason: row.spam_reason ?? undefined,
      isHidden: Boolean(row.is_hidden),
      topic: row.topic,
      purchaseIntent: row.purchase_intent,
      suggestedReply: row.suggested_reply ?? undefined,
      replyText: row.reply_text ?? undefined,
      replyStatus: row.reply_status,
      errorReason: row.error_reason ?? undefined,
    };
  }

  private mapRule(row: any): AutomationRuleRecord {
    return {
      id: row.id,
      userId: row.user_id,
      igAccountId: row.ig_account_id,
      accountHandle: row.account_handle || "",
      name: row.name,
      triggerType: row.trigger_type,
      triggerKeywords: row.trigger_keywords,
      isFaq: Boolean(row.is_faq),
      readyTemplate: row.response_template,
      aiEnabled: Boolean(row.ai_enabled),
      aiTone: row.ai_tone,
      isActive: Boolean(row.is_active),
      scheduledFor: row.scheduled_for ? new Date(row.scheduled_for) : undefined,
      executionsToday: Number(row.executions_today || 0),
      lastExecutedAt: row.last_executed_at ? new Date(row.last_executed_at) : undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at || row.created_at),
    };
  }

  private mapScheduledPost(row: any): ScheduledPostRecord {
    return {
      id: row.id,
      userId: row.user_id,
      accountId: row.account_id,
      accountHandle: row.account_handle,
      mediaType: row.media_type,
      caption: row.caption,
      mediaUrl: row.media_url,
      coverUrl: row.cover_url ?? undefined,
      shareToFeed: Boolean(row.share_to_feed),
      scheduledAt: row.scheduled_at ? new Date(row.scheduled_at) : undefined,
      timezone: row.timezone || "UTC",
      status: row.status,
      externalContainerId: row.external_container_id ?? undefined,
      externalMediaId: row.external_media_id ?? undefined,
      permalink: row.permalink ?? undefined,
      retryCount: Number(row.retry_count || 0),
      errorReason: row.error_reason ?? undefined,
      publishedAt: row.published_at ? new Date(row.published_at) : undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  // Plans
  async listPlans(): Promise<SubscriptionPlanRecord[]> {
    const res = await this.pool.query("SELECT * FROM subscription_plans ORDER BY price_toman ASC");
    return res.rows.map((r) => this.mapPlan(r));
  }

  async getPlan(code: PlanCode): Promise<SubscriptionPlanRecord | null> {
    const res = await this.pool.query("SELECT * FROM subscription_plans WHERE code = $1", [code]);
    return res.rows[0] ? this.mapPlan(res.rows[0]) : null;
  }

  async upsertPlan(plan: SubscriptionPlanRecord): Promise<SubscriptionPlanRecord> {
    const res = await this.pool.query(
      `INSERT INTO subscription_plans (
        code, name_en, name_fa, price_toman, duration_days, myket_sku, bazaar_sku,
        max_ig_accounts, monthly_ai_limit, daily_automation_limit, max_team_members,
        analytics_tier, advanced_automation, content_scheduling, support_priority, trial_days, is_active, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,NOW())
      ON CONFLICT (code) DO UPDATE SET
        name_en = EXCLUDED.name_en,
        name_fa = EXCLUDED.name_fa,
        price_toman = EXCLUDED.price_toman,
        duration_days = EXCLUDED.duration_days,
        myket_sku = EXCLUDED.myket_sku,
        bazaar_sku = EXCLUDED.bazaar_sku,
        max_ig_accounts = EXCLUDED.max_ig_accounts,
        monthly_ai_limit = EXCLUDED.monthly_ai_limit,
        daily_automation_limit = EXCLUDED.daily_automation_limit,
        max_team_members = EXCLUDED.max_team_members,
        analytics_tier = EXCLUDED.analytics_tier,
        advanced_automation = EXCLUDED.advanced_automation,
        content_scheduling = EXCLUDED.content_scheduling,
        support_priority = EXCLUDED.support_priority,
        trial_days = EXCLUDED.trial_days,
        is_active = EXCLUDED.is_active,
        updated_at = NOW()
      RETURNING *`,
      [
        plan.code,
        plan.nameEn,
        plan.nameFa,
        plan.priceToman,
        plan.durationDays,
        plan.myketSku,
        plan.bazaarSku ?? plan.myketSku,
        plan.maxIgAccounts,
        plan.monthlyAiLimit,
        plan.dailyAutomationLimit,
        plan.maxTeamMembers,
        plan.analyticsTier,
        plan.advancedAutomation,
        plan.contentScheduling,
        plan.supportPriority,
        plan.trialDays,
        plan.isActive,
      ]
    );
    return this.mapPlan(res.rows[0]);
  }

  // Users
  async getUserById(id: string): Promise<UserRecord | null> {
    const res = await this.pool.query("SELECT * FROM users WHERE id = $1", [id]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async getUserByFirebaseUid(uid: string): Promise<UserRecord | null> {
    const res = await this.pool.query("SELECT * FROM users WHERE firebase_uid = $1", [uid]);
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async getUserByReferralCode(code: string): Promise<UserRecord | null> {
    const res = await this.pool.query(
      "SELECT * FROM users WHERE UPPER(referral_code) = UPPER($1)",
      [code.trim()]
    );
    return res.rows[0] ? this.mapUser(res.rows[0]) : null;
  }

  async listUsers(search?: string): Promise<UserRecord[]> {
    if (!search?.trim()) {
      const res = await this.pool.query("SELECT * FROM users ORDER BY created_at DESC");
      return res.rows.map((r) => this.mapUser(r));
    }
    const q = `%${search.trim().toLowerCase()}%`;
    const res = await this.pool.query(
      `SELECT * FROM users
       WHERE LOWER(email) LIKE $1 OR LOWER(display_name) LIKE $1 OR LOWER(referral_code) LIKE $1
       ORDER BY created_at DESC`,
      [q]
    );
    return res.rows.map((r) => this.mapUser(r));
  }

  async saveUser(user: UserRecord): Promise<UserRecord> {
    const id = user.id || crypto.randomUUID();
    const prefsJson = JSON.stringify(user.notificationPrefs ?? defaultNotificationPreferences());
    const res = await this.pool.query(
      `INSERT INTO users (
        id, firebase_uid, email, display_name, role, status, referral_code,
        referred_by_user_id, preferred_locale, fcm_token, trial_used, referral_bonus_days,
        bonus_ai_credits, notification_prefs_json, child_directed_ads,
        created_at, updated_at, deleted_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NOW(),$17)
      ON CONFLICT (id) DO UPDATE SET
        email = EXCLUDED.email,
        display_name = EXCLUDED.display_name,
        role = EXCLUDED.role,
        status = EXCLUDED.status,
        referred_by_user_id = EXCLUDED.referred_by_user_id,
        preferred_locale = EXCLUDED.preferred_locale,
        fcm_token = EXCLUDED.fcm_token,
        trial_used = EXCLUDED.trial_used,
        referral_bonus_days = EXCLUDED.referral_bonus_days,
        bonus_ai_credits = EXCLUDED.bonus_ai_credits,
        notification_prefs_json = EXCLUDED.notification_prefs_json,
        child_directed_ads = EXCLUDED.child_directed_ads,
        updated_at = NOW(),
        deleted_at = EXCLUDED.deleted_at
      RETURNING *`,
      [
        id,
        user.firebaseUid,
        user.email,
        user.displayName,
        user.role,
        user.status,
        user.referralCode,
        user.referredByUserId ?? null,
        user.preferredLocale,
        user.fcmToken ?? null,
        user.trialUsed,
        user.referralBonusDays,
        user.bonusAiCredits ?? 0,
        prefsJson,
        Boolean(user.childDirectedAds),
        user.createdAt,
        user.deletedAt ?? null,
      ]
    );
    return this.mapUser(res.rows[0]);
  }

  // Subscriptions
  async listSubscriptionsByUser(userId: string): Promise<SubscriptionRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM subscriptions WHERE user_id = $1 ORDER BY created_at DESC",
      [userId]
    );
    return res.rows.map((r) => this.mapSubscription(r));
  }

  async listAllSubscriptions(): Promise<SubscriptionRecord[]> {
    const res = await this.pool.query("SELECT * FROM subscriptions ORDER BY created_at DESC");
    return res.rows.map((r) => this.mapSubscription(r));
  }

  async saveSubscription(sub: SubscriptionRecord): Promise<SubscriptionRecord> {
    const id = sub.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO subscriptions (
        id, user_id, plan_code, status, billing_source, start_at, expires_at,
        auto_renew, cancelled_at, cancellation_reason, payment_id, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        start_at = EXCLUDED.start_at,
        expires_at = EXCLUDED.expires_at,
        auto_renew = EXCLUDED.auto_renew,
        cancelled_at = EXCLUDED.cancelled_at,
        cancellation_reason = EXCLUDED.cancellation_reason,
        payment_id = EXCLUDED.payment_id,
        updated_at = NOW()
      RETURNING *`,
      [
        id,
        sub.userId,
        sub.planCode,
        sub.status,
        sub.billingSource,
        sub.startAt,
        sub.expiresAt,
        sub.autoRenew,
        sub.cancelledAt ?? null,
        sub.cancellationReason ?? null,
        sub.paymentId ?? null,
        sub.createdAt,
      ]
    );
    return this.mapSubscription(res.rows[0]);
  }

  // Payments
  async findPaymentByTokenHash(tokenHash: string): Promise<PaymentRecord | null> {
    const res = await this.pool.query("SELECT * FROM payments WHERE purchase_token_hash = $1", [
      tokenHash,
    ]);
    return res.rows[0] ? this.mapPayment(res.rows[0]) : null;
  }

  async findPaymentByOrderId(orderId: string): Promise<PaymentRecord | null> {
    const res = await this.pool.query("SELECT * FROM payments WHERE order_id = $1", [orderId]);
    return res.rows[0] ? this.mapPayment(res.rows[0]) : null;
  }

  async listPaymentsByUser(userId: string): Promise<PaymentRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM payments WHERE user_id = $1 ORDER BY created_at DESC",
      [userId]
    );
    return res.rows.map((r) => this.mapPayment(r));
  }

  async listAllPayments(): Promise<PaymentRecord[]> {
    const res = await this.pool.query("SELECT * FROM payments ORDER BY created_at DESC");
    return res.rows.map((r) => this.mapPayment(r));
  }

  async savePayment(payment: PaymentRecord): Promise<PaymentRecord> {
    const id = payment.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO payments (
        id, user_id, subscription_id, plan_code, provider, sku, order_id, purchase_token_hash,
        original_amount_toman, discount_amount_toman, final_amount_toman, discount_code_id,
        status, environment, receipt_payload_encrypted, error_reason, verified_at, refunded_at, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        error_reason = EXCLUDED.error_reason,
        verified_at = EXCLUDED.verified_at,
        refunded_at = EXCLUDED.refunded_at
      RETURNING *`,
      [
        id,
        payment.userId,
        payment.subscriptionId ?? null,
        payment.planCode,
        payment.provider,
        payment.sku,
        payment.orderId,
        payment.purchaseTokenHash,
        payment.originalAmountToman,
        payment.discountAmountToman,
        payment.finalAmountToman,
        payment.discountCodeId ?? null,
        payment.status,
        payment.environment,
        payment.receiptPayloadEncrypted ?? null,
        payment.errorReason ?? null,
        payment.verifiedAt ?? null,
        payment.refundedAt ?? null,
        payment.createdAt,
      ]
    );
    return this.mapPayment(res.rows[0]);
  }

  // Discounts
  async getDiscountByCode(code: string): Promise<DiscountCodeRecord | null> {
    const res = await this.pool.query(
      "SELECT * FROM discount_codes WHERE UPPER(code) = UPPER($1)",
      [code.trim()]
    );
    return res.rows[0] ? this.mapDiscount(res.rows[0]) : null;
  }

  async listDiscounts(): Promise<DiscountCodeRecord[]> {
    const res = await this.pool.query("SELECT * FROM discount_codes ORDER BY created_at DESC");
    return res.rows.map((r) => this.mapDiscount(r));
  }

  async saveDiscount(discount: DiscountCodeRecord): Promise<DiscountCodeRecord> {
    const id = discount.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO discount_codes (
        id, code, discount_type, discount_value, max_uses, current_uses,
        one_time_per_user, campaign_name, expires_at, is_active, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (code) DO UPDATE SET
        current_uses = EXCLUDED.current_uses,
        is_active = EXCLUDED.is_active,
        max_uses = EXCLUDED.max_uses
      RETURNING *`,
      [
        id,
        discount.code.trim().toUpperCase(),
        discount.discountType,
        discount.discountValue,
        discount.maxUses,
        discount.currentUses,
        discount.oneTimePerUser,
        discount.campaignName,
        discount.expiresAt,
        discount.isActive,
        discount.createdAt,
      ]
    );
    return this.mapDiscount(res.rows[0]);
  }

  async hasUserRedeemedDiscount(discountId: string, userId: string): Promise<boolean> {
    const res = await this.pool.query(
      "SELECT 1 FROM discount_redemptions WHERE discount_code_id = $1 AND user_id = $2 LIMIT 1",
      [discountId, userId]
    );
    return res.rows.length > 0;
  }

  async recordDiscountRedemption(
    discountId: string,
    userId: string,
    paymentId: string,
    discountToman: number
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO discount_redemptions (discount_code_id, user_id, payment_id, discount_toman)
       VALUES ($1,$2,$3,$4)`,
      [discountId, userId, paymentId, discountToman]
    );
  }

  // Referrals
  async getReferralByReferredUser(referredUserId: string): Promise<ReferralRecord | null> {
    const res = await this.pool.query(
      "SELECT * FROM referrals WHERE referred_user_id = $1",
      [referredUserId]
    );
    return res.rows[0] ? this.mapReferral(res.rows[0]) : null;
  }

  async listReferralsByReferrer(referrerUserId: string): Promise<ReferralRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM referrals WHERE referrer_user_id = $1 ORDER BY created_at DESC",
      [referrerUserId]
    );
    return res.rows.map((r) => this.mapReferral(r));
  }

  async listAllReferrals(): Promise<ReferralRecord[]> {
    const res = await this.pool.query("SELECT * FROM referrals ORDER BY created_at DESC");
    return res.rows.map((r) => this.mapReferral(r));
  }

  async saveReferral(referral: ReferralRecord): Promise<ReferralRecord> {
    const id = referral.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO referrals (
        id, referrer_user_id, referred_user_id, referral_code, status, reward_days, rewarded_at, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        reward_days = EXCLUDED.reward_days,
        rewarded_at = EXCLUDED.rewarded_at
      RETURNING *`,
      [
        id,
        referral.referrerUserId,
        referral.referredUserId,
        referral.referralCode,
        referral.status,
        referral.rewardDays,
        referral.rewardedAt ?? null,
        referral.createdAt,
      ]
    );
    return this.mapReferral(res.rows[0]);
  }

  // Usage Counters
  async getMonthlyAiUsage(userId: string, monthKey: string): Promise<number> {
    const res = await this.pool.query(
      "SELECT requests_used FROM ai_usage_logs WHERE user_id = $1 AND month_key = $2",
      [userId, monthKey]
    );
    return res.rows[0] ? Number(res.rows[0].requests_used) : 0;
  }

  async incrementMonthlyAiUsage(userId: string, monthKey: string, delta: number): Promise<number> {
    const res = await this.pool.query(
      `INSERT INTO ai_usage_logs (user_id, month_key, requests_used, updated_at)
       VALUES ($1,$2,$3,NOW())
       ON CONFLICT (user_id, month_key) DO UPDATE SET
         requests_used = ai_usage_logs.requests_used + EXCLUDED.requests_used,
         updated_at = NOW()
       RETURNING requests_used`,
      [userId, monthKey, delta]
    );
    return Number(res.rows[0].requests_used);
  }

  async getConnectedIgCount(userId: string): Promise<number> {
    const res = await this.pool.query(
      "SELECT COUNT(*)::int AS cnt FROM instagram_accounts WHERE user_id = $1 AND status = 'connected'",
      [userId]
    );
    return Number(res.rows[0]?.cnt || 0);
  }

  async setConnectedIgCount(userId: string, count: number): Promise<void> {
    await this.pool.query(
      `INSERT INTO usage_counters (user_id, counter_type, period_key, count_val, updated_at)
       VALUES ($1,'ig_count','current',$2,NOW())
       ON CONFLICT (user_id, counter_type, period_key) DO UPDATE SET
         count_val = EXCLUDED.count_val, updated_at = NOW()`,
      [userId, count]
    );
  }

  async getDailyAutomationCount(userId: string, dayKey: string): Promise<number> {
    const res = await this.pool.query(
      "SELECT count_val FROM usage_counters WHERE user_id = $1 AND counter_type = 'daily_auto' AND period_key = $2",
      [userId, dayKey]
    );
    return res.rows[0] ? Number(res.rows[0].count_val) : 0;
  }

  async incrementDailyAutomationCount(userId: string, dayKey: string, delta: number): Promise<number> {
    const res = await this.pool.query(
      `INSERT INTO usage_counters (user_id, counter_type, period_key, count_val, updated_at)
       VALUES ($1,'daily_auto',$2,$3,NOW())
       ON CONFLICT (user_id, counter_type, period_key) DO UPDATE SET
         count_val = usage_counters.count_val + EXCLUDED.count_val, updated_at = NOW()
       RETURNING count_val`,
      [userId, dayKey, delta]
    );
    return Number(res.rows[0].count_val);
  }

  async getTeamMemberCount(userId: string): Promise<number> {
    const res = await this.pool.query(
      "SELECT count_val FROM usage_counters WHERE user_id = $1 AND counter_type = 'team_count' AND period_key = 'current'",
      [userId]
    );
    return res.rows[0] ? Number(res.rows[0].count_val) : 1;
  }

  async setTeamMemberCount(userId: string, count: number): Promise<void> {
    await this.pool.query(
      `INSERT INTO usage_counters (user_id, counter_type, period_key, count_val, updated_at)
       VALUES ($1,'team_count','current',$2,NOW())
       ON CONFLICT (user_id, counter_type, period_key) DO UPDATE SET
         count_val = EXCLUDED.count_val, updated_at = NOW()`,
      [userId, count]
    );
  }

  // Notifications & Tickets & Audit Logs & Settings
  async listNotifications(userId: string): Promise<NotificationRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
      [userId]
    );
    return res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      type: r.type,
      titleEn: r.title_en,
      titleFa: r.title_fa,
      bodyEn: r.body_en,
      bodyFa: r.body_fa,
      fcmMessageId: r.fcm_message_id ?? undefined,
      isRead: Boolean(r.is_read),
      createdAt: new Date(r.created_at),
    }));
  }

  async saveNotification(n: NotificationRecord): Promise<NotificationRecord> {
    const id = n.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO notifications (id, user_id, type, title_en, title_fa, body_en, body_fa, fcm_message_id, is_read, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET is_read = EXCLUDED.is_read
       RETURNING *`,
      [id, n.userId, n.type, n.titleEn, n.titleFa, n.bodyEn, n.bodyFa, n.fcmMessageId ?? null, n.isRead, n.createdAt]
    );
    const r = res.rows[0];
    return {
      id: r.id,
      userId: r.user_id,
      type: r.type,
      titleEn: r.title_en,
      titleFa: r.title_fa,
      bodyEn: r.body_en,
      bodyFa: r.body_fa,
      fcmMessageId: r.fcm_message_id ?? undefined,
      isRead: Boolean(r.is_read),
      createdAt: new Date(r.created_at),
    };
  }

  async listTickets(userId?: string): Promise<SupportTicketRecord[]> {
    const res = userId
      ? await this.pool.query("SELECT * FROM support_tickets WHERE user_id = $1 ORDER BY updated_at DESC", [userId])
      : await this.pool.query("SELECT * FROM support_tickets ORDER BY updated_at DESC LIMIT 200");
    return res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      subject: r.subject,
      message: r.message,
      priority: r.priority,
      status: r.status,
      adminReply: r.admin_reply ?? undefined,
      createdAt: new Date(r.created_at),
      updatedAt: new Date(r.updated_at),
    }));
  }

  async saveTicket(t: SupportTicketRecord): Promise<SupportTicketRecord> {
    const id = t.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO support_tickets (id, user_id, subject, message, priority, status, admin_reply, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         admin_reply = EXCLUDED.admin_reply,
         updated_at = NOW()
       RETURNING *`,
      [id, t.userId, t.subject, t.message, t.priority, t.status, t.adminReply ?? null, t.createdAt]
    );
    const r = res.rows[0];
    return {
      id: r.id,
      userId: r.user_id,
      subject: r.subject,
      message: r.message,
      priority: r.priority,
      status: r.status,
      adminReply: r.admin_reply ?? undefined,
      createdAt: new Date(r.created_at),
      updatedAt: new Date(r.updated_at),
    };
  }

  async listAuditLogs(limit = 100): Promise<AuditLogRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT $1",
      [limit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      actorUserId: r.actor_user_id ?? undefined,
      actorEmail: r.actor_email,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      metadata: r.metadata_json || {},
      ipAddress: r.ip_address ?? undefined,
      createdAt: new Date(r.created_at),
    }));
  }

  async appendAuditLog(log: AuditLogRecord): Promise<AuditLogRecord> {
    const id = log.id || crypto.randomUUID();
    await this.pool.query(
      `INSERT INTO audit_logs (id, actor_user_id, actor_email, action, target_type, target_id, metadata_json, ip_address, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        id,
        log.actorUserId ?? null,
        log.actorEmail,
        log.action,
        log.targetType,
        log.targetId,
        JSON.stringify(log.metadata || {}),
        log.ipAddress ?? null,
        log.createdAt,
      ]
    );
    return { ...log, id };
  }

  async getSetting(key: string): Promise<Record<string, unknown> | null> {
    const res = await this.pool.query("SELECT value_json FROM system_settings WHERE key = $1", [key]);
    return res.rows[0]?.value_json ?? null;
  }

  async setSetting(key: string, value: Record<string, unknown>): Promise<void> {
    await this.pool.query(
      `INSERT INTO system_settings (key, value_json, updated_at)
       VALUES ($1,$2,NOW())
       ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()`,
      [key, JSON.stringify(value)]
    );
  }

  // Instagram OAuth, Accounts, Messages, Comments, Automation, Webhooks
  async saveOAuthState(record: OAuthStateRecord): Promise<void> {
    await this.pool.query(
      `INSERT INTO instagram_oauth_states (state, user_id, app_redirect_uri, expires_at, used, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [record.state, record.userId, record.appRedirectUri, record.expiresAt, record.used, record.createdAt]
    );
  }

  async consumeOAuthState(state: string): Promise<OAuthStateRecord | null> {
    const res = await this.pool.query(
      `UPDATE instagram_oauth_states
       SET used = TRUE
       WHERE state = $1 AND used = FALSE AND expires_at > NOW()
       RETURNING *`,
      [state]
    );
    if (!res.rows[0]) return null;
    const r = res.rows[0];
    return {
      state: r.state,
      userId: r.user_id,
      appRedirectUri: r.app_redirect_uri,
      expiresAt: new Date(r.expires_at),
      used: Boolean(r.used),
      createdAt: new Date(r.created_at),
    };
  }

  async listInstagramAccounts(userId: string): Promise<InstagramAccountRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM instagram_accounts WHERE user_id = $1 ORDER BY created_at DESC",
      [userId]
    );
    return res.rows.map((r) => this.mapIgAccount(r));
  }

  async getInstagramAccount(accountId: string): Promise<InstagramAccountRecord | null> {
    const res = await this.pool.query("SELECT * FROM instagram_accounts WHERE id = $1", [accountId]);
    return res.rows[0] ? this.mapIgAccount(res.rows[0]) : null;
  }

  async findInstagramAccountByIgUserId(igUserId: string): Promise<InstagramAccountRecord | null> {
    const res = await this.pool.query(
      "SELECT * FROM instagram_accounts WHERE (ig_user_id = $1 OR external_ig_id = $1) AND status <> 'disconnected' LIMIT 1",
      [igUserId]
    );
    return res.rows[0] ? this.mapIgAccount(res.rows[0]) : null;
  }

  async saveInstagramAccount(account: InstagramAccountRecord): Promise<InstagramAccountRecord> {
    const id = account.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO instagram_accounts (
        id, user_id, handle, display_name, connection_mode, external_ig_id, ig_user_id,
        account_type, profile_picture_url, followers_count, media_count, access_token_encrypted,
        status, token_expires_at, permissions_granted, last_synced_at, last_error, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,NOW())
      ON CONFLICT (id) DO UPDATE SET
        handle = EXCLUDED.handle,
        display_name = EXCLUDED.display_name,
        account_type = EXCLUDED.account_type,
        profile_picture_url = EXCLUDED.profile_picture_url,
        followers_count = EXCLUDED.followers_count,
        media_count = EXCLUDED.media_count,
        access_token_encrypted = EXCLUDED.access_token_encrypted,
        status = EXCLUDED.status,
        token_expires_at = EXCLUDED.token_expires_at,
        permissions_granted = EXCLUDED.permissions_granted,
        last_synced_at = EXCLUDED.last_synced_at,
        last_error = EXCLUDED.last_error,
        updated_at = NOW()
      RETURNING *`,
      [
        id,
        account.userId,
        account.username,
        account.displayName,
        account.connectionMode,
        account.igUserId,
        account.igUserId,
        account.accountType,
        account.profilePictureUrl ?? null,
        account.followersCount,
        account.mediaCount,
        account.accessTokenEncrypted,
        account.status,
        account.tokenExpiresAt ?? null,
        JSON.stringify(account.permissionsGranted || []),
        account.lastSyncedAt ?? null,
        account.lastError ?? null,
        account.createdAt,
      ]
    );
    return this.mapIgAccount(res.rows[0]);
  }

  async deleteInstagramAccount(accountId: string): Promise<void> {
    await this.pool.query("DELETE FROM instagram_accounts WHERE id = $1", [accountId]);
  }

  async listDirectMessages(userId: string, accountId?: string): Promise<DirectMessageRecord[]> {
    const res = accountId
      ? await this.pool.query(
          "SELECT * FROM dm_messages WHERE user_id = $1 AND account_id = $2 ORDER BY sent_at DESC",
          [userId, accountId]
        )
      : await this.pool.query("SELECT * FROM dm_messages WHERE user_id = $1 ORDER BY sent_at DESC", [userId]);
    return res.rows.map((r) => this.mapDirectMessage(r));
  }

  async getDirectMessage(messageId: string): Promise<DirectMessageRecord | null> {
    const res = await this.pool.query("SELECT * FROM dm_messages WHERE id = $1", [messageId]);
    return res.rows[0] ? this.mapDirectMessage(res.rows[0]) : null;
  }

  async saveDirectMessage(m: DirectMessageRecord): Promise<DirectMessageRecord> {
    const id = m.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO dm_messages (
        id, user_id, account_id, conversation_id, external_message_id, sender_id,
        sender_username, sender_name, body_text, is_from_page, sent_at, window_expires_at,
        category, purchase_intent, importance, suggested_reply, delivery_status, delivery_error,
        handoff_to_human, handoff_note, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
      ON CONFLICT (id) DO UPDATE SET
        suggested_reply = EXCLUDED.suggested_reply,
        delivery_status = EXCLUDED.delivery_status,
        delivery_error = EXCLUDED.delivery_error,
        handoff_to_human = EXCLUDED.handoff_to_human,
        handoff_note = EXCLUDED.handoff_note
      RETURNING *`,
      [
        id,
        m.userId,
        m.accountId,
        m.conversationId,
        m.externalMessageId,
        m.senderId,
        m.senderUsername,
        m.senderName,
        m.text,
        m.isFromPage,
        m.sentAt,
        m.windowExpiresAt,
        m.category,
        m.purchaseIntent,
        m.importance,
        m.suggestedReply ?? null,
        m.deliveryStatus,
        m.deliveryError ?? null,
        Boolean(m.handoffToHuman),
        m.handoffNote ?? null,
        m.createdAt,
      ]
    );
    return this.mapDirectMessage(res.rows[0]);
  }

  async listComments(userId: string, accountId?: string): Promise<InstagramCommentRecord[]> {
    const res = accountId
      ? await this.pool.query(
          "SELECT * FROM ig_comments WHERE user_id = $1 AND account_id = $2 ORDER BY commented_at DESC",
          [userId, accountId]
        )
      : await this.pool.query("SELECT * FROM ig_comments WHERE user_id = $1 ORDER BY commented_at DESC", [userId]);
    return res.rows.map((r) => this.mapComment(r));
  }

  async getComment(commentId: string): Promise<InstagramCommentRecord | null> {
    const res = await this.pool.query("SELECT * FROM ig_comments WHERE id = $1", [commentId]);
    return res.rows[0] ? this.mapComment(res.rows[0]) : null;
  }

  async saveComment(c: InstagramCommentRecord): Promise<InstagramCommentRecord> {
    const id = c.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO ig_comments (
        id, user_id, account_id, media_id, media_caption, media_permalink, external_comment_id,
        author_username, body_text, commented_at, is_spam, spam_reason, is_hidden, topic,
        purchase_intent, suggested_reply, reply_text, reply_status, error_reason
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
      ON CONFLICT (id) DO UPDATE SET
        is_hidden = EXCLUDED.is_hidden,
        suggested_reply = EXCLUDED.suggested_reply,
        reply_text = EXCLUDED.reply_text,
        reply_status = EXCLUDED.reply_status,
        error_reason = EXCLUDED.error_reason
      RETURNING *`,
      [
        id,
        c.userId,
        c.accountId,
        c.mediaId,
        c.mediaCaption ?? null,
        c.mediaPermalink ?? null,
        c.externalCommentId,
        c.authorUsername,
        c.text,
        c.commentedAt,
        c.isSpam,
        c.spamReason ?? null,
        c.isHidden,
        c.topic,
        c.purchaseIntent,
        c.suggestedReply ?? null,
        c.replyText ?? null,
        c.replyStatus,
        c.errorReason ?? null,
      ]
    );
    return this.mapComment(res.rows[0]);
  }

  async listAutomationRules(userId: string): Promise<AutomationRuleRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM automation_rules WHERE user_id = $1 ORDER BY created_at DESC",
      [userId]
    );
    return res.rows.map((r) => this.mapRule(r));
  }

  async getAutomationRule(ruleId: string): Promise<AutomationRuleRecord | null> {
    const res = await this.pool.query("SELECT * FROM automation_rules WHERE id = $1", [ruleId]);
    return res.rows[0] ? this.mapRule(res.rows[0]) : null;
  }

  async saveAutomationRule(r: AutomationRuleRecord): Promise<AutomationRuleRecord> {
    const id = r.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO automation_rules (
        id, user_id, ig_account_id, account_handle, name, trigger_type, trigger_keywords,
        is_faq, ai_enabled, ai_tone, response_template, is_active, scheduled_for,
        executions_today, last_executed_at, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NOW())
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        trigger_type = EXCLUDED.trigger_type,
        trigger_keywords = EXCLUDED.trigger_keywords,
        is_faq = EXCLUDED.is_faq,
        ai_enabled = EXCLUDED.ai_enabled,
        ai_tone = EXCLUDED.ai_tone,
        response_template = EXCLUDED.response_template,
        is_active = EXCLUDED.is_active,
        scheduled_for = EXCLUDED.scheduled_for,
        executions_today = EXCLUDED.executions_today,
        last_executed_at = EXCLUDED.last_executed_at,
        updated_at = NOW()
      RETURNING *`,
      [
        id,
        r.userId,
        r.igAccountId,
        r.accountHandle,
        r.name,
        r.triggerType,
        r.triggerKeywords,
        r.isFaq,
        r.aiEnabled,
        r.aiTone,
        r.readyTemplate,
        r.isActive,
        r.scheduledFor ?? null,
        r.executionsToday,
        r.lastExecutedAt ?? null,
        r.createdAt,
      ]
    );
    return this.mapRule(res.rows[0]);
  }

  async deleteAutomationRule(ruleId: string): Promise<void> {
    await this.pool.query("DELETE FROM automation_rules WHERE id = $1", [ruleId]);
  }

  async hasAutomationExecuted(idempotencyKey: string): Promise<boolean> {
    const res = await this.pool.query(
      "SELECT 1 FROM automation_executions WHERE idempotency_key = $1 LIMIT 1",
      [idempotencyKey]
    );
    return res.rows.length > 0;
  }

  async recordAutomationExecution(userId: string, ruleId: string, idempotencyKey: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO automation_executions (user_id, rule_id, idempotency_key)
       VALUES ($1,$2,$3) ON CONFLICT (idempotency_key) DO NOTHING`,
      [userId, ruleId, idempotencyKey]
    );
  }

  async listAutomationActivities(userId: string, limit = 100): Promise<AutomationActivityRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM automation_activities WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2",
      [userId, limit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      igAccountId: r.ig_account_id,
      ruleId: r.rule_id ?? undefined,
      actionType: r.action_type,
      targetHandle: r.target_handle,
      summary: r.summary,
      status: r.status,
      createdAt: new Date(r.created_at),
    }));
  }

  async appendAutomationActivity(a: AutomationActivityRecord): Promise<AutomationActivityRecord> {
    const id = a.id || crypto.randomUUID();
    await this.pool.query(
      `INSERT INTO automation_activities (id, user_id, ig_account_id, rule_id, action_type, target_handle, summary, status, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, a.userId, a.igAccountId, a.ruleId ?? null, a.actionType, a.targetHandle, a.summary, a.status, a.createdAt]
    );
    return { ...a, id };
  }

  async listCustomerLeads(userId: string): Promise<CustomerLeadRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM customer_leads WHERE user_id = $1 ORDER BY updated_at DESC",
      [userId]
    );
    return res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      accountId: r.account_id,
      igHandle: r.ig_handle,
      displayName: r.display_name,
      segment: r.segment,
      lastIntent: r.last_intent,
      lastTopic: r.last_topic,
      lastMessageSnippet: r.last_message_snippet,
      updatedAt: new Date(r.updated_at),
    }));
  }

  async saveCustomerLead(l: CustomerLeadRecord): Promise<CustomerLeadRecord> {
    const id = l.id && /^[0-9a-fA-F-]{36}$/.test(l.id) ? l.id : crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO customer_leads (
        id, user_id, account_id, ig_handle, display_name, segment, last_intent, last_topic, last_message_snippet, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
      ON CONFLICT (user_id, ig_handle) DO UPDATE SET
        display_name = EXCLUDED.display_name,
        segment = EXCLUDED.segment,
        last_intent = EXCLUDED.last_intent,
        last_topic = EXCLUDED.last_topic,
        last_message_snippet = EXCLUDED.last_message_snippet,
        updated_at = NOW()
      RETURNING *`,
      [
        id,
        l.userId,
        l.accountId,
        l.igHandle,
        l.displayName,
        l.segment,
        l.lastIntent,
        l.lastTopic,
        l.lastMessageSnippet,
      ]
    );
    const r = res.rows[0];
    return {
      id: r.id,
      userId: r.user_id,
      accountId: r.account_id,
      igHandle: r.ig_handle,
      displayName: r.display_name,
      segment: r.segment,
      lastIntent: r.last_intent,
      lastTopic: r.last_topic,
      lastMessageSnippet: r.last_message_snippet,
      updatedAt: new Date(r.updated_at),
    };
  }

  async listWebhookEvents(limit = 50): Promise<WebhookEventRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM webhook_events ORDER BY received_at DESC LIMIT $1",
      [limit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      objectType: r.object_type,
      entryId: r.entry_id,
      eventType: r.event_type,
      signatureValid: Boolean(r.signature_valid),
      summary: r.summary,
      receivedAt: new Date(r.received_at),
    }));
  }

  async appendWebhookEvent(ev: WebhookEventRecord): Promise<WebhookEventRecord> {
    const id = ev.id || crypto.randomUUID();
    await this.pool.query(
      `INSERT INTO webhook_events (id, object_type, entry_id, event_type, signature_valid, summary, received_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [id, ev.objectType, ev.entryId, ev.eventType, ev.signatureValid, ev.summary, ev.receivedAt]
    );
    return { ...ev, id };
  }

  // Content Publishing & Scheduling
  async listScheduledPosts(userId: string, accountId?: string): Promise<ScheduledPostRecord[]> {
    const res = accountId
      ? await this.pool.query(
          "SELECT * FROM scheduled_posts WHERE user_id = $1 AND account_id = $2 ORDER BY created_at DESC",
          [userId, accountId]
        )
      : await this.pool.query(
          "SELECT * FROM scheduled_posts WHERE user_id = $1 ORDER BY created_at DESC",
          [userId]
        );
    return res.rows.map((r) => this.mapScheduledPost(r));
  }

  async listDueScheduledPosts(now = new Date()): Promise<ScheduledPostRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM scheduled_posts WHERE status = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= $1 ORDER BY scheduled_at ASC",
      [now]
    );
    return res.rows.map((r) => this.mapScheduledPost(r));
  }

  async getScheduledPost(postId: string): Promise<ScheduledPostRecord | null> {
    const res = await this.pool.query("SELECT * FROM scheduled_posts WHERE id = $1", [postId]);
    return res.rows[0] ? this.mapScheduledPost(res.rows[0]) : null;
  }

  async saveScheduledPost(p: ScheduledPostRecord): Promise<ScheduledPostRecord> {
    const id = p.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO scheduled_posts (
        id, user_id, account_id, account_handle, media_type, caption, media_url, cover_url,
        share_to_feed, scheduled_at, timezone, status, external_container_id, external_media_id, permalink,
        retry_count, error_reason, published_at, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,NOW())
      ON CONFLICT (id) DO UPDATE SET
        media_type = EXCLUDED.media_type,
        caption = EXCLUDED.caption,
        media_url = EXCLUDED.media_url,
        cover_url = EXCLUDED.cover_url,
        share_to_feed = EXCLUDED.share_to_feed,
        scheduled_at = EXCLUDED.scheduled_at,
        timezone = EXCLUDED.timezone,
        status = EXCLUDED.status,
        external_container_id = EXCLUDED.external_container_id,
        external_media_id = EXCLUDED.external_media_id,
        permalink = EXCLUDED.permalink,
        retry_count = EXCLUDED.retry_count,
        error_reason = EXCLUDED.error_reason,
        published_at = EXCLUDED.published_at,
        updated_at = NOW()
      RETURNING *`,
      [
        id,
        p.userId,
        p.accountId,
        p.accountHandle,
        p.mediaType,
        p.caption,
        p.mediaUrl,
        p.coverUrl ?? null,
        p.shareToFeed,
        p.scheduledAt ?? null,
        p.timezone || "UTC",
        p.status,
        p.externalContainerId ?? null,
        p.externalMediaId ?? null,
        p.permalink ?? null,
        p.retryCount,
        p.errorReason ?? null,
        p.publishedAt ?? null,
        p.createdAt,
      ]
    );
    return this.mapScheduledPost(res.rows[0]);
  }

  async deleteScheduledPost(postId: string): Promise<void> {
    await this.pool.query("DELETE FROM scheduled_posts WHERE id = $1", [postId]);
  }

  private mapAdRewardGrant(row: any): AdRewardGrantRecord {
    return {
      id: row.id,
      userId: row.user_id,
      challengeNonce: row.challenge_nonce,
      adUnitId: row.ad_unit_id,
      rewardType: row.reward_type,
      creditsGranted: Number(row.credits_granted),
      status: row.status,
      ssvTransactionId: row.ssv_transaction_id ?? undefined,
      ssvVerified: Boolean(row.ssv_verified),
      expiresAt: new Date(row.expires_at),
      claimedAt: row.claimed_at ? new Date(row.claimed_at) : undefined,
      createdAt: new Date(row.created_at),
    };
  }

  async listAdRewardGrantsByUser(userId: string): Promise<AdRewardGrantRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM ad_reward_grants WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
      [userId]
    );
    return res.rows.map((r) => this.mapAdRewardGrant(r));
  }

  async getAdRewardGrantByNonce(nonce: string): Promise<AdRewardGrantRecord | null> {
    const res = await this.pool.query(
      "SELECT * FROM ad_reward_grants WHERE challenge_nonce = $1",
      [nonce]
    );
    return res.rows[0] ? this.mapAdRewardGrant(res.rows[0]) : null;
  }

  async findAdRewardGrantBySsvTx(txId: string): Promise<AdRewardGrantRecord | null> {
    const res = await this.pool.query(
      "SELECT * FROM ad_reward_grants WHERE ssv_transaction_id = $1",
      [txId]
    );
    return res.rows[0] ? this.mapAdRewardGrant(res.rows[0]) : null;
  }

  async saveAdRewardGrant(grant: AdRewardGrantRecord): Promise<AdRewardGrantRecord> {
    const id = grant.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO ad_reward_grants (
        id, user_id, challenge_nonce, ad_unit_id, reward_type, credits_granted,
        status, ssv_transaction_id, ssv_verified, expires_at, claimed_at, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status,
        ssv_transaction_id = EXCLUDED.ssv_transaction_id,
        ssv_verified = EXCLUDED.ssv_verified,
        claimed_at = EXCLUDED.claimed_at
      RETURNING *`,
      [
        id,
        grant.userId,
        grant.challengeNonce,
        grant.adUnitId,
        grant.rewardType,
        grant.creditsGranted,
        grant.status,
        grant.ssvTransactionId ?? null,
        grant.ssvVerified,
        grant.expiresAt,
        grant.claimedAt ?? null,
        grant.createdAt,
      ]
    );
    return this.mapAdRewardGrant(res.rows[0]);
  }

  async listSystemErrorLogs(limit = 100): Promise<SystemErrorLogRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM system_error_logs ORDER BY created_at DESC LIMIT $1",
      [limit]
    );
    return res.rows.map((r) => ({
      id: r.id,
      source: r.source,
      severity: r.severity,
      message: r.message,
      userId: r.user_id ?? undefined,
      metadata: r.metadata_json || {},
      createdAt: new Date(r.created_at),
    }));
  }

  async appendSystemErrorLog(log: SystemErrorLogRecord): Promise<SystemErrorLogRecord> {
    const id = log.id || crypto.randomUUID();
    await this.pool.query(
      `INSERT INTO system_error_logs (id, source, severity, message, user_id, metadata_json, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [
        id,
        log.source,
        log.severity,
        log.message,
        log.userId ?? null,
        JSON.stringify(log.metadata || {}),
        log.createdAt,
      ]
    );
    return { ...log, id };
  }

  // Central AI Assistant Conversations & Messages
  async listAssistantConversations(
    userId: string,
    query?: string
  ): Promise<AssistantConversationRecord[]> {
    const q = query?.trim();
    const res = q
      ? await this.pool.query(
          "SELECT * FROM assistant_conversations WHERE user_id = $1 AND LOWER(title) LIKE LOWER($2) ORDER BY updated_at DESC LIMIT 60",
          [userId, `%${q}%`]
        )
      : await this.pool.query(
          "SELECT * FROM assistant_conversations WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 60",
          [userId]
        );
    return res.rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      title: r.title,
      lastTool: r.last_tool,
      chatLocale: r.chat_locale || "fa",
      createdAt: new Date(r.created_at),
      updatedAt: new Date(r.updated_at),
    }));
  }

  async getAssistantConversation(
    conversationId: string
  ): Promise<AssistantConversationRecord | null> {
    const res = await this.pool.query(
      "SELECT * FROM assistant_conversations WHERE id = $1",
      [conversationId]
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: r.id,
      userId: r.user_id,
      title: r.title,
      lastTool: r.last_tool,
      chatLocale: r.chat_locale || "fa",
      createdAt: new Date(r.created_at),
      updatedAt: new Date(r.updated_at),
    };
  }

  async saveAssistantConversation(
    conv: AssistantConversationRecord
  ): Promise<AssistantConversationRecord> {
    const id = conv.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO assistant_conversations (id, user_id, title, last_tool, chat_locale, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,NOW())
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title,
         last_tool = EXCLUDED.last_tool,
         chat_locale = EXCLUDED.chat_locale,
         updated_at = NOW()
       RETURNING *`,
      [id, conv.userId, conv.title, conv.lastTool, conv.chatLocale, conv.createdAt]
    );
    const r = res.rows[0];
    return {
      id: r.id,
      userId: r.user_id,
      title: r.title,
      lastTool: r.last_tool,
      chatLocale: r.chat_locale || "fa",
      createdAt: new Date(r.created_at),
      updatedAt: new Date(r.updated_at),
    };
  }

  async renameAssistantConversation(
    conversationId: string,
    userId: string,
    title: string
  ): Promise<AssistantConversationRecord | null> {
    const res = await this.pool.query(
      `UPDATE assistant_conversations
       SET title = $3, updated_at = NOW()
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [conversationId, userId, title.trim().slice(0, 120)]
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: r.id,
      userId: r.user_id,
      title: r.title,
      lastTool: r.last_tool,
      chatLocale: r.chat_locale || "fa",
      createdAt: new Date(r.created_at),
      updatedAt: new Date(r.updated_at),
    };
  }

  async deleteAssistantConversation(conversationId: string, userId: string): Promise<void> {
    await this.pool.query(
      "DELETE FROM assistant_conversations WHERE id = $1 AND user_id = $2",
      [conversationId, userId]
    );
  }

  async listAssistantMessages(
    conversationId: string,
    userId: string
  ): Promise<AssistantMessageRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM assistant_messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at ASC LIMIT 200",
      [conversationId, userId]
    );
    return res.rows.map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      userId: r.user_id,
      role: r.role,
      text: r.body_text,
      toolUsed: r.tool_used,
      detectedIntent: r.detected_intent,
      structuredPayloadJson: r.structured_payload_json ?? undefined,
      createdAt: new Date(r.created_at),
    }));
  }

  async saveAssistantMessage(msg: AssistantMessageRecord): Promise<AssistantMessageRecord> {
    const id = msg.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO assistant_messages (
        id, conversation_id, user_id, role, body_text, tool_used, detected_intent, structured_payload_json, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      RETURNING *`,
      [
        id,
        msg.conversationId,
        msg.userId,
        msg.role,
        msg.text,
        msg.toolUsed,
        msg.detectedIntent,
        msg.structuredPayloadJson ? JSON.stringify(msg.structuredPayloadJson) : null,
        msg.createdAt,
      ]
    );
    const r = res.rows[0];
    return {
      id: r.id,
      conversationId: r.conversation_id,
      userId: r.user_id,
      role: r.role,
      text: r.body_text,
      toolUsed: r.tool_used,
      detectedIntent: r.detected_intent,
      structuredPayloadJson: r.structured_payload_json ?? undefined,
      createdAt: new Date(r.created_at),
    };
  }

  // Personal Planner & Task Manager
  private mapPlannerItem(r: any): PlannerItemRecord {
    return {
      id: r.id,
      userId: r.user_id,
      kind: r.kind,
      priority: r.priority || "medium",
      title: r.title,
      description: r.description || "",
      category: r.category || "general",
      dueAt: r.due_at ? new Date(r.due_at) : undefined,
      reminderAt: r.reminder_at ? new Date(r.reminder_at) : undefined,
      isCompleted: Boolean(r.is_completed),
      progressPercent: Number(r.progress_percent || 0),
      createdAt: new Date(r.created_at),
      updatedAt: new Date(r.updated_at),
    };
  }

  async listPlannerItems(userId: string): Promise<PlannerItemRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM planner_items WHERE user_id = $1 ORDER BY COALESCE(due_at, created_at) ASC LIMIT 300",
      [userId]
    );
    return res.rows.map((r) => this.mapPlannerItem(r));
  }

  async getPlannerItem(itemId: string): Promise<PlannerItemRecord | null> {
    const res = await this.pool.query("SELECT * FROM planner_items WHERE id = $1", [itemId]);
    return res.rows[0] ? this.mapPlannerItem(res.rows[0]) : null;
  }

  async savePlannerItem(item: PlannerItemRecord): Promise<PlannerItemRecord> {
    const id = item.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO planner_items (
        id, user_id, kind, priority, title, description, category, due_at, reminder_at, is_completed, progress_percent, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
      ON CONFLICT (id) DO UPDATE SET
        kind = EXCLUDED.kind,
        priority = EXCLUDED.priority,
        title = EXCLUDED.title,
        description = EXCLUDED.description,
        category = EXCLUDED.category,
        due_at = EXCLUDED.due_at,
        reminder_at = EXCLUDED.reminder_at,
        is_completed = EXCLUDED.is_completed,
        progress_percent = EXCLUDED.progress_percent,
        updated_at = NOW()
      RETURNING *`,
      [
        id,
        item.userId,
        item.kind,
        item.priority || "medium",
        item.title,
        item.description,
        item.category,
        item.dueAt ?? null,
        item.reminderAt ?? null,
        item.isCompleted,
        item.progressPercent,
        item.createdAt,
      ]
    );
    return this.mapPlannerItem(res.rows[0]);
  }

  async deletePlannerItem(itemId: string, userId: string): Promise<void> {
    await this.pool.query("DELETE FROM planner_items WHERE id = $1 AND user_id = $2", [
      itemId,
      userId,
    ]);
  }

  // Smart Personal Memory
  private mapMemoryFact(r: any): MemoryFactRecord {
    return {
      id: r.id,
      userId: r.user_id,
      key: r.fact_key,
      value: r.fact_value,
      category: r.category,
      isActive: Boolean(r.is_active),
      source: r.source,
      createdAt: new Date(r.created_at),
      updatedAt: new Date(r.updated_at),
    };
  }

  async listMemoryFacts(userId: string): Promise<MemoryFactRecord[]> {
    const res = await this.pool.query(
      "SELECT * FROM memory_facts WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 100",
      [userId]
    );
    return res.rows.map((r) => this.mapMemoryFact(r));
  }

  async getMemoryFact(factId: string): Promise<MemoryFactRecord | null> {
    const res = await this.pool.query("SELECT * FROM memory_facts WHERE id = $1", [factId]);
    return res.rows[0] ? this.mapMemoryFact(res.rows[0]) : null;
  }

  async saveMemoryFact(fact: MemoryFactRecord): Promise<MemoryFactRecord> {
    const id = fact.id || crypto.randomUUID();
    const res = await this.pool.query(
      `INSERT INTO memory_facts (
        id, user_id, fact_key, fact_value, category, is_active, source, created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())
      ON CONFLICT (id) DO UPDATE SET
        fact_key = EXCLUDED.fact_key,
        fact_value = EXCLUDED.fact_value,
        category = EXCLUDED.category,
        is_active = EXCLUDED.is_active,
        updated_at = NOW()
      RETURNING *`,
      [
        id,
        fact.userId,
        fact.key,
        fact.value,
        fact.category,
        fact.isActive,
        fact.source,
        fact.createdAt,
      ]
    );
    return this.mapMemoryFact(res.rows[0]);
  }

  async deleteMemoryFact(factId: string, userId: string): Promise<void> {
    await this.pool.query("DELETE FROM memory_facts WHERE id = $1 AND user_id = $2", [
      factId,
      userId,
    ]);
  }

  async clearMemoryFacts(userId: string): Promise<number> {
    const res = await this.pool.query(
      "DELETE FROM memory_facts WHERE user_id = $1",
      [userId]
    );
    return res.rowCount ?? 0;
  }
}
