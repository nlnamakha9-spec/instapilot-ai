import assert from "node:assert/strict";
import crypto from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import { AppConfig } from "../src/config/env";
import { UserRecord } from "../src/models/types";
import { GeminiBackendService, GeminiModelGateway } from "../src/modules/ai/geminiBackendService";
import { AutomationService } from "../src/modules/automation/automationService";
import { EntitlementDeniedError, EntitlementService } from "../src/modules/entitlements/entitlementService";
import { InstagramService } from "../src/modules/instagram/instagramService";
import {
  MetaApiError,
  MetaConversationMessage,
  MetaGraphClient,
  MetaPostComment,
  MetaProfile,
  MetaTokenBundle,
} from "../src/modules/instagram/metaGraphClient";
import { NotificationService } from "../src/modules/notifications/notificationService";
import { ContentPublishingService } from "../src/modules/publishing/contentPublishingService";
import { SchedulerService } from "../src/modules/scheduler/schedulerService";
import { SubscriptionService } from "../src/modules/subscriptions/subscriptionService";
import { OfficialMyketVerifier } from "../src/modules/billing/myketVerifier";
import { DiscountService } from "../src/modules/discounts/discountService";
import { ReferralService } from "../src/modules/referrals/referralService";
import { InMemoryDataStore } from "../src/store/dataStore";
import { decryptSensitive } from "../src/utils/crypto";

class StubMetaGraphClient implements MetaGraphClient {
  public profileAccountType: MetaProfile["accountType"] = "BUSINESS";
  public failWithExpiredToken = false;
  public sentMessages: Array<{ recipientId: string; text: string }> = [];
  public repliedComments: Array<{ commentId: string; text: string }> = [];
  public moderatedComments: Array<{ commentId: string; action: string }> = [];

  buildAuthorizeUrl(state: string): string {
    return `https://www.instagram.com/oauth/authorize?enable_fb_login=0&client_id=test_meta_app&redirect_uri=https%3A%2F%2Fapi.instapilot.test%2Fcb&response_type=code&scope=instagram_business_basic&state=${state}`;
  }

  async exchangeCodeForLongLivedToken(code: string): Promise<MetaTokenBundle> {
    if (code === "bad_code") {
      throw new MetaApiError("OAUTH_EXCHANGE_FAILED", "Invalid OAuth authorization code", 400);
    }
    return {
      accessToken: "IG_LONG_LIVED_SECRET_TOKEN_XYZ",
      tokenType: "bearer",
      expiresInSeconds: 5184000,
      permissions: [
        "instagram_business_basic",
        "instagram_business_manage_messages",
        "instagram_business_manage_comments",
      ],
    };
  }

  async refreshLongLivedToken(_accessToken: string): Promise<MetaTokenBundle> {
    if (this.failWithExpiredToken) {
      throw new MetaApiError("TOKEN_EXPIRED", "Session has expired", 401);
    }
    return {
      accessToken: "IG_REFRESHED_SECRET_TOKEN_999",
      tokenType: "bearer",
      expiresInSeconds: 5184000,
      permissions: ["instagram_business_basic", "instagram_business_manage_messages"],
    };
  }

  async fetchProfile(_accessToken: string): Promise<MetaProfile> {
    if (this.failWithExpiredToken) {
      throw new MetaApiError("TOKEN_EXPIRED", "Error validating access token (code 190)", 401);
    }
    return {
      igUserId: "1784140000112233",
      username: "tehran_luxury_shop",
      name: "Tehran Luxury Shop",
      accountType: this.profileAccountType,
      profilePictureUrl: "https://cdn.instagram.example/avatar.jpg",
      followersCount: 28400,
      mediaCount: 142,
    };
  }

