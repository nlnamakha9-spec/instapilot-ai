import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { AppConfig } from "../src/config/env";
import { SUPPORTED_LOCALES, UserRecord, defaultNotificationPreferences } from "../src/models/types";
import { AdRewardError, AdRewardService } from "../src/modules/ads/adRewardService";
import { GeminiBackendService, GeminiModelGateway } from "../src/modules/ai/geminiBackendService";
import { MyketApiClient, MyketReceiptInput } from "../src/modules/billing/myketVerifier";
import { DiscountService } from "../src/modules/discounts/discountService";
import { EntitlementService } from "../src/modules/entitlements/entitlementService";
import { InstagramService } from "../src/modules/instagram/instagramService";
import { MetaGraphClient } from "../src/modules/instagram/metaGraphClient";
import { NotificationService } from "../src/modules/notifications/notificationService";
import { ContentPublishingService } from "../src/modules/publishing/contentPublishingService";
import { ReferralService } from "../src/modules/referrals/referralService";
import { SubscriptionService } from "../src/modules/subscriptions/subscriptionService";
import { InMemoryDataStore } from "../src/store/dataStore";

class StubMyket implements MyketApiClient {
  async verifyWithMyketServer(input: MyketReceiptInput) {
    return { valid: true, purchaseState: 0, consumptionState: 0, developerPayload: input.orderId };
  }
}

class StubMeta implements MetaGraphClient {
  buildAuthorizeUrl(state: string): string {
    return `https://www.instagram.com/oauth/authorize?state=${state}`;
  }
  async exchangeCodeForLongLivedToken() {
    return {
      accessToken: "tok_real_123",
      tokenType: "bearer",
      expiresInSeconds: 5184000,
      permissions: ["instagram_business_basic"],
    };
  }
  async refreshLongLivedToken() {
    return {
      accessToken: "tok_real_123",
      tokenType: "bearer",
      expiresInSeconds: 5184000,
      permissions: ["instagram_business_basic"],
    };
  }
  async fetchProfile() {
    return {
      igUserId: "178414999999999",
      username: "brand_ir",
      name: "Brand IR",
      accountType: "BUSINESS" as const,
      followersCount: 12000,
      mediaCount: 55,
    };
  }
  async fetchConversations() {
    return [];
  }
  async sendDirectMessage() {
    return { messageId: "mid_1" };
  }
  async fetchComments() {
    return [];
  }
  async replyToComment() {
    return { commentId: "c_1" };
  }
  async moderateComment() {}
  async createMediaContainer() {
    return { containerId: "cont_1" };
  }
  async getContainerStatus() {
    return { statusCode: "FINISHED" as const };
  }
  async publishMediaContainer() {
    return { mediaId: "med_1", permalink: "https://instagram.com/p/med_1" };
  }
  async fetchAccountInsights() {
    return {
      reach: 5000,
      profileViews: 200,
      accountsEngaged: 300,
      totalInteractions: 450,
      availableMetrics: ["reach"],
      topMedia: [],
    };
  }
}

