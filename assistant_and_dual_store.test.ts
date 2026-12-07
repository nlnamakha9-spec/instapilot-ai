import assert from "node:assert/strict";
import crypto from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import { loadConfig } from "../src/config/env";
import { UserRecord } from "../src/models/types";
import {
  AssistantValidationError,
  GeminiBackendService,
  GeminiGatewayOptions,
  GeminiImageGatewayInput,
  GeminiImageGatewayOutput,
  GeminiModelGateway,
  GeminiUpstreamError,
  containsSensitiveSecret,
  parseModelJsonObject,
} from "../src/modules/ai/geminiBackendService";
import { BazaarApiClient, BazaarReceiptInput } from "../src/modules/billing/cafebazaarVerifier";
import { OfficialMyketVerifier } from "../src/modules/billing/myketVerifier";
import { DiscountService } from "../src/modules/discounts/discountService";
import { EntitlementService } from "../src/modules/entitlements/entitlementService";
import { NotificationService } from "../src/modules/notifications/notificationService";
import { ReferralService } from "../src/modules/referrals/referralService";
import {
  DuplicateTransactionError,
  PaymentVerificationError,
  SubscriptionService,
} from "../src/modules/subscriptions/subscriptionService";
import { InMemoryDataStore } from "../src/store/dataStore";

class FakeCentralGeminiGateway implements GeminiModelGateway {
  public lastPrompt = "";
  public lastOptions?: GeminiGatewayOptions;

  async generateStructuredJson(prompt: string, options?: GeminiGatewayOptions): Promise<string> {
    this.lastPrompt = prompt;
    this.lastOptions = options;

    if (prompt.includes("۳۰ روز") || prompt.includes("30-day")) {
      return JSON.stringify({
        detectedIntent: "launch_educational_instagram_plan",
        toolUsed: "planner",
        replyText:
          "این نقشه راه ۳۰ روزه برای راه‌اندازی پیج آموزشی شما آماده شد. می‌توانید مستقیماً در برنامه‌ریز ذخیره کنید.",
        followUpQuestions: [
          "موضوع دقیق پیج آموزشی شما چیست؟",
          "روزانه چند دقیقه می‌توانید برای تولید محتوا وقت بگذارید؟",
        ],
        plannerItems: [
          {
            kind: "goal",
            title: "تعریف نیچ، پرسونای مخاطب و هویت بصری پیج آموزشی",
            description: "انتخاب نام کاربری، بیو حرفه‌ای و رنگ‌بندی",
            category: "instagram_launch",
            dayOffset: 1,
          },
          {
            kind: "daily",
            title: "تولید و انتشار ریلز معرفی اول با قلاب ۳ ثانیه‌ای",
            description: "سناریوی کوتاه ۶۰ ثانیه‌ای با زیرنویس واضح",
            category: "instagram_launch",
            dayOffset: 2,
          },
        ],
        scriptSections: [
          {
            sectionTitle: "قلاب آغازین",
            dialogueOrVisual: "۳ اشتباهی که باعث افت بازدید ریلز آموزشی می‌شود!",
            durationHint: "0-3s",
          },
        ],
        studyCards: [],
        codeBlocks: [],
        hashtags: ["#آموزش", "#اینستاگرام", "#تولید_محتوا"],
        memorySuggestion: {
          key: "هدف_محتوا",
          value: "راه‌اندازی پیج آموزشی اینستاگرام در ۳۰ روز",
          category: "goal",
        },
      });
    }

    return JSON.stringify({
      detectedIntent: "general_help",
      toolUsed: options?.image ? "image_analyzer" : "coding_assistant",
      replyText: options?.image
        ? "متن تصویر با موفقیت استخراج و تحلیل شد."
        : "کد کاتلین و توضیحات آن آماده است.",
      followUpQuestions: ["آیا تست واحد هم می‌خواهید؟"],
      plannerItems: [],
      scriptSections: [],
      studyCards: [
        {
          front: "Kotlin StateFlow",
          back: "Observable state-holder flow emitting current and new state updates.",
          quizQuestion: "Which Flow is hot and requires an initial value?",
          options: ["StateFlow", "Cold Flow"],
          answer: "StateFlow",
        },
      ],
      codeBlocks: [
        {
          language: "kotlin",
          filename: "Sample.kt",
          code: "val state = MutableStateFlow(0)",
          explanation: "Holds observable UI counter.",
        },
      ],
      hashtags: [],
      memorySuggestion: null,
    });
  }

  async generateImage(input: GeminiImageGatewayInput): Promise<GeminiImageGatewayOutput> {
    this.lastPrompt = input.prompt;
    return {
      imageBase64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      mimeType: "image/png",
      modelUsed: input.modelOverride || "imagen-3.0-generate-002",
    };
  }
}

