export type PlanCode =
  | "free"
  | "pro_monthly"
  | "pro_quarterly"
  | "pro_six_months"
  | "pro_yearly"
  | "business_monthly"
  | "business_yearly";

export type UserRole = "user" | "admin";
export type UserStatus = "active" | "suspended" | "deleted";
export type SubscriptionStatus = "trial" | "active" | "expired" | "cancelled" | "revoked";
export type BillingSource = "free" | "trial" | "myket" | "cafebazaar" | "admin" | "referral";
export type PaymentStatus = "pending" | "verified" | "failed" | "refunded";
export type DiscountType = "percentage" | "fixed";

export const SUPPORTED_LOCALES = [
  "fa",
  "en",
  "zh-CN",
  "hi",
  "es",
  "ar",
  "fr",
  "bn",
  "pt",
  "ru",
  "de",
] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export interface NotificationPreferences {
  publishReminder: boolean;
  publishSuccess: boolean;
  publishError: boolean;
  subscriptionExpiry: boolean;
  accountStatus: boolean;
  securityAlert: boolean;
  systemNotice: boolean;
}

export function defaultNotificationPreferences(): NotificationPreferences {
  return {
    publishReminder: true,
    publishSuccess: true,
    publishError: true,
    subscriptionExpiry: true,
    accountStatus: true,
    securityAlert: true,
    systemNotice: true,
  };
}

export interface UserRecord {
  id: string;
  firebaseUid: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: UserStatus;
  referralCode: string;
  referredByUserId?: string;
  preferredLocale: SupportedLocale;
  fcmToken?: string;
  trialUsed: boolean;
  referralBonusDays: number;
  bonusAiCredits?: number;
  notificationPrefs?: NotificationPreferences;
  childDirectedAds?: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt?: Date;
}

export interface SubscriptionPlanRecord {
  code: PlanCode;
  nameEn: string;
  nameFa: string;
  priceToman: number;
  durationDays: number;
  myketSku: string;
  bazaarSku?: string;
  maxIgAccounts: number;
  monthlyAiLimit: number;
  dailyAutomationLimit: number;
  maxTeamMembers: number;
  analyticsTier: "basic" | "advanced";
  advancedAutomation: boolean;
  contentScheduling: boolean;
  supportPriority: "standard" | "priority";
  trialDays: number;
  isActive: boolean;
  updatedAt: Date;
}