  async fetchConversations(): Promise<MetaConversationMessage[]> {
    return [
      {
        externalMessageId: "m_101",
        conversationId: "conv_900",
        senderId: "cust_777",
        senderUsername: "sara.buyer",
        senderName: "Sara Mohammadi",
        text: "سلام، قیمت این مدل چقدره و ارسال به تهران چقدر طول میکشه؟",
        sentAt: new Date(),
        isFromPage: false,
      },
      {
        externalMessageId: "m_old_102",
        conversationId: "conv_old",
        senderId: "cust_888",
        senderUsername: "old.user",
        senderName: "Old User",
        text: "Last week message",
        sentAt: new Date(Date.now() - 30 * 3600 * 1000),
        isFromPage: false,
      },
    ];
  }

  async sendDirectMessage(
    _igUserId: string,
    recipientId: string,
    text: string
  ): Promise<{ messageId: string }> {
    this.sentMessages.push({ recipientId, text });
    return { messageId: "mid_sent_001" };
  }

  async fetchComments(): Promise<MetaPostComment[]> {
    return [
      {
        externalCommentId: "c_501",
        mediaId: "media_1",
        mediaCaption: "New Autumn Collection",
        authorUsername: "ali_client",
        text: "چطور سفارش بدم؟",
        commentedAt: new Date(),
        isHidden: false,
        hasOwnerReply: false,
      },
      {
        externalCommentId: "c_spam_502",
        mediaId: "media_1",
        authorUsername: "promo_bot",
        text: "فالو کن و لینک https://t.me/spam رو ببین",
        commentedAt: new Date(),
        isHidden: false,
        hasOwnerReply: false,
      },
    ];
  }

  async replyToComment(commentId: string, text: string): Promise<{ commentId: string }> {
    this.repliedComments.push({ commentId, text });
    return { commentId: "c_reply_999" };
  }

  async moderateComment(commentId: string, action: "hide" | "unhide" | "delete"): Promise<void> {
    this.moderatedComments.push({ commentId, action });
  }

  public publishedContainers: Array<{ mediaType: string; mediaUrl: string; caption: string }> = [];
  public failNextPublish = false;

  async createMediaContainer(params: {
    igUserId: string;
    accessToken: string;
    mediaType: "IMAGE" | "VIDEO" | "REELS";
    mediaUrl: string;
    caption: string;
  }): Promise<{ containerId: string }> {
    if (this.failNextPublish) {
      this.failNextPublish = false;
      throw new MetaApiError("GRAPH_API_ERROR", "Simulated container upload failure", 400);
    }
    this.publishedContainers.push({
      mediaType: params.mediaType,
      mediaUrl: params.mediaUrl,
      caption: params.caption,
    });
    return { containerId: `cont_${this.publishedContainers.length}` };
  }

  async getContainerStatus() {
    return { statusCode: "FINISHED" as const };
  }

  async publishMediaContainer(_igUserId: string, containerId: string) {
    return {
      mediaId: `media_pub_${containerId}`,
      permalink: `https://www.instagram.com/p/${containerId}/`,
    };
  }

  async fetchAccountInsights() {
    return {
      reach: 12450,
      profileViews: 840,
      accountsEngaged: 920,
      totalInteractions: 1450,
      availableMetrics: ["reach", "profile_views", "accounts_engaged", "total_interactions"],
      topMedia: [
        {
          mediaId: "m_top_1",
          mediaType: "REELS",
          mediaProductType: "REELS",
          caption: "Autumn Silk Collection Reels",
          permalink: "https://instagram.com/reel/abc123",
          timestamp: new Date().toISOString(),
          likeCount: 540,
          commentsCount: 48,
        },
      ],
    };
  }
}

class StubGeminiGateway implements GeminiModelGateway {
  async generateStructuredJson(prompt: string): Promise<string> {
    if (prompt.includes("InstaPilot Content Studio AI")) {
      return JSON.stringify({
        title: "Autumn Silk Reels Script",
        primaryText: "کالکشن ابریشم پاییزی رسید! برای ثبت سفارش دایرکت بدهید.",
        hashtags: ["#استایل", "#پاییز", "#فروشگاه_آنلاین", "#reels"],
        hookOrScript: "0-3s: نمای نزدیک از بافت ابریشم با نور طبیعی...",
        calendarItems: [{ day: "Saturday", format: "Reels", idea: "Unbox & Fabric Zoom" }],
        strategyNotes: "پست را ساعت ۲۰ منتشر کنید و کلمه کلیدی قیمت را در اتوماسیون فعال کنید.",
      });
    }
    return JSON.stringify({
      topic: "sales_inquiry",
      purchaseIntent: "high",
      importance: "urgent",
      isSpam: false,
      spamReason: null,
      leadSegment: "interested_buyer",
      suggestedReply: "سلام سارا جان! قیمت ۲۹۹ هزار تومان هست و ارسال تهران امروز انجام میشه.",
      faqMatched: "pricing_shipping",
    });
  }
}

