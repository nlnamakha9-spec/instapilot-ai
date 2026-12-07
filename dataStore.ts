import crypto from "node:crypto";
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

export interface DataStore {
  // Plans
  listPlans(): Promise<SubscriptionPlanRecord[]>;
  getPlan(code: PlanCode): Promise<SubscriptionPlanRecord | null>;
  upsertPlan(plan: SubscriptionPlanRecord): Promise<SubscriptionPlanRecord>;

  // Users
  getUserById(id: string): Promise<UserRecord | null>;
  getUserByFirebaseUid(uid: string): Promise<UserRecord | null>;
  getUserByReferralCode(code: string): Promise<UserRecord | null>;
  listUsers(search?: string): Promise<UserRecord[]>;
  saveUser(user: UserRecord): Promise<UserRecord>;

  // Subscriptions
  listSubscriptionsByUser(userId: string): Promise<SubscriptionRecord[]>;
  listAllSubscriptions(): Promise<SubscriptionRecord[]>;
  saveSubscription(sub: SubscriptionRecord): Promise<SubscriptionRecord>;

  // Payments
  findPaymentByTokenHash(tokenHash: string): Promise<PaymentRecord | null>;
  findPaymentByOrderId(orderId: string): Promise<PaymentRecord | null>;
  listPaymentsByUser(userId: string): Promise<PaymentRecord[]>;
  listAllPayments(): Promise<PaymentRecord[]>;
  savePayment(payment: PaymentRecord): Promise<PaymentRecord>;

  // Discounts
  getDiscountByCode(code: string): Promise<DiscountCodeRecord | null>;
  listDiscounts(): Promise<DiscountCodeRecord[]>;
  saveDiscount(discount: DiscountCodeRecord): Promise<DiscountCodeRecord>;
  hasUserRedeemedDiscount(discountId: string, userId: string): Promise<boolean>;
  recordDiscountRedemption(discountId: string, userId: string, paymentId: string, discountToman: number): Promise<void>;

  // Referrals
  getReferralByReferredUser(referredUserId: string): Promise<ReferralRecord | null>;
  listReferralsByReferrer(referrerUserId: string): Promise<ReferralRecord[]>;
  listAllReferrals(): Promise<ReferralRecord[]>;
  saveReferral(referral: ReferralRecord): Promise<ReferralRecord>;

  // Usage & Instagram & Rules counters
  getMonthlyAiUsage(userId: string, monthKey: string): Promise<number>;
  incrementMonthlyAiUsage(userId: string, monthKey: string, delta: number): Promise<number>;
  getConnectedIgCount(userId: string): Promise<number>;
  setConnectedIgCount(userId: string, count: number): Promise<void>;
  getDailyAutomationCount(userId: string, dayKey: string): Promise<number>;
  incrementDailyAutomationCount(userId: string, dayKey: string, delta: number): Promise<number>;
  getTeamMemberCount(userId: string): Promise<number>;
  setTeamMemberCount(userId: string, count: number): Promise<void>;

  // Notifications & Tickets & Audit Logs
  listNotifications(userId: string): Promise<NotificationRecord[]>;
  saveNotification(notification: NotificationRecord): Promise<NotificationRecord>;
  listTickets(userId?: string): Promise<SupportTicketRecord[]>;
  saveTicket(ticket: SupportTicketRecord): Promise<SupportTicketRecord>;
  listAuditLogs(limit?: number): Promise<AuditLogRecord[]>;
  appendAuditLog(log: AuditLogRecord): Promise<AuditLogRecord>;
  getSetting(key: string): Promise<Record<string, unknown> | null>;
  setSetting(key: string, value: Record<string, unknown>): Promise<void>;