class StubGemini implements GeminiModelGateway {
  public lastPrompt = "";
  async generateStructuredJson(prompt: string): Promise<string> {
    this.lastPrompt = prompt;
    return JSON.stringify({
      title: "Localized Output",
      primaryText: "Generated content",
      hashtags: ["#growth", "#ai"],
      hookOrScript: "Hook script",
      calendarItems: [{ day: "Monday", format: "Reels", idea: "Product showcase" }],
      strategyNotes: "Best time 20:00",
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
  metaAppId: "app_1",
  metaAppSecret: "sec_1",
  metaRedirectUri: "https://api.example/cb",
  metaWebhookVerifyToken: "v_1",
  metaGraphVersion: "v21.0",
  oauthAppDeepLink: "instapilot://oauth/instagram",
  geminiApiKey: "key",
  geminiModel: "gemini-2.5-flash",
  admobRewardCreditsPerView: 15,
  admobRewardDailyLimit: 2,
  admobRewardCooldownSeconds: 30,
  admobSsvRequireSignature: false,
};

describe("InstaPilot Commercial Upgrades: 11 Locales, AdMob Rewards, Billing Restore, Calendar Delete/Timezone, Prefs", () => {
  let store: InMemoryDataStore;
  let entitlementService: EntitlementService;
  let notificationService: NotificationService;
  let adRewardService: AdRewardService;
  let subscriptionService: SubscriptionService;
  let publishingService: ContentPublishingService;
  let instagramService: InstagramService;
  let geminiGateway: StubGemini;
  let geminiService: GeminiBackendService;
  let user: UserRecord;
  let otherUser: UserRecord;

  beforeEach(async () => {
    store = new InMemoryDataStore();
    entitlementService = new EntitlementService(store);
    notificationService = new NotificationService(store);
    adRewardService = new AdRewardService(store, config, entitlementService);
    subscriptionService = new SubscriptionService(
      store,
      config,
      new StubMyket(),
      new DiscountService(store),
      new ReferralService(store),
      notificationService
    );
    const meta = new StubMeta();
    instagramService = new InstagramService(
      store,
      config,
      meta,
      entitlementService,
      notificationService
    );
    publishingService = new ContentPublishingService(
      store,
      meta,
      instagramService,
      entitlementService,
      notificationService
    );
    geminiGateway = new StubGemini();
    geminiService = new GeminiBackendService(geminiGateway, entitlementService);

    user = await store.saveUser({
      id: "u_main",
      firebaseUid: "fb_main",
      email: "user@example.com",
      displayName: "Main User",
      role: "user",
      status: "active",
      referralCode: "MAIN-1",
      preferredLocale: "fa",
      trialUsed: false,
      referralBonusDays: 0,
      bonusAiCredits: 0,
      notificationPrefs: defaultNotificationPreferences(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    otherUser = await store.saveUser({
      id: "u_other",
      firebaseUid: "fb_other",
      email: "other@example.com",
      displayName: "Other User",
      role: "user",
      status: "active",
      referralCode: "OTHR-2",
      preferredLocale: "fa",
      trialUsed: false,
      referralBonusDays: 0,
      bonusAiCredits: 0,
      notificationPrefs: defaultNotificationPreferences(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  it("1. Supports all 11 locales with Persian (fa) default and expanded Gemini studio/insights tasks", async () => {
    assert.equal(SUPPORTED_LOCALES.length, 11);
    assert.equal(user.preferredLocale, "fa");

    for (const locale of SUPPORTED_LOCALES) {
      const res = await geminiService.generateStudioContent({
        userId: user.id,
        task: "performance_analysis",
        topicPrompt: "Analyze Reels engagement",
        businessType: "Online Store",
        brandPersona: "Helpful",
        tone: "Professional",
        language: locale,
      });
      assert.equal(res.task, "performance_analysis");
    }

    const shortOut = await geminiService.generateStudioContent({
      userId: user.id,
      task: "shorten_caption",
      topicPrompt: "Make shorter",
      businessType: "Store",
      brandPersona: "Concise",
      tone: "Friendly",
      language: "zh-CN",
      existingText: "Very long Instagram caption text here...",
    });
    assert.equal(shortOut.task, "shorten_caption");
    assert.ok(geminiGateway.lastPrompt.includes("Simplified Chinese"));
  });

  it("2. AdMob Rewarded Ad server challenge/claim grants +15 AI credits, prevents replay, enforces cooldown & daily cap", async () => {
    const t0 = new Date("2026-06-01T10:00:00Z");
    const initialEnt = await entitlementService.getEffectiveEntitlement(user.id, t0);
    assert.equal(initialEnt.monthlyAiLimit, 50);

    const ch1 = await adRewardService.issueChallenge(user.id, "ca-app-pub-test/rewarded", t0);
    assert.equal(ch1.creditsPerView, 15);

    const ssvRes = await adRewardService.recordSsvCallback({
      customData: ch1.challengeNonce,
      transactionId: "ssv_tx_1001",
    });
    assert.equal(ssvRes.accepted, true);

    const claim1 = await adRewardService.claimChallenge({
      userId: user.id,
      challengeNonce: ch1.challengeNonce,
      now: t0,
    });
    assert.equal(claim1.creditsGranted, 15);
    assert.equal(claim1.totalBonusAiCredits, 15);
    assert.equal(claim1.monthlyAiLimit, 65);

    // Anti-replay: second claim fails
    await assert.rejects(
      () =>
        adRewardService.claimChallenge({
          userId: user.id,
          challengeNonce: ch1.challengeNonce,
          now: t0,
        }),
      (e: any) => e instanceof AdRewardError && e.code === "REWARD_ALREADY_CLAIMED"
    );

    // Cooldown enforced immediately after claim
    await assert.rejects(
      () => adRewardService.issueChallenge(user.id, "ca-app-pub-test/rewarded", new Date(t0.getTime() + 5_000)),
      (e: any) => e instanceof AdRewardError && e.code === "REWARD_COOLDOWN_ACTIVE"
    );

    // After cooldown, 2nd view succeeds, then 3rd fails daily limit (dailyLimit = 2)
    const t2 = new Date(t0.getTime() + 45_000);
    const ch2 = await adRewardService.issueChallenge(user.id, "ca-app-pub-test/rewarded", t2);
    await adRewardService.claimChallenge({ userId: user.id, challengeNonce: ch2.challengeNonce, now: t2 });

    await assert.rejects(
      () => adRewardService.issueChallenge(user.id, "ca-app-pub-test/rewarded", new Date(t2.getTime() + 45_000)),
      (e: any) => e instanceof AdRewardError && e.code === "DAILY_REWARD_LIMIT_REACHED"
    );
  });

  it("3. Supports post timezone persistence and safe draft/scheduled deletion while preserving published history", async () => {
    await subscriptionService.startThreeDayTrial(user.id, "pro_monthly");
    const { state } = await instagramService.startOAuth(user.id);
    const { account } = await instagramService.handleOAuthCallback({ code: "ok", state });

    const draft = await publishingService.createPost({
      userId: user.id,
      accountId: account.id,
      mediaType: "IMAGE",
      caption: "Draft in Tehran TZ",
      mediaUrl: "https://cdn.example.com/a.jpg",
      mode: "draft",
      timezone: "Asia/Tehran",
    });
    assert.equal(draft.timezone, "Asia/Tehran");

    const updated = await publishingService.updatePost(user.id, draft.id, {
      caption: "Edited caption",
      timezone: "Europe/Berlin",
    });
    assert.equal(updated.caption, "Edited caption");
    assert.equal(updated.timezone, "Europe/Berlin");

    await publishingService.deletePost(user.id, draft.id);
    assert.equal(await store.getScheduledPost(draft.id), null);

    const published = await publishingService.createPost({
      userId: user.id,
      accountId: account.id,
      mediaType: "REELS",
      caption: "Published live reel",
      mediaUrl: "https://cdn.example.com/reel.mp4",
      mode: "publish_now",
    });
    await assert.rejects(() => publishingService.deletePost(user.id, published.id));
  });

  it("4. Server-verified Myket restorePurchases syncs owned receipts and blocks cross-account token theft", async () => {
    const receipt: MyketReceiptInput = {
      sku: "instapilot_pro_monthly",
      orderId: "ord_restore_1",
      purchaseToken: "tok_restore_1",
      purchaseTime: Date.now(),
      environment: "production",
    };

    const first = await subscriptionService.restoreMyketPurchases({
      userId: user.id,
      receipts: [receipt],
    });
    assert.equal(first.restoredCount, 1);
    assert.equal(first.activeSubscription?.planCode, "pro_monthly");

    // Re-restoring for the same user is idempotent
    const second = await subscriptionService.restoreMyketPurchases({
      userId: user.id,
      receipts: [receipt],
    });
    assert.equal(second.restoredCount, 1);
    assert.equal(second.activeSubscription?.planCode, "pro_monthly");

    // Another user cannot hijack the same purchase token
    await assert.rejects(() =>
      subscriptionService.restoreMyketPurchases({
        userId: otherUser.id,
        receipts: [receipt],
      })
    );
  });

  it("5. loadConfig exposes nodeEnv and supports safe development default vs production mode", () => {
    const { loadConfig } = require("../src/config/env");
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      delete process.env.NODE_ENV;
      assert.equal(loadConfig().nodeEnv, "development");
      process.env.NODE_ENV = "production";
      assert.equal(loadConfig().nodeEnv, "production");
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });
});