export interface SubscriptionRecord {
  id: string;
  userId: string;
  planCode: PlanCode;
  status: SubscriptionStatus;
  billingSource: BillingSource;
  startAt: Date;
  expiresAt: Date;
  autoRenew: boolean;
  cancelledAt?: Date;
  cancellationReason?: string;
  paymentId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PaymentRecord {
  id: string;
  userId: string;
  subscriptionId?: string;
  planCode: PlanCode;
  provider: "myket" | "cafebazaar" | "manual" | "promo";
  sku: string;
  orderId: string;
  purchaseTokenHash: string;
  originalAmountToman: number;
  discountAmountToman: number;
  finalAmountToman: number;
  discountCodeId?: string;
  status: PaymentStatus;
  environment: "production" | "demo_sandbox";
  receiptPayloadEncrypted?: string;
  errorReason?: string;
  verifiedAt?: Date;
  refundedAt?: Date;
  createdAt: Date;
}

export interface DiscountCodeRecord {
  id: string;
  code: string;
  discountType: DiscountType;
  discountValue: number;
  maxUses: number;
  currentUses: number;
  oneTimePerUser: boolean;
  campaignName: string;
  expiresAt: Date;
  isActive: boolean;
  createdAt: Date;
}

export interface ReferralRecord {
  id: string;
  referrerUserId: string;
  referredUserId: string;
  referralCode: string;
  status: "pending" | "qualified" | "rewarded" | "rejected";
  rewardDays: number;
  rewardedAt?: Date;
  createdAt: Date;
}

export interface NotificationRecord {
  id: string;
  userId: string;
  type: string;
  titleEn: string;
  titleFa: string;
  bodyEn: string;
  bodyFa: string;
  fcmMessageId?: string;
  isRead: boolean;
  createdAt: Date;
}

export interface AuditLogRecord {
  id: string;
  actorUserId?: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  ipAddress?: string;
  createdAt: Date;
}

export interface SupportTicketRecord {
  id: string;
  userId: string;
  subject: string;
  message: string;
  priority: "standard" | "priority";
  status: "open" | "in_progress" | "resolved";
  adminReply?: string;
  createdAt: Date;
  updatedAt: Date;
}

// --- Official Meta Instagram API, DM Inbox, Comments & Automation Models ---

export type IgAccountType = "BUSINESS" | "MEDIA_CREATOR" | "CREATOR" | "PERSONAL";
export type IgConnectionStatus = "connected" | "token_expired" | "paused" | "disconnected";
export type IgTokenStatus = "valid" | "expiring_soon" | "expired" | "revoked";

export interface InstagramAccountRecord {
  id: string;
  userId: string;
  igUserId: string;
  username: string;
  displayName: string;
  accountType: IgAccountType;
  profilePictureUrl?: string;
  followersCount: number;
  mediaCount: number;
  connectionMode: "production" | "demo";
  status: IgConnectionStatus;
  accessTokenEncrypted: string;
  tokenExpiresAt?: Date;
  permissionsGranted: string[];
  lastSyncedAt?: Date;
  lastError?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicInstagramAccountDto {
  id: string;
  igUserId: string;
  username: string;
  displayName: string;
  accountType: IgAccountType;
  profilePictureUrl?: string;
  followersCount: number;
  mediaCount: number;
  connectionMode: "production" | "demo";
  status: IgConnectionStatus;
  tokenStatus: IgTokenStatus;
  tokenExpiresAt?: string;
  permissionsGranted: string[];
  lastSyncedAt?: string;
  lastError?: string;
}

export interface OAuthStateRecord {
  state: string;
  userId: string;
  appRedirectUri: string;
  expiresAt: Date;
  used: boolean;
  createdAt: Date;
}

export type MessageCategory = "sales_inquiry" | "support" | "order_status" | "faq" | "urgent" | "general" | "spam";
export type PurchaseIntentLevel = "high" | "medium" | "low" | "none";
export type ImportanceLevel = "urgent" | "high" | "normal" | "low";

export interface DirectMessageRecord {
  id: string;
  userId: string;
  accountId: string;
  conversationId: string;
  externalMessageId: string;
  senderId: string;
  senderUsername: string;
  senderName: string;
  text: string;
  isFromPage: boolean;
  sentAt: Date;
  windowExpiresAt: Date;
  category: MessageCategory;
  purchaseIntent: PurchaseIntentLevel;
  importance: ImportanceLevel;
  suggestedReply?: string;
  deliveryStatus: "received" | "pending_approval" | "sent" | "failed" | "window_expired";
  deliveryError?: string;
  handoffToHuman?: boolean;
  handoffNote?: string;
  createdAt: Date;
}

export interface InstagramCommentRecord {
  id: string;
  userId: string;
  accountId: string;
  mediaId: string;
  mediaCaption?: string;
  mediaPermalink?: string;
  externalCommentId: string;
  authorUsername: string;
  text: string;
  commentedAt: Date;
  isSpam: boolean;
  spamReason?: string;
  isHidden: boolean;
  topic: MessageCategory;
  purchaseIntent: PurchaseIntentLevel;
  suggestedReply?: string;
  replyText?: string;
  replyStatus: "unreplied" | "suggested" | "replied" | "hidden" | "deleted" | "failed";
  errorReason?: string;
}

export interface AutomationRuleRecord {
  id: string;
  userId: string;
  igAccountId: string;
  accountHandle: string;
  name: string;
  triggerType: "dm_keyword" | "comment_keyword" | "story_reply" | "scheduled_post" | "faq_auto_reply";
  triggerKeywords: string;
  isFaq: boolean;
  readyTemplate: string;
  aiEnabled: boolean;
  aiTone: string;
  isActive: boolean;
  scheduledFor?: Date;
  executionsToday: number;
  lastExecutedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface AutomationActivityRecord {
  id: string;
  userId: string;
  igAccountId: string;
  ruleId?: string;
  actionType: "dm_auto_reply" | "comment_auto_reply" | "scheduled_task" | "emergency_stop" | "webhook_event" | "lead_tagged";
  targetHandle: string;
  summary: string;
  status: "executed" | "blocked_quota" | "blocked_policy" | "paused" | "failed";
  createdAt: Date;
}

export interface CustomerLeadRecord {
  id: string;
  userId: string;
  accountId: string;
  igHandle: string;
  displayName: string;
  segment: "interested_buyer" | "support" | "vip" | "returning" | "spam";
  lastIntent: PurchaseIntentLevel;
  lastTopic: MessageCategory;
  lastMessageSnippet: string;
  updatedAt: Date;
}

export interface WebhookEventRecord {
  id: string;
  objectType: string;
  entryId: string;
  eventType: string;
  signatureValid: boolean;
  summary: string;
  receivedAt: Date;
}

export type PublishMediaType = "IMAGE" | "VIDEO" | "REELS";
export type ScheduledPostStatus = "draft" | "scheduled" | "publishing" | "published" | "failed" | "cancelled";

export interface ScheduledPostRecord {
  id: string;
  userId: string;
  accountId: string;
  accountHandle: string;
  mediaType: PublishMediaType;
  caption: string;
  mediaUrl: string;
  coverUrl?: string;
  shareToFeed: boolean;
  scheduledAt?: Date;
  timezone?: string;
  status: ScheduledPostStatus;
  externalContainerId?: string;
  externalMediaId?: string;
  permalink?: string;
  retryCount: number;
  errorReason?: string;
  publishedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface MediaInsightItemDto {
  mediaId: string;
  mediaType: string;
  mediaProductType?: string;
  caption?: string;
  permalink?: string;
  thumbnailUrl?: string;
  timestamp: string;
  likeCount: number;
  commentsCount: number;
  reach?: number;
  impressions?: number;
  saved?: number;
  plays?: number;
}

export interface InstagramInsightsDto {
  accountId: string;
  igUserId: string;
  username: string;
  period: "days_7" | "days_30";
  followersCount: number;
  mediaCount: number;
  reach?: number;
  profileViews?: number;
  accountsEngaged?: number;
  totalInteractions?: number;
  availableMetrics: string[];
  unavailableReason?: string;
  topMedia: MediaInsightItemDto[];
  fetchedAt: string;
}

export interface AutomationExecutionRecord {
  id: string;
  userId: string;
  ruleId: string;
  idempotencyKey: string;
  executedAt: Date;
}

export interface AdRewardGrantRecord {
  id: string;
  userId: string;
  challengeNonce: string;
  adUnitId: string;
  rewardType: "ai_credits";
  creditsGranted: number;
  status: "pending" | "claimed" | "expired" | "rejected";
  ssvTransactionId?: string;
  ssvVerified: boolean;
  expiresAt: Date;
  claimedAt?: Date;
  createdAt: Date;
}

export interface SystemErrorLogRecord {
  id: string;
  source: string;
  severity: "warning" | "error" | "critical";
  message: string;
  userId?: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

// --- All-in-One Smart Assistant, Planner, Memory & Runtime AI Config ---

export type AssistantToolId =
  | "auto"
  | "general_assistant"
  | "scriptwriter"
  | "content_creator"
  | "planner"
  | "task_manager"
  | "smart_tutor"
  | "business_assistant"
  | "translator"
  | "file_analyzer"
  | "image_analyzer"
  | "coding_assistant"
  | "social_media";

export interface AssistantConversationRecord {
  id: string;
  userId: string;
  title: string;
  lastTool: AssistantToolId;
  chatLocale: SupportedLocale;
  createdAt: Date;
  updatedAt: Date;
}

export interface AssistantMessageRecord {
  id: string;
  conversationId: string;
  userId: string;
  role: "user" | "assistant";
  text: string;
  toolUsed: AssistantToolId;
  detectedIntent: string;
  structuredPayloadJson?: Record<string, unknown>;
  createdAt: Date;
}

export type PlannerItemKind = "daily" | "weekly" | "monthly" | "goal" | "task" | "project";
export type PlannerPriority = "high" | "medium" | "low";

export interface PlannerItemRecord {
  id: string;
  userId: string;
  kind: PlannerItemKind;
  priority: PlannerPriority;
  title: string;
  description: string;
  category: string;
  dueAt?: Date;
  reminderAt?: Date;
  isCompleted: boolean;
  progressPercent: number;
  createdAt: Date;
  updatedAt: Date;
}

export type MemoryCategory = "preference" | "goal" | "style" | "context";

export interface MemoryFactRecord {
  id: string;
  userId: string;
  key: string;
  value: string;
  category: MemoryCategory;
  isActive: boolean;
  source: "user" | "ai_suggested";
  createdAt: Date;
  updatedAt: Date;
}

export interface AiRuntimeConfig {
  activeModel: string;
  fallbackModel: string;
  allowStreaming: boolean;
  maxMemoryFactsPerUser: number;
  updatedAt: string;
}