  // Instagram OAuth, Accounts, Messages, Comments, Automation & Webhooks
  saveOAuthState(record: OAuthStateRecord): Promise<void>;
  consumeOAuthState(state: string): Promise<OAuthStateRecord | null>;
  listInstagramAccounts(userId: string): Promise<InstagramAccountRecord[]>;
  getInstagramAccount(accountId: string): Promise<InstagramAccountRecord | null>;
  findInstagramAccountByIgUserId(igUserId: string): Promise<InstagramAccountRecord | null>;
  saveInstagramAccount(account: InstagramAccountRecord): Promise<InstagramAccountRecord>;
  deleteInstagramAccount(accountId: string): Promise<void>;
  listDirectMessages(userId: string, accountId?: string): Promise<DirectMessageRecord[]>;
  getDirectMessage(messageId: string): Promise<DirectMessageRecord | null>;
  saveDirectMessage(message: DirectMessageRecord): Promise<DirectMessageRecord>;
  listComments(userId: string, accountId?: string): Promise<InstagramCommentRecord[]>;
  getComment(commentId: string): Promise<InstagramCommentRecord | null>;
  saveComment(comment: InstagramCommentRecord): Promise<InstagramCommentRecord>;
  listAutomationRules(userId: string): Promise<AutomationRuleRecord[]>;
  getAutomationRule(ruleId: string): Promise<AutomationRuleRecord | null>;
  saveAutomationRule(rule: AutomationRuleRecord): Promise<AutomationRuleRecord>;
  deleteAutomationRule(ruleId: string): Promise<void>;
  hasAutomationExecuted(idempotencyKey: string): Promise<boolean>;
  recordAutomationExecution(userId: string, ruleId: string, idempotencyKey: string): Promise<void>;
  listAutomationActivities(userId: string, limit?: number): Promise<AutomationActivityRecord[]>;
  appendAutomationActivity(activity: AutomationActivityRecord): Promise<AutomationActivityRecord>;
  listCustomerLeads(userId: string): Promise<CustomerLeadRecord[]>;
  saveCustomerLead(lead: CustomerLeadRecord): Promise<CustomerLeadRecord>;
  listWebhookEvents(limit?: number): Promise<WebhookEventRecord[]>;
  appendWebhookEvent(event: WebhookEventRecord): Promise<WebhookEventRecord>;

  // Content Publishing & Scheduling
  listScheduledPosts(userId: string, accountId?: string): Promise<ScheduledPostRecord[]>;
  listDueScheduledPosts(now?: Date): Promise<ScheduledPostRecord[]>;
  getScheduledPost(postId: string): Promise<ScheduledPostRecord | null>;
  saveScheduledPost(post: ScheduledPostRecord): Promise<ScheduledPostRecord>;
  deleteScheduledPost(postId: string): Promise<void>;

  // AdMob Rewarded Grants & System Error Telemetry
  listAdRewardGrantsByUser(userId: string): Promise<AdRewardGrantRecord[]>;
  getAdRewardGrantByNonce(nonce: string): Promise<AdRewardGrantRecord | null>;
  findAdRewardGrantBySsvTx(txId: string): Promise<AdRewardGrantRecord | null>;
  saveAdRewardGrant(grant: AdRewardGrantRecord): Promise<AdRewardGrantRecord>;
  listSystemErrorLogs(limit?: number): Promise<SystemErrorLogRecord[]>;
  appendSystemErrorLog(log: SystemErrorLogRecord): Promise<SystemErrorLogRecord>;

  // Central AI Assistant Conversations & Messages
  listAssistantConversations(userId: string, query?: string): Promise<AssistantConversationRecord[]>;
  getAssistantConversation(conversationId: string): Promise<AssistantConversationRecord | null>;
  saveAssistantConversation(conv: AssistantConversationRecord): Promise<AssistantConversationRecord>;
  renameAssistantConversation(conversationId: string, userId: string, title: string): Promise<AssistantConversationRecord | null>;
  deleteAssistantConversation(conversationId: string, userId: string): Promise<void>;
  listAssistantMessages(conversationId: string, userId: string): Promise<AssistantMessageRecord[]>;
  saveAssistantMessage(msg: AssistantMessageRecord): Promise<AssistantMessageRecord>;

  // Personal Planner, Goals & Task Manager
  listPlannerItems(userId: string): Promise<PlannerItemRecord[]>;
  getPlannerItem(itemId: string): Promise<PlannerItemRecord | null>;
  savePlannerItem(item: PlannerItemRecord): Promise<PlannerItemRecord>;
  deletePlannerItem(itemId: string, userId: string): Promise<void>;

  // Smart Personal Memory
  listMemoryFacts(userId: string): Promise<MemoryFactRecord[]>;
  getMemoryFact(factId: string): Promise<MemoryFactRecord | null>;
  saveMemoryFact(fact: MemoryFactRecord): Promise<MemoryFactRecord>;
  deleteMemoryFact(factId: string, userId: string): Promise<void>;
  clearMemoryFacts(userId: string): Promise<number>;
}