const config: AppConfig = {
  nodeEnv: "test",
  port: 4000,
  appMode: "production",
  databaseUrl: "",
  encryptionKeyHex: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  primaryAdminEmail: "mrsintpgoen@gmail.com",
  myketPackageName: "com.aistudio.instapilot.kpvxqr",
  myketClientId: "",
  myketClientSecret: "",
  myketRefreshToken: "",
  myketRsaPublicKey: "",
  myketSandboxMode: false,
  rateLimitWindowMs: 60000,
  rateLimitMaxRequests: 100,
  firebaseProjectId: "demo-no-project",
  metaAppId: "meta_app_123",
  metaAppSecret: "meta_secret_abc",
  metaRedirectUri: "https://api.instapilot.test/api/v1/instagram/oauth/callback",
  metaWebhookVerifyToken: "verify_tok_999",
  metaGraphVersion: "v21.0",
  oauthAppDeepLink: "instapilot://oauth/instagram",
  geminiApiKey: "server_gemini_key",
  geminiModel: "gemini-2.5-flash",
};

describe("InstaPilot AI Meta Instagram, Gemini AI, Inbox & Automation Suite", () => {
  let store: InMemoryDataStore;
  let metaClient: StubMetaGraphClient;
  let entitlementService: EntitlementService;
  let notificationService: NotificationService;
  let instagramService: InstagramService;
  let geminiService: GeminiBackendService;
  let automationService: AutomationService;
  let alice: UserRecord;

  beforeEach(async () => {
    store = new InMemoryDataStore();
    metaClient = new StubMetaGraphClient();
    entitlementService = new EntitlementService(store);
    notificationService = new NotificationService(store);
    instagramService = new InstagramService(
      store,
      config,
      metaClient,
      entitlementService,
      notificationService
    );
    geminiService = new GeminiBackendService(new StubGeminiGateway(), entitlementService);
    automationService = new AutomationService(store, entitlementService, notificationService);

    alice = await store.saveUser({
      id: "u_alice",
      firebaseUid: "fb_alice",
      email: "alice@example.com",
      displayName: "Alice",
      role: "user",
      status: "active",
      referralCode: "ALICE-1",
      preferredLocale: "fa",
      trialUsed: false,
      referralBonusDays: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  it("1-7: Official Meta OAuth start -> CSRF state check -> encrypted token storage -> profile fetch -> disconnect wipe", async () => {
    const { authUrl, state } = await instagramService.startOAuth(alice.id);
    assert.ok(authUrl.startsWith("https://www.instagram.com/oauth/authorize"));
    assert.ok(authUrl.includes(state));

    // Reject invalid/tampered CSRF state
    await assert.rejects(
      () => instagramService.handleOAuthCallback({ code: "ok_code", state: "forged_state" }),
      MetaApiError
    );

    const { account, appRedirectUri } = await instagramService.handleOAuthCallback({
      code: "valid_code",
      state,
    });
    assert.equal(appRedirectUri, "instapilot://oauth/instagram");
    assert.equal(account.username, "@tehran_luxury_shop");
    assert.equal(account.accountType, "BUSINESS");
    assert.equal(account.tokenStatus, "valid");

    // Verify stored token is AES-256-GCM encrypted in store and never exposed on DTO
    assert.equal((account as any).accessTokenEncrypted, undefined);
    const stored = (await store.getInstagramAccount(account.id))!;
    assert.notEqual(stored.accessTokenEncrypted, "IG_LONG_LIVED_SECRET_TOKEN_XYZ");
    assert.equal(
      decryptSensitive(stored.accessTokenEncrypted, config.encryptionKeyHex),
      "IG_LONG_LIVED_SECRET_TOKEN_XYZ"
    );

    // One-time CSRF state cannot be replayed
    await assert.rejects(
      () => instagramService.handleOAuthCallback({ code: "valid_code", state }),
      MetaApiError
    );

    // Disconnect wipes encrypted token and frees slot
    await instagramService.disconnectAccount(alice.id, account.id);
    const remaining = await instagramService.listAccounts(alice.id);
    assert.equal(remaining.length, 0);
  });

  it("Rejects Personal Instagram accounts with Business/Creator conversion guidance", async () => {
    metaClient.profileAccountType = "PERSONAL";
    const { state } = await instagramService.startOAuth(alice.id);

    await assert.rejects(
      () => instagramService.handleOAuthCallback({ code: "ok_code", state }),
      (err: any) =>
        err instanceof MetaApiError &&
        err.code === "PERSONAL_ACCOUNT_UNSUPPORTED" &&
        Boolean(err.guidanceFa?.includes("Business"))
    );
  });

  it("8-11: Syncs DMs & Comments, analyzes via backend Gemini AI, enforces 24h DM window & confirmation", async () => {
    const { state } = await instagramService.startOAuth(alice.id);
    const { account } = await instagramService.handleOAuthCallback({ code: "ok_code", state });

    const messages = await instagramService.syncDirectMessages(alice.id, account.id);
    assert.equal(messages.length, 2);

    const activeDm = messages.find((m) => m.externalMessageId === "m_101")!;
    assert.equal(activeDm.category, "sales_inquiry");
    assert.equal(activeDm.purchaseIntent, "high");

    // Server-side Gemini suggestion & quota accounting
    const aiResult = await geminiService.analyzeAndSuggestReply({
      userId: alice.id,
      messageText: activeDm.text,
      sourceType: "dm",
      tone: "Sales Closer",
      language: "fa",
    });
    assert.equal(aiResult.purchaseIntent, "high");
    assert.equal(aiResult.monthlyAiUsed, 1);

    // Unconfirmed reply must be blocked
    await assert.rejects(
      () =>
        instagramService.sendDirectMessageReply({
          userId: alice.id,
          messageId: activeDm.id,
          replyText: aiResult.suggestedReply,
          confirmedByUser: false,
        }),
      MetaApiError
    );

    // Confirmed reply within 24h window sends via Meta API
    const sent = await instagramService.sendDirectMessageReply({
      userId: alice.id,
      messageId: activeDm.id,
      replyText: aiResult.suggestedReply,
      confirmedByUser: true,
    });
    assert.equal(sent.deliveryStatus, "sent");
    assert.equal(metaClient.sentMessages.length, 1);

    // Expired 24h window DM must be rejected under Meta policy
    const expiredDm = messages.find((m) => m.externalMessageId === "m_old_102")!;
    await assert.rejects(
      () =>
        instagramService.sendDirectMessageReply({
          userId: alice.id,
          messageId: expiredDm.id,
          replyText: "Late reply",
          confirmedByUser: true,
        }),
      (err: any) => err instanceof MetaApiError && err.code === "POLICY_24H_WINDOW"
    );

    // Comments sync + spam detection + official reply & hide moderation
    const comments = await instagramService.syncComments(alice.id, account.id);
    const spamComment = comments.find((c) => c.externalCommentId === "c_spam_502")!;
    const validComment = comments.find((c) => c.externalCommentId === "c_501")!;
    assert.equal(spamComment.isSpam, true);
    assert.equal(validComment.isSpam, false);

    await instagramService.replyToComment({
      userId: alice.id,
      commentId: validComment.id,
      replyText: "برای سفارش دایرکت بدید",
      confirmedByUser: true,
    });
    await instagramService.moderateComment({
      userId: alice.id,
      commentId: spamComment.id,
      action: "hide",
    });
    assert.equal(metaClient.repliedComments.length, 1);
    assert.equal(metaClient.moderatedComments[0].action, "hide");
  });

  it("12-13: Enforces token expiration error handling, Webhook HMAC-SHA256 verification & Emergency Kill Switch", async () => {
    const { state } = await instagramService.startOAuth(alice.id);
    const { account } = await instagramService.handleOAuthCallback({ code: "ok_code", state });

    // Token refresh succeeds when valid, marks token_expired when Meta returns 190
    const refreshed = await instagramService.refreshAccountToken(alice.id, account.id);
    assert.equal(refreshed.tokenStatus, "valid");

    metaClient.failWithExpiredToken = true;
    await assert.rejects(
      () => instagramService.refreshAccountToken(alice.id, account.id),
      MetaApiError
    );
    const updatedList = await instagramService.listAccounts(alice.id);
    assert.equal(updatedList[0].tokenStatus, "expired");

    // Webhook HMAC-SHA256 signature verification
    const payload = {
      object: "instagram",
      entry: [
        {
          id: "1784140000112233",
          messaging: [
            {
              sender: { id: "webhook_sender_1" },
              timestamp: Date.now(),
              message: { mid: "wh_mid_1", text: "قیمت محصول چنده؟" },
            },
          ],
        },
      ],
    };
    const rawBuf = Buffer.from(JSON.stringify(payload), "utf8");
    const validSig =
      "sha256=" + crypto.createHmac("sha256", config.metaAppSecret).update(rawBuf).digest("hex");

    await assert.rejects(
      () => instagramService.processWebhookPayload(rawBuf, "sha256=invalid", payload),
      MetaApiError
    );
    const processed = await instagramService.processWebhookPayload(rawBuf, validSig, payload);
    assert.equal(processed, 1);

    // Emergency Stop pauses all rules & logs event; Free tier blocks scheduled_post
    await assert.rejects(
      () =>
        automationService.createRule({
          userId: alice.id,
          igAccountId: account.id,
          accountHandle: account.username,
          name: "Scheduled Promo",
          triggerType: "scheduled_post",
          triggerKeywords: "promo",
          isFaq: false,
          readyTemplate: "Sale!",
          aiEnabled: false,
          aiTone: "Friendly",
        }),
      EntitlementDeniedError
    );

    const rule = await automationService.createRule({
      userId: alice.id,
      igAccountId: account.id,
      accountHandle: account.username,
      name: "FAQ Price",
      triggerType: "faq_auto_reply",
      triggerKeywords: "قیمت,price",
      isFaq: true,
      readyTemplate: "قیمت‌ها در هایلایت موجود است.",
      aiEnabled: false,
      aiTone: "Friendly",
    });
    assert.equal(rule.isActive, true);

    const stopRes = await automationService.emergencyStopAll(alice.id);
    assert.equal(stopRes.pausedCount, 1);
    const stoppedRule = (await store.getAutomationRule(rule.id))!;
    assert.equal(stoppedRule.isActive, false);
  });

  it("14-18: Publishes Reels, runs Scheduler due posts, executes Content AI Studio, Insights, DM handoff, Rule edit/delete & idempotency", async () => {
    // Upgrade Alice to pro_monthly for scheduling entitlement
    const discountService = new DiscountService(store);
    const referralService = new ReferralService(store);
    const subService = new SubscriptionService(
      store,
      config,
      new OfficialMyketVerifier(config),
      discountService,
      referralService,
      notificationService
    );
    await subService.startThreeDayTrial(alice.id, "pro_monthly");

    const { state } = await instagramService.startOAuth(alice.id);
    const { account } = await instagramService.handleOAuthCallback({ code: "ok_code", state });

    const publishingService = new ContentPublishingService(
      store,
      metaClient,
      instagramService,
      entitlementService,
      notificationService
    );
    const scheduler = new SchedulerService(publishingService, subService);

    // AI Studio generation consumes backend AI quota and returns structured result
    const studioOut = await geminiService.generateStudioContent({
      userId: alice.id,
      task: "reels_script",
      topicPrompt: "معرفی شال ابریشم پاییزی",
      businessType: "Fashion Boutique",
      brandPersona: "Luxury Persian Brand",
      tone: "Sales Closer",
      language: "fa",
    });
    assert.equal(studioOut.task, "reels_script");
    assert.ok(studioOut.hashtags.length > 0);
    assert.ok(studioOut.hookOrScript.length > 0);

    // Immediate Reels publishing
    const published = await publishingService.createPost({
      userId: alice.id,
      accountId: account.id,
      mediaType: "REELS",
      caption: studioOut.primaryText,
      mediaUrl: "https://cdn.example.com/reels-silk.mp4",
      mode: "publish_now",
    });
    assert.equal(published.status, "published");
    assert.ok(published.permalink?.includes("cont_1"));

    // Scheduled post due execution via SchedulerService
    const dueTime = new Date(Date.now() + 5000);
    const scheduled = await publishingService.createPost({
      userId: alice.id,
      accountId: account.id,
      mediaType: "IMAGE",
      caption: "Scheduled evening post",
      mediaUrl: "https://cdn.example.com/autumn.jpg",
      mode: "schedule",
      scheduledAt: dueTime,
    });
    assert.equal(scheduled.status, "scheduled");

    const tickResult = await scheduler.runPublishTick(new Date(dueTime.getTime() + 1000));
    assert.equal(tickResult.publishedCount, 1);
    const reloaded = (await store.getScheduledPost(scheduled.id))!;
    assert.equal(reloaded.status, "published");

    // Failed publish + safe retry
    metaClient.failNextPublish = true;
    await assert.rejects(
      () =>
        publishingService.createPost({
          userId: alice.id,
          accountId: account.id,
          mediaType: "IMAGE",
          caption: "Retry test",
          mediaUrl: "https://cdn.example.com/retry.jpg",
          mode: "publish_now",
        }),
      MetaApiError
    );
    const posts = await store.listScheduledPosts(alice.id);
    const failedPost = posts.find((p) => p.status === "failed")!;
    const retried = await publishingService.retryPost(alice.id, failedPost.id);
    assert.equal(retried.status, "published");

    // Real Meta Insights fetch
    const insights = await instagramService.getAccountInsights(alice.id, account.id, "days_7");
    assert.equal(insights.reach, 12450);
    assert.equal(insights.topMedia.length, 1);

    // DM Human Operator Handoff
    const msgs = await instagramService.syncDirectMessages(alice.id, account.id);
    const handedOff = await instagramService.handoffDmToHuman({
      userId: alice.id,
      messageId: msgs[0].id,
      handoff: true,
      note: "VIP customer requesting custom sizing",
    });
    assert.equal(handedOff.handoffToHuman, true);

    // Automation edit, idempotency deduplication & delete
    const rule = await automationService.createRule({
      userId: alice.id,
      igAccountId: account.id,
      accountHandle: account.username,
      name: "Price Trigger",
      triggerType: "dm_keyword",
      triggerKeywords: "قیمت",
      isFaq: true,
      readyTemplate: "قیمت ۵۹۰ تومان",
      aiEnabled: false,
      aiTone: "Friendly",
    });
    const firstExec = await automationService.executeEligibleFaqMatch({
      userId: alice.id,
      igAccountId: account.id,
      targetHandle: "@buyer1",
      incomingText: "قیمت چنده؟",
      eventId: "ev_unique_777",
    });
    assert.ok(firstExec.matchedRule);
    const duplicateExec = await automationService.executeEligibleFaqMatch({
      userId: alice.id,
      igAccountId: account.id,
      targetHandle: "@buyer1",
      incomingText: "قیمت چنده؟",
      eventId: "ev_unique_777",
    });
    assert.equal(duplicateExec.deduplicated, true);

    const edited = await automationService.updateRule(alice.id, rule.id, {
      name: "Updated Price Trigger",
      readyTemplate: "قیمت جدید ۶۲۰ تومان",
    });
    assert.equal(edited.name, "Updated Price Trigger");

    await automationService.deleteRule(alice.id, rule.id);
    assert.equal(await store.getAutomationRule(rule.id), null);
  });
});