class StubBazaarVerifier implements BazaarApiClient {
  public valid = true;
  async verifyWithBazaarServer(input: BazaarReceiptInput) {
    if (!this.valid) {
      return { valid: false, reason: "CafeBazaar token invalid." };
    }
    return { valid: true, purchaseState: 0, consumptionState: 0, developerPayload: input.sku };
  }
}

describe("Central AI Assistant, Memory, Planner & Dual-Store Billing", () => {
  let store: InMemoryDataStore;
  let gateway: FakeCentralGeminiGateway;
  let entitlementService: EntitlementService;
  let geminiService: GeminiBackendService;
  let subscriptionService: SubscriptionService;
  let bazaarVerifier: StubBazaarVerifier;
  let testUser: UserRecord;

  beforeEach(async () => {
    const config = loadConfig();
    config.myketSandboxMode = true;
    config.bazaarSandboxMode = true;
    store = new InMemoryDataStore();
    gateway = new FakeCentralGeminiGateway();
    entitlementService = new EntitlementService(store);
    geminiService = new GeminiBackendService(gateway, entitlementService, store, config);
    const discountService = new DiscountService(store);
    const referralService = new ReferralService(store);
    const notificationService = new NotificationService(store);
    bazaarVerifier = new StubBazaarVerifier();
    subscriptionService = new SubscriptionService(
      store,
      config,
      new OfficialMyketVerifier(config),
      discountService,
      referralService,
      notificationService,
      bazaarVerifier
    );

    const now = new Date();
    testUser = await store.saveUser({
      id: crypto.randomUUID(),
      firebaseUid: "uid_super_assistant_1",
      email: "assistant@instapilot.test",
      displayName: "Ali Creator",
      role: "user",
      status: "active",
      referralCode: "ASSIST01",
      preferredLocale: "fa",
      trialUsed: false,
      referralBonusDays: 0,
      bonusAiCredits: 0,
      createdAt: now,
      updatedAt: now,
    });
  });

  it("handles 30-day multi-capability prompt with memory injection, conversation history, and admin model override", async () => {
    // Admin updates active Gemini model
    await store.setSetting("ai_runtime", {
      activeModel: "gemini-2.5-pro",
      fallbackModel: "gemini-2.5-flash",
      allowStreaming: true,
      maxMemoryFactsPerUser: 50,
      updatedAt: new Date().toISOString(),
    });

    await store.saveMemoryFact({
      id: crypto.randomUUID(),
      userId: testUser.id,
      key: "سبک_پاسخ",
      value: "مختصر و اجرایی به فارسی",
      category: "style",
      isActive: true,
      source: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await geminiService.runCentralAssistant({
      userId: testUser.id,
      prompt: "می‌خوام تو ۳۰ روز آینده یک پیج آموزشی بسازم، برنامه‌ام رو بچین",
      tool: "auto",
      chatLocale: "fa",
      memoryEnabled: true,
    });

    assert.equal(result.modelUsed, "gemini-2.5-pro");
    assert.equal(result.toolUsed, "planner");
    assert.equal(result.plannerItems.length, 2);
    assert.equal(result.scriptSections.length, 1);
    assert.equal(result.followUpQuestions.length, 2);
    assert.ok(gateway.lastPrompt.includes("سبک_پاسخ: مختصر و اجرایی به فارسی"));

    // Verify conversation and turns persisted
    const convs = await store.listAssistantConversations(testUser.id);
    assert.equal(convs.length, 1);
    const msgs = await store.listAssistantMessages(convs[0].id, testUser.id);
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0].role, "user");
    assert.equal(msgs[1].role, "assistant");

    // Second turn with memory disabled does not inject user facts
    await geminiService.runCentralAssistant({
      userId: testUser.id,
      prompt: "StateFlow رو توضیح بده و نمونه کد کاتلین بده",
      conversationId: convs[0].id,
      chatLocale: "fa",
      memoryEnabled: false,
    });
    assert.ok(!gateway.lastPrompt.includes("سبک_پاسخ: مختصر و اجرایی به فارسی"));
    assert.ok(gateway.lastPrompt.includes("می‌خوام تو ۳۰ روز آینده یک پیج آموزشی بسازم"));
  });

  it("blocks invalid images and oversized files before consuming AI quota", async () => {
    await assert.rejects(
      () =>
        geminiService.runCentralAssistant({
          userId: testUser.id,
          prompt: "این عکس رو بررسی کن",
          chatLocale: "fa",
          image: { mimeType: "image/gif", dataBase64: "R0lGODlhAQABAAAAACw=" },
        }),
      (e: unknown) => e instanceof AssistantValidationError && e.code === "UNSUPPORTED_IMAGE_FORMAT"
    );

    await assert.rejects(
      () =>
        geminiService.runCentralAssistant({
          userId: testUser.id,
          prompt: "فایل زیر را خلاصه کن",
          chatLocale: "fa",
          documentName: "huge.txt",
          documentText: "x".repeat(61_000),
        }),
      (e: unknown) => e instanceof AssistantValidationError && e.code === "FILE_TOO_LARGE"
    );

    const ent = await entitlementService.getEffectiveEntitlement(testUser.id);
    assert.equal(ent.monthlyAiUsed, 0);
  });

  it("detects and rejects sensitive credentials or bank card strings in Smart Memory", () => {
    assert.equal(containsSensitiveSecret("رمز عبور من Pass1234 است"), true);
    assert.equal(containsSensitiveSecret("6037-9971-1234-5678 شماره کارت"), true);
    assert.equal(containsSensitiveSecret("AIzaSyDummyTokenValueForSecurityTest12345"), true);
    assert.equal(containsSensitiveSecret("علاقه به یادگیری زبان آلمانی در سطح B1"), false);
  });

  it("verifies CafeBazaar receipts server-side, prevents replay, and preserves ownership across Myket & Bazaar", async () => {
    const receipt = {
      sku: "instapilot_pro_monthly",
      orderId: "bazaar_order_1001",
      purchaseToken: "bazaar_tok_abc_123",
      purchaseTime: Date.now(),
      environment: "production" as const,
    };

    const verified = await subscriptionService.verifyStorePurchaseAndActivate({
      userId: testUser.id,
      planCode: "pro_monthly",
      storeProvider: "cafebazaar",
      receipt,
    });
    assert.equal(verified.subscription.billingSource, "cafebazaar");
    assert.equal(verified.payment.provider, "cafebazaar");
    assert.equal(verified.payment.status, "verified");

    const ent = await entitlementService.getEffectiveEntitlement(testUser.id);
    assert.equal(ent.plan.code, "pro_monthly");
    assert.equal(ent.monthlyAiLimit, 2500);

    // Duplicate token replay is rejected
    await assert.rejects(
      () =>
        subscriptionService.verifyStorePurchaseAndActivate({
          userId: testUser.id,
          planCode: "pro_monthly",
          storeProvider: "cafebazaar",
          receipt,
        }),
      DuplicateTransactionError
    );

    // Invalid Bazaar token is rejected
    bazaarVerifier.valid = false;
    await assert.rejects(
      () =>
        subscriptionService.verifyStorePurchaseAndActivate({
          userId: testUser.id,
          planCode: "pro_monthly",
          storeProvider: "cafebazaar",
          receipt: {
            ...receipt,
            orderId: "bazaar_order_1002",
            purchaseToken: "bad_bazaar_tok",
          },
        }),
      PaymentVerificationError
    );
  });

  it("supports AI image generation, conversation rename/search, planner priority, and memory clear-all with user isolation", async () => {
    // AI image generation validation + quota consumption
    await assert.rejects(
      () =>
        geminiService.generateAiImage({
          userId: testUser.id,
          prompt: "ab",
        }),
      (e: unknown) => e instanceof AssistantValidationError && e.code === "EMPTY_IMAGE_PROMPT"
    );

    const imgResult = await geminiService.generateAiImage({
      userId: testUser.id,
      prompt: "Luxury minimalist skincare bottle on marble podium",
      style: "luxury_3d",
      aspectRatio: "4:5",
      purpose: "instagram_post",
      language: "fa",
    });
    assert.ok(imgResult.imageBase64.length > 10);
    assert.equal(imgResult.mimeType, "image/png");
    assert.equal(imgResult.aspectRatio, "4:5");
    assert.equal(imgResult.style, "luxury_3d");
    assert.equal(imgResult.monthlyAiUsed, 1);

    // Conversation search and rename scoped by userId
    await geminiService.runCentralAssistant({
      userId: testUser.id,
      prompt: "می‌خوام تو ۳۰ روز آینده یک پیج آموزشی بسازم",
      chatLocale: "fa",
    });
    const convs = await store.listAssistantConversations(testUser.id);
    assert.equal(convs.length, 1);
    const renamed = await store.renameAssistantConversation(
      convs[0].id,
      testUser.id,
      "نقشه راه ۳۰ روزه اینستاگرام"
    );
    assert.equal(renamed?.title, "نقشه راه ۳۰ روزه اینستاگرام");
    const searchMatch = await store.listAssistantConversations(testUser.id, "نقشه راه");
    assert.equal(searchMatch.length, 1);
    const searchMiss = await store.listAssistantConversations(testUser.id, "موضوع نامربوط");
    assert.equal(searchMiss.length, 0);

    // Planner priority support
    const highTask = await store.savePlannerItem({
      id: crypto.randomUUID(),
      userId: testUser.id,
      kind: "task",
      priority: "high",
      title: "ضبط ریلز معرفی محصول",
      description: "",
      category: "content",
      isCompleted: false,
      progressPercent: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    assert.equal(highTask.priority, "high");

    // Memory clear-all only clears testUser facts
    const otherUser = await store.saveUser({
      id: crypto.randomUUID(),
      firebaseUid: "uid_other_isolation",
      email: "other@instapilot.test",
      displayName: "Other User",
      role: "user",
      status: "active",
      referralCode: "OTHER01",
      preferredLocale: "en",
      trialUsed: false,
      referralBonusDays: 0,
      bonusAiCredits: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await store.saveMemoryFact({
      id: crypto.randomUUID(),
      userId: testUser.id,
      key: "goal_1",
      value: "10k followers",
      category: "goal",
      isActive: true,
      source: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await store.saveMemoryFact({
      id: crypto.randomUUID(),
      userId: otherUser.id,
      key: "goal_other",
      value: "keep isolated",
      category: "goal",
      isActive: true,
      source: "user",
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const clearedCount = await store.clearMemoryFacts(testUser.id);
    assert.equal(clearedCount, 1);
    assert.equal((await store.listMemoryFacts(testUser.id)).length, 0);
    assert.equal((await store.listMemoryFacts(otherUser.id)).length, 1);
  });

  it("falls back to fallbackModel on retryable Gemini 429 errors and extracts wrapped JSON", async () => {
    const modelsTried: string[] = [];
    const flakyGateway: GeminiModelGateway = {
      async generateStructuredJson(_prompt, opts) {
        const m = opts?.modelOverride || "unknown";
        modelsTried.push(m);
        if (m === "gemini-2.5-pro") {
          throw new GeminiUpstreamError(429, "GEMINI_RATE_LIMITED", "Rate limited", true);
        }
        return (
          "Here is your JSON:\n```json\n" +
          JSON.stringify({
            detectedIntent: "general_help",
            toolUsed: "general_assistant",
            replyText: "پاسخ با مدل پشتیبان انجام شد.",
            followUpQuestions: ["سؤال بعدی؟"],
            plannerItems: [],
            scriptSections: [],
            studyCards: [],
            codeBlocks: [],
            hashtags: [],
            memorySuggestion: null,
          }) +
          "\n```"
        );
      },
    };

    const config = loadConfig();
    await store.setSetting("ai_runtime", {
      activeModel: "gemini-2.5-pro",
      fallbackModel: "gemini-2.5-flash",
      allowStreaming: true,
      maxMemoryFactsPerUser: 50,
      updatedAt: new Date().toISOString(),
    });
    const fallbackService = new GeminiBackendService(flakyGateway, entitlementService, store, config);
    const out = await fallbackService.runCentralAssistant({
      userId: testUser.id,
      prompt: "سلام، تست مدل پشتیبان",
      chatLocale: "fa",
    });

    assert.deepEqual(modelsTried, ["gemini-2.5-pro", "gemini-2.5-flash"]);
    assert.equal(out.modelUsed, "gemini-2.5-flash");
    assert.equal(out.replyText, "پاسخ با مدل پشتیبان انجام شد.");

    // Direct malformed JSON throws typed 502 GeminiUpstreamError
    assert.throws(
      () => parseModelJsonObject("not json at all"),
      (err: unknown) => err instanceof GeminiUpstreamError && err.httpStatus === 502
    );
  });

  it("never falls back to static sample ENCRYPTION_KEY and enforces production key when PostgreSQL is enabled", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevDbUrl = process.env.DATABASE_URL;
    const prevKey = process.env.ENCRYPTION_KEY;
    try {
      delete process.env.ENCRYPTION_KEY;
      process.env.NODE_ENV = "development";
      process.env.DATABASE_URL = "";
      const devCfg = loadConfig();
      assert.match(devCfg.encryptionKeyHex, /^[0-9a-f]{64}$/);
      assert.notEqual(
        devCfg.encryptionKeyHex,
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      );

      process.env.NODE_ENV = "production";
      process.env.DATABASE_URL = "postgres://user:pass@localhost:5432/db";
      process.env.ENCRYPTION_KEY =
        "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
      assert.throws(() => loadConfig(), /ENCRYPTION_KEY must be set/);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      if (prevKey === undefined) delete process.env.ENCRYPTION_KEY;
      else process.env.ENCRYPTION_KEY = prevKey;
    }
  });
});