export function defaultSubscriptionPlans(now = new Date()): SubscriptionPlanRecord[] {
  return [
    {
      code: "free",
      nameEn: "Free",
      nameFa: "رایگان",
      priceToman: 0,
      durationDays: 3650,
      myketSku: "instapilot_free",
      maxIgAccounts: 1,
      monthlyAiLimit: 50,
      dailyAutomationLimit: 20,
      maxTeamMembers: 1,
      analyticsTier: "basic",
      advancedAutomation: false,
      contentScheduling: false,
      supportPriority: "standard",
      trialDays: 0,
      isActive: true,
      updatedAt: now,
    },
    {
      code: "pro_monthly",
      nameEn: "Pro Monthly",
      nameFa: "حرفه‌ای ماهانه",
      priceToman: 299000,
      durationDays: 30,
      myketSku: "instapilot_pro_monthly",
      maxIgAccounts: 3,
      monthlyAiLimit: 2500,
      dailyAutomationLimit: 500,
      maxTeamMembers: 1,
      analyticsTier: "advanced",
      advancedAutomation: true,
      contentScheduling: true,
      supportPriority: "standard",
      trialDays: 3,
      isActive: true,
      updatedAt: now,
    },
    {
      code: "pro_quarterly",
      nameEn: "Pro Quarterly",
      nameFa: "حرفه‌ای سه‌ماهه",
      priceToman: 799000,
      durationDays: 90,
      myketSku: "instapilot_pro_quarterly",
      maxIgAccounts: 3,
      monthlyAiLimit: 3000,
      dailyAutomationLimit: 600,
      maxTeamMembers: 1,
      analyticsTier: "advanced",
      advancedAutomation: true,
      contentScheduling: true,
      supportPriority: "standard",
      trialDays: 3,
      isActive: true,
      updatedAt: now,
    },
    {
      code: "pro_six_months",
      nameEn: "Pro Six Months",
      nameFa: "حرفه‌ای شش‌ماهه",
      priceToman: 1490000,
      durationDays: 180,
      myketSku: "instapilot_pro_six_months",
      maxIgAccounts: 3,
      monthlyAiLimit: 3500,
      dailyAutomationLimit: 700,
      maxTeamMembers: 1,
      analyticsTier: "advanced",
      advancedAutomation: true,
      contentScheduling: true,
      supportPriority: "standard",
      trialDays: 3,
      isActive: true,
      updatedAt: now,
    },
    {
      code: "pro_yearly",
      nameEn: "Pro Yearly",
      nameFa: "حرفه‌ای سالانه",
      priceToman: 2990000,
      durationDays: 365,
      myketSku: "instapilot_pro_yearly",
      maxIgAccounts: 3,
      monthlyAiLimit: 5000,
      dailyAutomationLimit: 1000,
      maxTeamMembers: 2,
      analyticsTier: "advanced",
      advancedAutomation: true,
      contentScheduling: true,
      supportPriority: "priority",
      trialDays: 3,
      isActive: true,
      updatedAt: now,
    },
    {
      code: "business_monthly",
      nameEn: "Business Monthly",
      nameFa: "تجاری ماهانه",
      priceToman: 699000,
      durationDays: 30,
      myketSku: "instapilot_business_monthly",
      maxIgAccounts: 10,
      monthlyAiLimit: 15000,
      dailyAutomationLimit: 5000,
      maxTeamMembers: 10,
      analyticsTier: "advanced",
      advancedAutomation: true,
      contentScheduling: true,
      supportPriority: "priority",
      trialDays: 3,
      isActive: true,
      updatedAt: now,
    },
    {
      code: "business_yearly",
      nameEn: "Business Yearly",
      nameFa: "تجاری سالانه",
      priceToman: 6990000,
      durationDays: 365,
      myketSku: "instapilot_business_yearly",
      maxIgAccounts: 10,
      monthlyAiLimit: 25000,
      dailyAutomationLimit: 10000,
      maxTeamMembers: 20,
      analyticsTier: "advanced",
      advancedAutomation: true,
      contentScheduling: true,
      supportPriority: "priority",
      trialDays: 3,
      isActive: true,
      updatedAt: now,
    },
  ];
}

export class InMemoryDataStore implements DataStore {
  private plans = new Map<PlanCode, SubscriptionPlanRecord>();
  private users = new Map<string, UserRecord>();
  private subscriptions = new Map<string, SubscriptionRecord>();
  private payments = new Map<string, PaymentRecord>();
  private discounts = new Map<string, DiscountCodeRecord>();
  private discountRedemptions = new Set<string>();
  private referrals = new Map<string, ReferralRecord>();
  private aiUsage = new Map<string, number>();
  private igCount = new Map<string, number>();
  private dailyAutoCount = new Map<string, number>();
  private teamCount = new Map<string, number>();
  private notifications: NotificationRecord[] = [];
  private tickets = new Map<string, SupportTicketRecord>();
  private auditLogs: AuditLogRecord[] = [];
  private settings = new Map<string, Record<string, unknown>>();
  private oauthStates = new Map<string, OAuthStateRecord>();
  private igAccounts = new Map<string, InstagramAccountRecord>();
  private directMessages = new Map<string, DirectMessageRecord>();
  private comments = new Map<string, InstagramCommentRecord>();
  private automationRules = new Map<string, AutomationRuleRecord>();
  private automationActivities: AutomationActivityRecord[] = [];
  private automationExecutions = new Set<string>();
  private customerLeads = new Map<string, CustomerLeadRecord>();
  private webhookEvents: WebhookEventRecord[] = [];
  private scheduledPosts = new Map<string, ScheduledPostRecord>();
  private adRewardGrants = new Map<string, AdRewardGrantRecord>();
  private systemErrorLogs: SystemErrorLogRecord[] = [];
  private assistantConversations = new Map<string, AssistantConversationRecord>();
  private assistantMessages = new Map<string, AssistantMessageRecord>();
  private plannerItems = new Map<string, PlannerItemRecord>();
  private memoryFacts = new Map<string, MemoryFactRecord>();

  constructor() {
    for (const plan of defaultSubscriptionPlans()) {
      this.plans.set(plan.code, { ...plan, bazaarSku: plan.bazaarSku ?? plan.myketSku });
    }
    this.settings.set("platform", {
      demoModeEnabled: false,
      myketSandboxEnabled: true,
      trialDays: 3,
      referralRewardDays: 7,
      backupStatus: "Ready (automated daily pg_dump)",
    });
  }

  async listPlans(): Promise<SubscriptionPlanRecord[]> {
    return Array.from(this.plans.values());
  }

  async getPlan(code: PlanCode): Promise<SubscriptionPlanRecord | null> {
    return this.plans.get(code) ?? null;
  }

  async upsertPlan(plan: SubscriptionPlanRecord): Promise<SubscriptionPlanRecord> {
    this.plans.set(plan.code, { ...plan, updatedAt: new Date() });
    return this.plans.get(plan.code)!;
  }

  async getUserById(id: string): Promise<UserRecord | null> {
    return this.users.get(id) ?? null;
  }

  async getUserByFirebaseUid(uid: string): Promise<UserRecord | null> {
    for (const u of this.users.values()) {
      if (u.firebaseUid === uid) return u;
    }
    return null;
  }

  async getUserByReferralCode(code: string): Promise<UserRecord | null> {
    const normalized = code.trim().toUpperCase();
    for (const u of this.users.values()) {
      if (u.referralCode.toUpperCase() === normalized) return u;
    }
    return null;
  }

  async listUsers(search?: string): Promise<UserRecord[]> {
    const all = Array.from(this.users.values());
    if (!search?.trim()) return all;
    const q = search.trim().toLowerCase();
    return all.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q) ||
        u.referralCode.toLowerCase().includes(q)
    );
  }

  async saveUser(user: UserRecord): Promise<UserRecord> {
    const id = user.id || crypto.randomUUID();
    const record: UserRecord = {
      ...user,
      id,
      bonusAiCredits: user.bonusAiCredits ?? 0,
      notificationPrefs: user.notificationPrefs ?? defaultNotificationPreferences(),
      childDirectedAds: user.childDirectedAds ?? false,
      updatedAt: new Date(),
    };
    this.users.set(id, record);
    return record;
  }

  async listSubscriptionsByUser(userId: string): Promise<SubscriptionRecord[]> {
    return Array.from(this.subscriptions.values())
      .filter((s) => s.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async listAllSubscriptions(): Promise<SubscriptionRecord[]> {
    return Array.from(this.subscriptions.values()).sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
    );
  }

  async saveSubscription(sub: SubscriptionRecord): Promise<SubscriptionRecord> {
    const id = sub.id || crypto.randomUUID();
    const record = { ...sub, id, updatedAt: new Date() };
    this.subscriptions.set(id, record);
    return record;
  }

  async findPaymentByTokenHash(tokenHash: string): Promise<PaymentRecord | null> {
    for (const p of this.payments.values()) {
      if (p.purchaseTokenHash === tokenHash) return p;
    }
    return null;
  }

  async findPaymentByOrderId(orderId: string): Promise<PaymentRecord | null> {
    for (const p of this.payments.values()) {
      if (p.orderId === orderId) return p;
    }
    return null;
  }

  async listPaymentsByUser(userId: string): Promise<PaymentRecord[]> {
    return Array.from(this.payments.values())
      .filter((p) => p.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async listAllPayments(): Promise<PaymentRecord[]> {
    return Array.from(this.payments.values()).sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
    );
  }

  async savePayment(payment: PaymentRecord): Promise<PaymentRecord> {
    const id = payment.id || crypto.randomUUID();
    const record = { ...payment, id };
    this.payments.set(id, record);
    return record;
  }

  async getDiscountByCode(code: string): Promise<DiscountCodeRecord | null> {
    return this.discounts.get(code.trim().toUpperCase()) ?? null;
  }

  async listDiscounts(): Promise<DiscountCodeRecord[]> {
    return Array.from(this.discounts.values());
  }

  async saveDiscount(discount: DiscountCodeRecord): Promise<DiscountCodeRecord> {
    const normalized = discount.code.trim().toUpperCase();
    const record = { ...discount, id: discount.id || crypto.randomUUID(), code: normalized };
    this.discounts.set(normalized, record);
    return record;
  }

  async hasUserRedeemedDiscount(discountId: string, userId: string): Promise<boolean> {
    return this.discountRedemptions.has(`${discountId}:${userId}`);
  }

  async recordDiscountRedemption(
    discountId: string,
    userId: string,
    _paymentId: string,
    _discountToman: number
  ): Promise<void> {
    this.discountRedemptions.add(`${discountId}:${userId}`);
  }

  async getReferralByReferredUser(referredUserId: string): Promise<ReferralRecord | null> {
    for (const r of this.referrals.values()) {
      if (r.referredUserId === referredUserId) return r;
    }
    return null;
  }

  async listReferralsByReferrer(referrerUserId: string): Promise<ReferralRecord[]> {
    return Array.from(this.referrals.values()).filter(
      (r) => r.referrerUserId === referrerUserId
    );
  }

  async listAllReferrals(): Promise<ReferralRecord[]> {
    return Array.from(this.referrals.values());
  }

  async saveReferral(referral: ReferralRecord): Promise<ReferralRecord> {
    const id = referral.id || crypto.randomUUID();
    const record = { ...referral, id };
    this.referrals.set(id, record);
    return record;
  }

  async getMonthlyAiUsage(userId: string, monthKey: string): Promise<number> {
    return this.aiUsage.get(`${userId}:${monthKey}`) ?? 0;
  }

  async incrementMonthlyAiUsage(userId: string, monthKey: string, delta: number): Promise<number> {
    const k = `${userId}:${monthKey}`;
    const next = (this.aiUsage.get(k) ?? 0) + delta;
    this.aiUsage.set(k, next);
    return next;
  }

  async getConnectedIgCount(userId: string): Promise<number> {
    return this.igCount.get(userId) ?? 0;
  }

  async setConnectedIgCount(userId: string, count: number): Promise<void> {
    this.igCount.set(userId, count);
  }

  async getDailyAutomationCount(userId: string, dayKey: string): Promise<number> {
    return this.dailyAutoCount.get(`${userId}:${dayKey}`) ?? 0;
  }

  async incrementDailyAutomationCount(userId: string, dayKey: string, delta: number): Promise<number> {
    const k = `${userId}:${dayKey}`;
    const next = (this.dailyAutoCount.get(k) ?? 0) + delta;
    this.dailyAutoCount.set(k, next);
    return next;
  }

  async getTeamMemberCount(userId: string): Promise<number> {
    return this.teamCount.get(userId) ?? 1;
  }

  async setTeamMemberCount(userId: string, count: number): Promise<void> {
    this.teamCount.set(userId, count);
  }

  async listNotifications(userId: string): Promise<NotificationRecord[]> {
    return this.notifications
      .filter((n) => n.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async saveNotification(notification: NotificationRecord): Promise<NotificationRecord> {
    const record = { ...notification, id: notification.id || crypto.randomUUID() };
    this.notifications.push(record);
    return record;
  }

  async listTickets(userId?: string): Promise<SupportTicketRecord[]> {
    const all = Array.from(this.tickets.values());
    return userId ? all.filter((t) => t.userId === userId) : all;
  }

  async saveTicket(ticket: SupportTicketRecord): Promise<SupportTicketRecord> {
    const id = ticket.id || crypto.randomUUID();
    const record = { ...ticket, id, updatedAt: new Date() };
    this.tickets.set(id, record);
    return record;
  }

  async listAuditLogs(limit = 100): Promise<AuditLogRecord[]> {
    return [...this.auditLogs]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async appendAuditLog(log: AuditLogRecord): Promise<AuditLogRecord> {
    const record = { ...log, id: log.id || crypto.randomUUID() };
    this.auditLogs.push(record);
    return record;
  }

  async getSetting(key: string): Promise<Record<string, unknown> | null> {
    return this.settings.get(key) ?? null;
  }

  async setSetting(key: string, value: Record<string, unknown>): Promise<void> {
    this.settings.set(key, value);
  }

  async saveOAuthState(record: OAuthStateRecord): Promise<void> {
    this.oauthStates.set(record.state, record);
  }

  async consumeOAuthState(state: string): Promise<OAuthStateRecord | null> {
    const existing = this.oauthStates.get(state);
    if (!existing || existing.used || existing.expiresAt.getTime() < Date.now()) {
      return null;
    }
    const consumed: OAuthStateRecord = { ...existing, used: true };
    this.oauthStates.set(state, consumed);
    return consumed;
  }

  async listInstagramAccounts(userId: string): Promise<InstagramAccountRecord[]> {
    return Array.from(this.igAccounts.values())
      .filter((a) => a.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getInstagramAccount(accountId: string): Promise<InstagramAccountRecord | null> {
    return this.igAccounts.get(accountId) ?? null;
  }

  async findInstagramAccountByIgUserId(igUserId: string): Promise<InstagramAccountRecord | null> {
    for (const a of this.igAccounts.values()) {
      if (a.igUserId === igUserId && a.status !== "disconnected") return a;
    }
    return null;
  }

  async saveInstagramAccount(account: InstagramAccountRecord): Promise<InstagramAccountRecord> {
    const id = account.id || crypto.randomUUID();
    const saved = { ...account, id, updatedAt: new Date() };
    this.igAccounts.set(id, saved);
    const activeCount = Array.from(this.igAccounts.values()).filter(
      (a) => a.userId === account.userId && a.status === "connected"
    ).length;
    this.igCount.set(account.userId, activeCount);
    return saved;
  }

  async deleteInstagramAccount(accountId: string): Promise<void> {
    const existing = this.igAccounts.get(accountId);
    if (!existing) return;
    this.igAccounts.delete(accountId);
    const activeCount = Array.from(this.igAccounts.values()).filter(
      (a) => a.userId === existing.userId && a.status === "connected"
    ).length;
    this.igCount.set(existing.userId, activeCount);
  }

  async listDirectMessages(userId: string, accountId?: string): Promise<DirectMessageRecord[]> {
    return Array.from(this.directMessages.values())
      .filter((m) => m.userId === userId && (!accountId || m.accountId === accountId))
      .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
  }

  async getDirectMessage(messageId: string): Promise<DirectMessageRecord | null> {
    return this.directMessages.get(messageId) ?? null;
  }

  async saveDirectMessage(message: DirectMessageRecord): Promise<DirectMessageRecord> {
    const id = message.id || crypto.randomUUID();
    const saved = { ...message, id };
    this.directMessages.set(id, saved);
    return saved;
  }

  async listComments(userId: string, accountId?: string): Promise<InstagramCommentRecord[]> {
    return Array.from(this.comments.values())
      .filter((c) => c.userId === userId && (!accountId || c.accountId === accountId))
      .sort((a, b) => b.commentedAt.getTime() - a.commentedAt.getTime());
  }

  async getComment(commentId: string): Promise<InstagramCommentRecord | null> {
    return this.comments.get(commentId) ?? null;
  }

  async saveComment(comment: InstagramCommentRecord): Promise<InstagramCommentRecord> {
    const id = comment.id || crypto.randomUUID();
    const saved = { ...comment, id };
    this.comments.set(id, saved);
    return saved;
  }

  async listAutomationRules(userId: string): Promise<AutomationRuleRecord[]> {
    return Array.from(this.automationRules.values())
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getAutomationRule(ruleId: string): Promise<AutomationRuleRecord | null> {
    return this.automationRules.get(ruleId) ?? null;
  }

  async saveAutomationRule(rule: AutomationRuleRecord): Promise<AutomationRuleRecord> {
    const id = rule.id || crypto.randomUUID();
    const saved = { ...rule, id, updatedAt: new Date() };
    this.automationRules.set(id, saved);
    return saved;
  }

  async deleteAutomationRule(ruleId: string): Promise<void> {
    this.automationRules.delete(ruleId);
  }

  async hasAutomationExecuted(idempotencyKey: string): Promise<boolean> {
    return this.automationExecutions.has(idempotencyKey);
  }

  async recordAutomationExecution(_userId: string, _ruleId: string, idempotencyKey: string): Promise<void> {
    this.automationExecutions.add(idempotencyKey);
  }

  async listAutomationActivities(userId: string, limit = 100): Promise<AutomationActivityRecord[]> {
    return this.automationActivities
      .filter((a) => a.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async appendAutomationActivity(activity: AutomationActivityRecord): Promise<AutomationActivityRecord> {
    const saved = { ...activity, id: activity.id || crypto.randomUUID() };
    this.automationActivities.push(saved);
    return saved;
  }

  async listCustomerLeads(userId: string): Promise<CustomerLeadRecord[]> {
    return Array.from(this.customerLeads.values())
      .filter((l) => l.userId === userId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  async saveCustomerLead(lead: CustomerLeadRecord): Promise<CustomerLeadRecord> {
    const key = `${lead.userId}:${lead.igHandle.toLowerCase()}`;
    const saved = { ...lead, id: lead.id || key, updatedAt: new Date() };
    this.customerLeads.set(key, saved);
    return saved;
  }

  async listWebhookEvents(limit = 50): Promise<WebhookEventRecord[]> {
    return [...this.webhookEvents]
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime())
      .slice(0, limit);
  }

  async appendWebhookEvent(event: WebhookEventRecord): Promise<WebhookEventRecord> {
    const saved = { ...event, id: event.id || crypto.randomUUID() };
    this.webhookEvents.push(saved);
    return saved;
  }

  async listScheduledPosts(userId: string, accountId?: string): Promise<ScheduledPostRecord[]> {
    return Array.from(this.scheduledPosts.values())
      .filter((p) => p.userId === userId && (!accountId || p.accountId === accountId))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async listDueScheduledPosts(now = new Date()): Promise<ScheduledPostRecord[]> {
    return Array.from(this.scheduledPosts.values())
      .filter((p) => p.status === "scheduled" && p.scheduledAt && p.scheduledAt.getTime() <= now.getTime())
      .sort((a, b) => (a.scheduledAt?.getTime() || 0) - (b.scheduledAt?.getTime() || 0));
  }

  async getScheduledPost(postId: string): Promise<ScheduledPostRecord | null> {
    return this.scheduledPosts.get(postId) ?? null;
  }

  async saveScheduledPost(post: ScheduledPostRecord): Promise<ScheduledPostRecord> {
    const id = post.id || crypto.randomUUID();
    const saved = {
      ...post,
      id,
      timezone: post.timezone || "UTC",
      updatedAt: new Date(),
    };
    this.scheduledPosts.set(id, saved);
    return saved;
  }

  async deleteScheduledPost(postId: string): Promise<void> {
    this.scheduledPosts.delete(postId);
  }

  async listAdRewardGrantsByUser(userId: string): Promise<AdRewardGrantRecord[]> {
    return Array.from(this.adRewardGrants.values())
      .filter((g) => g.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async getAdRewardGrantByNonce(nonce: string): Promise<AdRewardGrantRecord | null> {
    for (const g of this.adRewardGrants.values()) {
      if (g.challengeNonce === nonce) return g;
    }
    return null;
  }

  async findAdRewardGrantBySsvTx(txId: string): Promise<AdRewardGrantRecord | null> {
    for (const g of this.adRewardGrants.values()) {
      if (g.ssvTransactionId === txId) return g;
    }
    return null;
  }

  async saveAdRewardGrant(grant: AdRewardGrantRecord): Promise<AdRewardGrantRecord> {
    const id = grant.id || crypto.randomUUID();
    const saved = { ...grant, id };
    this.adRewardGrants.set(id, saved);
    return saved;
  }

  async listSystemErrorLogs(limit = 100): Promise<SystemErrorLogRecord[]> {
    return [...this.systemErrorLogs]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit);
  }

  async appendSystemErrorLog(log: SystemErrorLogRecord): Promise<SystemErrorLogRecord> {
    const saved = { ...log, id: log.id || crypto.randomUUID() };
    this.systemErrorLogs.push(saved);
    return saved;
  }

  async listAssistantConversations(
    userId: string,
    query?: string
  ): Promise<AssistantConversationRecord[]> {
    const q = query?.trim().toLowerCase();
    return Array.from(this.assistantConversations.values())
      .filter((c) => c.userId === userId && (!q || c.title.toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  async getAssistantConversation(conversationId: string): Promise<AssistantConversationRecord | null> {
    return this.assistantConversations.get(conversationId) ?? null;
  }

  async saveAssistantConversation(
    conv: AssistantConversationRecord
  ): Promise<AssistantConversationRecord> {
    const id = conv.id || crypto.randomUUID();
    const saved = { ...conv, id, updatedAt: new Date() };
    this.assistantConversations.set(id, saved);
    return saved;
  }

  async renameAssistantConversation(
    conversationId: string,
    userId: string,
    title: string
  ): Promise<AssistantConversationRecord | null> {
    const existing = this.assistantConversations.get(conversationId);
    if (!existing || existing.userId !== userId) return null;
    const updated = { ...existing, title: title.trim().slice(0, 120), updatedAt: new Date() };
    this.assistantConversations.set(conversationId, updated);
    return updated;
  }

  async deleteAssistantConversation(conversationId: string, userId: string): Promise<void> {
    const existing = this.assistantConversations.get(conversationId);
    if (!existing || existing.userId !== userId) return;
    this.assistantConversations.delete(conversationId);
    for (const [msgId, m] of this.assistantMessages.entries()) {
      if (m.conversationId === conversationId && m.userId === userId) {
        this.assistantMessages.delete(msgId);
      }
    }
  }

  async listAssistantMessages(
    conversationId: string,
    userId: string
  ): Promise<AssistantMessageRecord[]> {
    return Array.from(this.assistantMessages.values())
      .filter((m) => m.conversationId === conversationId && m.userId === userId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async saveAssistantMessage(msg: AssistantMessageRecord): Promise<AssistantMessageRecord> {
    const id = msg.id || crypto.randomUUID();
    const saved = { ...msg, id };
    this.assistantMessages.set(id, saved);
    return saved;
  }

  async listPlannerItems(userId: string): Promise<PlannerItemRecord[]> {
    return Array.from(this.plannerItems.values())
      .filter((p) => p.userId === userId)
      .sort((a, b) => {
        const dueA = a.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const dueB = b.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
        if (dueA !== dueB) return dueA - dueB;
        return b.createdAt.getTime() - a.createdAt.getTime();
      });
  }

  async getPlannerItem(itemId: string): Promise<PlannerItemRecord | null> {
    return this.plannerItems.get(itemId) ?? null;
  }

  async savePlannerItem(item: PlannerItemRecord): Promise<PlannerItemRecord> {
    const id = item.id || crypto.randomUUID();
    const saved = { ...item, id, priority: item.priority || "medium", updatedAt: new Date() };
    this.plannerItems.set(id, saved);
    return saved;
  }

  async deletePlannerItem(itemId: string, userId: string): Promise<void> {
    const existing = this.plannerItems.get(itemId);
    if (existing && existing.userId === userId) {
      this.plannerItems.delete(itemId);
    }
  }

  async listMemoryFacts(userId: string): Promise<MemoryFactRecord[]> {
    return Array.from(this.memoryFacts.values())
      .filter((f) => f.userId === userId)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  }

  async getMemoryFact(factId: string): Promise<MemoryFactRecord | null> {
    return this.memoryFacts.get(factId) ?? null;
  }

  async saveMemoryFact(fact: MemoryFactRecord): Promise<MemoryFactRecord> {
    const id = fact.id || crypto.randomUUID();
    const saved = { ...fact, id, updatedAt: new Date() };
    this.memoryFacts.set(id, saved);
    return saved;
  }

  async deleteMemoryFact(factId: string, userId: string): Promise<void> {
    const existing = this.memoryFacts.get(factId);
    if (existing && existing.userId === userId) {
      this.memoryFacts.delete(factId);
    }
  }

  async clearMemoryFacts(userId: string): Promise<number> {
    let removed = 0;
    for (const [id, fact] of this.memoryFacts.entries()) {
      if (fact.userId === userId) {
        this.memoryFacts.delete(id);
        removed++;
      }
    }
    return removed;
  }
}
