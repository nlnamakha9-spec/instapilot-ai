import crypto from "node:crypto";
import { RequestHandler, Router } from "express";
import { z } from "zod";
import { AppConfig } from "../config/env";
import { AuthenticatedRequest, requirePrimaryAdmin } from "../middleware/auth";
import { createUserAiRateLimiter } from "../middleware/rateLimit";
import {
  AssistantToolId,
  PlanCode,
  SUPPORTED_LOCALES,
  defaultNotificationPreferences,
} from "../models/types";
import { AdminService } from "../modules/admin/adminService";
import { AdRewardError, AdRewardService } from "../modules/ads/adRewardService";
import {
  AssistantValidationError,
  GeminiBackendService,
  GeminiUpstreamError,
  containsSensitiveSecret,
} from "../modules/ai/geminiBackendService";
import { AnalyticsService } from "../modules/analytics/analyticsService";
import { AutomationService } from "../modules/automation/automationService";
import { DiscountService } from "../modules/discounts/discountService";
import { EntitlementDeniedError, EntitlementService } from "../modules/entitlements/entitlementService";
import { InstagramService } from "../modules/instagram/instagramService";
import { MetaApiError } from "../modules/instagram/metaGraphClient";
import { NotificationService } from "../modules/notifications/notificationService";
import { ContentPublishingService } from "../modules/publishing/contentPublishingService";
import { ReferralService } from "../modules/referrals/referralService";
import {
  DuplicateTransactionError,
  PaymentVerificationError,
  StoreProvider,
  SubscriptionService,
} from "../modules/subscriptions/subscriptionService";
import { DataStore } from "../store/dataStore";

const LocaleSchema = z.enum(SUPPORTED_LOCALES);

const PlanCodeSchema = z.enum([
  "free",
  "pro_monthly",
  "pro_quarterly",
  "pro_six_months",
  "pro_yearly",
  "business_monthly",
  "business_yearly",
]);

function handleFeatureError(e: unknown, res: any): boolean {
  if (e instanceof EntitlementDeniedError) {
    res.status(403).json({
      error: e.message,
      feature: e.feature,
      currentPlan: e.currentPlan,
      requiredPlanHint: e.requiredPlanHint,
    });
    return true;
  }
  if (e instanceof MetaApiError) {
    res.status(e.httpStatus).json({
      error: e.message,
      code: e.code,
      guidanceFa: e.guidanceFa,
      guidanceEn: e.guidanceEn,
    });
    return true;
  }
  if (e instanceof AdRewardError) {
    res.status(e.httpStatus).json({
      error: e.message,
      code: e.code,
    });
    return true;
  }
  if (e instanceof AssistantValidationError) {
    res.status(400).json({
      error: e.message,
      code: e.code,
    });
    return true;
  }
  if (e instanceof GeminiUpstreamError) {
    res.status(e.httpStatus).json({
      error: e.message,
      code: e.code,
    });
    return true;
  }
  return false;
}

export function createPublicHealthHandler(deps: {
  config: AppConfig;
  geminiService: GeminiBackendService;
  storageMode?: "postgres" | "memory";
}): RequestHandler {
  return async (_req, res) => {
    const aiCfg = await deps.geminiService.getRuntimeConfig().catch(() => null);
    res.json({
      ok: true,
      nodeEnv: deps.config.nodeEnv,
      mode: deps.config.appMode,
      storage: deps.storageMode || (deps.config.databaseUrl ? "postgres" : "memory"),
      myketSandbox: deps.config.myketSandboxMode,
      bazaarSandbox: deps.config.bazaarSandboxMode,
      myketConfigured: Boolean(
        deps.config.myketClientId && deps.config.myketClientSecret && deps.config.myketRefreshToken
      ),
      bazaarConfigured: Boolean(
        deps.config.bazaarClientId &&
          deps.config.bazaarClientSecret &&
          deps.config.bazaarRefreshToken
      ),
      metaOAuthConfigured: Boolean(
        deps.config.metaAppId &&
          deps.config.metaAppSecret &&
          deps.config.metaAppId !== "YOUR_META_INSTAGRAM_APP_ID" &&
          deps.config.metaAppSecret !== "YOUR_META_INSTAGRAM_APP_SECRET" &&
          deps.config.metaRedirectUri &&
          !deps.config.metaRedirectUri.includes("YOUR_PUBLIC_BACKEND_DOMAIN") &&
          !deps.config.metaRedirectUri.includes("example.com")
      ),
      geminiConfigured: Boolean(
        deps.config.geminiApiKey && deps.config.geminiApiKey !== "YOUR_GEMINI_API_KEY"
      ),
      activeGeminiModel: aiCfg?.activeModel || deps.config.geminiModel,
    });
  };
}

export function buildApiRouter(deps: {
  config: AppConfig;
  store: DataStore;
  authMiddleware: RequestHandler;
  entitlementService: EntitlementService;
  subscriptionService: SubscriptionService;
  discountService: DiscountService;
  referralService: ReferralService;
  analyticsService: AnalyticsService;
  adminService: AdminService;
  notificationService: NotificationService;
  instagramService: InstagramService;
  geminiService: GeminiBackendService;
  automationService: AutomationService;
  contentPublishingService: ContentPublishingService;
  adRewardService: AdRewardService;
  storageMode?: "postgres" | "memory";
}): Router {
  const router = Router();
  const adminOnly = requirePrimaryAdmin(deps.config);
  const userAiLimiter = createUserAiRateLimiter({
    cooldownMs: deps.config.aiUserCooldownMs,
    windowMs: deps.config.aiUserWindowMs,
    maxRequests: deps.config.aiUserWindowMaxRequests,
  });

  // Health & Public Plans & Store Configuration Status
  router.get(
    "/health",
    createPublicHealthHandler({
      config: deps.config,
      geminiService: deps.geminiService,
      storageMode: deps.storageMode,
    })
  );

  router.get("/billing/config", (_req, res) => {
    res.json({
      myketConfigured: Boolean(
        deps.config.myketRsaPublicKey ||
          (deps.config.myketClientId && deps.config.myketRefreshToken) ||
          deps.config.myketSandboxMode
      ),
      bazaarConfigured: Boolean(
        deps.config.bazaarRsaPublicKey ||
          (deps.config.bazaarClientId && deps.config.bazaarRefreshToken) ||
          deps.config.bazaarSandboxMode
      ),
      myketSandbox: deps.config.myketSandboxMode,
      bazaarSandbox: deps.config.bazaarSandboxMode,
    });
  });

  router.get("/plans", async (_req, res, next) => {
    try {
      const plans = await deps.store.listPlans();
      res.json({ plans: plans.filter((p) => p.isActive) });
    } catch (e) {
      next(e);
    }
  });

  // Official Meta OAuth Browser Callback (public, validated via cryptographic CSRF `state`)
  router.get("/instagram/oauth/callback", async (req, res) => {
    const code = typeof req.query.code === "string" ? req.query.code : undefined;
    const state = typeof req.query.state === "string" ? req.query.state : undefined;
    const error = typeof req.query.error === "string" ? req.query.error : undefined;
    const errorDescription =
      typeof req.query.error_description === "string" ? req.query.error_description : undefined;

    try {
      const { account, appRedirectUri } = await deps.instagramService.handleOAuthCallback({
        code,
        state,
        error,
        errorDescription,
      });
      const deepLink = new URL(appRedirectUri);
      deepLink.searchParams.set("status", "success");
      deepLink.searchParams.set("username", account.username);
      deepLink.searchParams.set("accountType", account.accountType);
      deepLink.searchParams.set("igUserId", account.igUserId);
      res.redirect(302, deepLink.toString());
    } catch (e: any) {
      const deepLink = new URL(deps.config.oauthAppDeepLink);
      deepLink.searchParams.set("status", "error");
      deepLink.searchParams.set("code", e instanceof MetaApiError ? e.code : "OAUTH_CALLBACK_ERROR");
      deepLink.searchParams.set("message", e?.message || "Instagram connection failed.");
      res.redirect(302, deepLink.toString());
    }
  });

  // Official Meta Instagram Webhook Verification Challenge & Signed Event Receiver
  router.get("/webhooks/instagram", (req, res) => {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];

    if (
      mode === "subscribe" &&
      deps.config.metaWebhookVerifyToken &&
      token === deps.config.metaWebhookVerifyToken
    ) {
      res.status(200).send(String(challenge || ""));
      return;
    }
    res.status(403).json({ error: "Invalid webhook verification token." });
  });

  router.post("/webhooks/instagram", async (req, res) => {
    try {
      const rawBody: Buffer =
        (req as any).rawBody instanceof Buffer
          ? (req as any).rawBody
          : Buffer.from(JSON.stringify(req.body || {}), "utf8");
      const signature =
        typeof req.headers["x-hub-signature-256"] === "string"
          ? req.headers["x-hub-signature-256"]
          : undefined;
      const processed = await deps.instagramService.processWebhookPayload(
        rawBody,
        signature,
        req.body
      );
      res.status(200).json({ received: true, processed });
    } catch (e) {
      if (!handleFeatureError(e, res)) {
        res.status(400).json({ error: "Webhook processing failed" });
      }
    }
  });

  // Public Google AdMob SSV Callback Route
  router.get("/ads/ssv-callback", async (req, res) => {
    try {
      const customData =
        typeof req.query.custom_data === "string" ? req.query.custom_data : undefined;
      const transactionId =
        typeof req.query.transaction_id === "string" ? req.query.transaction_id : undefined;
      const adUnit = typeof req.query.ad_unit === "string" ? req.query.ad_unit : undefined;
      const rewardAmount =
        typeof req.query.reward_amount === "string" ? Number(req.query.reward_amount) : undefined;
      const result = await deps.adRewardService.recordSsvCallback({
        customData,
        transactionId,
        adUnit,
        rewardAmount,
      });
      res.status(200).json(result);
    } catch {
      res.status(400).json({ accepted: false });
    }
  });

  // Protected User Routes
  router.use(deps.authMiddleware);

  router.get("/me", async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      const entitlement = await deps.entitlementService.getEffectiveEntitlement(user.id);
      res.json({ user, entitlement });
    } catch (e) {
      next(e);
    }
  });

  router.get("/me/ai-usage-logs", async (req: AuthenticatedRequest, res, next) => {
    try {
      const limit = Number(req.query.limit || 50);
      const logs = await deps.store.listAiUsageLogs(req.authUser!.id, limit);
      res.json({ logs });
    } catch (e) {
      next(e);
    }
  });

  router.post("/me/fcm-token", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z.object({ token: z.string().min(10).max(512) }).parse(req.body);
      const updated = await deps.store.saveUser({ ...req.authUser!, fcmToken: body.token });
      res.json({ user: updated });
    } catch (e) {
      next(e);
    }
  });

  router.patch("/me/locale", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({ preferredLocale: LocaleSchema })
        .parse(req.body);
      const updated = await deps.store.saveUser({
        ...req.authUser!,
        preferredLocale: body.preferredLocale,
      });
      res.json({ user: updated });
    } catch (e) {
      next(e);
    }
  });

  router.get("/me/notification-preferences", async (req: AuthenticatedRequest, res, next) => {
    try {
      const prefs = req.authUser!.notificationPrefs ?? defaultNotificationPreferences();
      res.json({ preferences: prefs });
    } catch (e) {
      next(e);
    }
  });

  router.put("/me/notification-preferences", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          publishReminder: z.boolean().optional(),
          publishSuccess: z.boolean().optional(),
          publishError: z.boolean().optional(),
          subscriptionExpiry: z.boolean().optional(),
          accountStatus: z.boolean().optional(),
          securityAlert: z.boolean().optional(),
          systemNotice: z.boolean().optional(),
        })
        .parse(req.body || {});
      const current = req.authUser!.notificationPrefs ?? defaultNotificationPreferences();
      const merged = { ...current, ...body };
      const updated = await deps.store.saveUser({
        ...req.authUser!,
        notificationPrefs: merged,
      });
      res.json({ preferences: updated.notificationPrefs, user: updated });
    } catch (e) {
      next(e);
    }
  });

  router.patch("/me/ad-preferences", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z.object({ childDirectedAds: z.boolean() }).parse(req.body);
      const updated = await deps.store.saveUser({
        ...req.authUser!,
        childDirectedAds: body.childDirectedAds,
      });
      res.json({ user: updated });
    } catch (e) {
      next(e);
    }
  });

  router.post("/me/delete-account", async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = req.authUser!;
      await deps.store.saveUser({
        ...user,
        status: "deleted",
        fcmToken: undefined,
        deletedAt: new Date(),
      });
      res.json({ status: "deleted" });
    } catch (e) {
      next(e);
    }
  });

  // --- Real Meta Instagram OAuth & Account Management ---
  router.post("/instagram/oauth/start", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z.object({ appRedirectUri: z.string().optional() }).parse(req.body || {});
      const out = await deps.instagramService.startOAuth(req.authUser!.id, body.appRedirectUri);
      res.json(out);
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.get("/instagram/accounts", async (req: AuthenticatedRequest, res, next) => {
    try {
      const accounts = await deps.instagramService.listAccounts(req.authUser!.id);
      const entitlement = await deps.entitlementService.getEffectiveEntitlement(req.authUser!.id);
      res.json({ accounts, entitlement });
    } catch (e) {
      next(e);
    }
  });

  router.post(
    "/instagram/accounts/:accountId/refresh-token",
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const account = await deps.instagramService.refreshAccountToken(
          req.authUser!.id,
          req.params.accountId
        );
        res.json({ account });
      } catch (e) {
        if (!handleFeatureError(e, res)) next(e);
      }
    }
  );

  router.delete("/instagram/accounts/:accountId", async (req: AuthenticatedRequest, res, next) => {
    try {
      await deps.instagramService.disconnectAccount(req.authUser!.id, req.params.accountId);
      res.json({ disconnected: true });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  // --- Direct Messages Inbox ---
  router.get("/instagram/messages", async (req: AuthenticatedRequest, res, next) => {
    try {
      const accountId = typeof req.query.accountId === "string" ? req.query.accountId : undefined;
      const q = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";
      const category = typeof req.query.category === "string" ? req.query.category : "";

      let messages = await deps.store.listDirectMessages(req.authUser!.id, accountId);
      if (q) {
        messages = messages.filter(
          (m) =>
            m.senderUsername.toLowerCase().includes(q) ||
            m.senderName.toLowerCase().includes(q) ||
            m.text.toLowerCase().includes(q)
        );
      }
      if (category && category !== "all") {
        messages = messages.filter((m) => m.category === category);
      }
      res.json({ messages });
    } catch (e) {
      next(e);
    }
  });

  router.post("/instagram/messages/sync", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z.object({ accountId: z.string().min(1) }).parse(req.body);
      const messages = await deps.instagramService.syncDirectMessages(
        req.authUser!.id,
        body.accountId
      );
      res.json({ messages });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.post("/instagram/messages/reply", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          messageId: z.string().min(1),
          replyText: z.string().min(1).max(1000),
          confirmedByUser: z.boolean(),
        })
        .parse(req.body);
      const message = await deps.instagramService.sendDirectMessageReply({
        userId: req.authUser!.id,
        messageId: body.messageId,
        replyText: body.replyText,
        confirmedByUser: body.confirmedByUser,
      });
      res.json({ message });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.post(
    "/instagram/messages/:messageId/handoff",
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = z
          .object({
            handoff: z.boolean(),
            note: z.string().max(300).optional(),
          })
          .parse(req.body);
        const message = await deps.instagramService.handoffDmToHuman({
          userId: req.authUser!.id,
          messageId: req.params.messageId,
          handoff: body.handoff,
          note: body.note,
        });
        res.json({ message });
      } catch (e) {
        if (!handleFeatureError(e, res)) next(e);
      }
    }
  );

  // --- Official Meta Instagram Account & Media Insights ---
  router.get(
    "/instagram/accounts/:accountId/insights",
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const period = req.query.period === "days_30" ? "days_30" : "days_7";
        const insights = await deps.instagramService.getAccountInsights(
          req.authUser!.id,
          req.params.accountId,
          period
        );
        res.json({ insights });
      } catch (e) {
        if (!handleFeatureError(e, res)) next(e);
      }
    }
  );

  // --- Comments Management ---
  router.get("/instagram/comments", async (req: AuthenticatedRequest, res, next) => {
    try {
      const accountId = typeof req.query.accountId === "string" ? req.query.accountId : undefined;
      const comments = await deps.store.listComments(req.authUser!.id, accountId);
      res.json({ comments });
    } catch (e) {
      next(e);
    }
  });

  router.post("/instagram/comments/sync", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z.object({ accountId: z.string().min(1) }).parse(req.body);
      const comments = await deps.instagramService.syncComments(req.authUser!.id, body.accountId);
      res.json({ comments });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.post("/instagram/comments/reply", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          commentId: z.string().min(1),
          replyText: z.string().min(1).max(1000),
          confirmedByUser: z.boolean(),
        })
        .parse(req.body);
      const comment = await deps.instagramService.replyToComment({
        userId: req.authUser!.id,
        commentId: body.commentId,
        replyText: body.replyText,
        confirmedByUser: body.confirmedByUser,
      });
      res.json({ comment });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.post(
    "/instagram/comments/:commentId/moderate",
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = z.object({ action: z.enum(["hide", "unhide", "delete"]) }).parse(req.body);
        const comment = await deps.instagramService.moderateComment({
          userId: req.authUser!.id,
          commentId: req.params.commentId,
          action: body.action,
        });
        res.json({ comment });
      } catch (e) {
        if (!handleFeatureError(e, res)) next(e);
      }
    }
  );

  // --- Server-Side Gemini AI Analysis & Content Studio ---
  router.post("/ai/analyze-reply", userAiLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          messageText: z.string().min(1).max(2000),
          sourceType: z.enum(["dm", "comment", "manual"]).default("manual"),
          tone: z.string().min(1).max(60).default("Sales Closer"),
          language: LocaleSchema.default("fa"),
          faqHints: z.array(z.string().max(300)).max(10).optional(),
        })
        .parse(req.body);

      const analysis = await deps.geminiService.analyzeAndSuggestReply({
        userId: req.authUser!.id,
        ...body,
      });
      res.json({ analysis });
    } catch (e: any) {
      if (handleFeatureError(e, res)) return;
      if (typeof e?.message === "string" && e.message.includes("GEMINI_API_KEY")) {
        res.status(503).json({
          error: e.message,
          code: "GEMINI_NOT_CONFIGURED",
        });
        return;
      }
      next(e);
    }
  });

  router.post("/ai/studio", userAiLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          task: z.enum([
            "caption",
            "hashtags",
            "content_topics",
            "post_idea",
            "story_ideas",
            "reels_script",
            "promo_copy",
            "rewrite_caption",
            "shorten_caption",
            "lengthen_caption",
            "grammar_fix",
            "content_strategy",
            "content_calendar",
            "performance_analysis",
            "best_post_time",
            "growth_tips",
            "competitor_analysis",
            "page_audit",
          ]),
          topicPrompt: z.string().min(2).max(2000),
          businessType: z.string().min(1).max(120).default("Instagram Shop"),
          brandPersona: z.string().min(1).max(200).default("Modern, helpful, conversion-focused"),
          tone: z.string().min(1).max(60).default("Sales Closer"),
          language: LocaleSchema.default("fa"),
          existingText: z.string().max(2200).optional(),
        })
        .parse(req.body);

      const result = await deps.geminiService.generateStudioContent({
        userId: req.authUser!.id,
        ...body,
      });
      res.json({ result });
    } catch (e: any) {
      if (handleFeatureError(e, res)) return;
      if (typeof e?.message === "string" && e.message.includes("GEMINI_API_KEY")) {
        res.status(503).json({
          error: e.message,
          code: "GEMINI_NOT_CONFIGURED",
        });
        return;
      }
      next(e);
    }
  });

  router.post("/ai/generate-image", userAiLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          prompt: z.string().min(3).max(1500),
          style: z
            .enum(["realistic", "luxury_3d", "minimalist", "social_ad", "illustration", "editorial"])
            .default("realistic"),
          aspectRatio: z.enum(["1:1", "9:16", "4:5", "16:9"]).default("1:1"),
          purpose: z
            .enum(["instagram_post", "story", "ad_creative", "product", "general"])
            .default("instagram_post"),
          language: LocaleSchema.default("fa"),
        })
        .parse(req.body || {});

      const result = await deps.geminiService.generateAiImage({
        userId: req.authUser!.id,
        prompt: body.prompt,
        style: body.style,
        aspectRatio: body.aspectRatio,
        purpose: body.purpose,
        language: body.language,
      });
      res.status(201).json({ result });
    } catch (e: any) {
      if (e instanceof AssistantValidationError) {
        res.status(400).json({ error: e.message, code: e.code });
        return;
      }
      if (handleFeatureError(e, res)) return;
      if (typeof e?.message === "string" && e.message.includes("GEMINI_API_KEY")) {
        res.status(503).json({
          error: e.message,
          code: "GEMINI_NOT_CONFIGURED",
        });
        return;
      }
      next(e);
    }
  });

  const AssistantToolEnum = z.enum([
    "auto",
    "general_assistant",
    "scriptwriter",
    "content_creator",
    "planner",
    "task_manager",
    "smart_tutor",
    "business_assistant",
    "translator",
    "file_analyzer",
    "image_analyzer",
    "coding_assistant",
    "social_media",
  ]);

  const AssistantRequestSchema = z.object({
    prompt: z.string().max(12000).default(""),
    tool: AssistantToolEnum.default("auto"),
    chatLocale: LocaleSchema.default("fa"),
    conversationId: z.string().max(128).optional(),
    history: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"]),
          text: z.string().max(8000),
        })
      )
      .max(20)
      .optional(),
    memoryEnabled: z.boolean().default(true),
    tone: z.string().max(80).optional(),
    parameters: z.record(z.string().max(240)).optional(),
    documentName: z.string().max(240).optional(),
    documentMime: z.string().max(120).optional(),
    documentText: z.string().max(65000).optional(),
    image: z
      .object({
        mimeType: z.string().max(64),
        dataBase64: z.string().max(6_200_000),
      })
      .optional(),
  });

  router.post("/ai/assistant", userAiLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = AssistantRequestSchema.parse(req.body || {});
      const result = await deps.geminiService.runCentralAssistant({
        userId: req.authUser!.id,
        prompt: body.prompt,
        tool: body.tool as AssistantToolId,
        chatLocale: body.chatLocale,
        conversationId: body.conversationId,
        history: body.history,
        memoryEnabled: body.memoryEnabled,
        tone: body.tone,
        parameters: body.parameters,
        documentName: body.documentName,
        documentMime: body.documentMime,
        documentText: body.documentText,
        image: body.image,
      });
      res.json({ result });
    } catch (e: any) {
      if (handleFeatureError(e, res)) return;
      if (typeof e?.message === "string" && e.message.includes("GEMINI_API_KEY")) {
        res.status(503).json({
          error: e.message,
          code: "GEMINI_NOT_CONFIGURED",
        });
        return;
      }
      next(e);
    }
  });

  // Streaming progressive response (NDJSON lines: {type:"chunk", text} ... {type:"done", result})
  router.post("/ai/assistant/stream", userAiLimiter, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = AssistantRequestSchema.parse(req.body || {});
      const result = await deps.geminiService.runCentralAssistant({
        userId: req.authUser!.id,
        prompt: body.prompt,
        tool: body.tool as AssistantToolId,
        chatLocale: body.chatLocale,
        conversationId: body.conversationId,
        history: body.history,
        memoryEnabled: body.memoryEnabled,
        tone: body.tone,
        parameters: body.parameters,
        documentName: body.documentName,
        documentMime: body.documentMime,
        documentText: body.documentText,
        image: body.image,
      });

      res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");

      const words = result.replyText.split(/(\s+)/);
      const chunkSize = 8;
      for (let i = 0; i < words.length; i += chunkSize) {
        const piece = words.slice(i, i + chunkSize).join("");
        res.write(JSON.stringify({ type: "chunk", text: piece }) + "\n");
      }
      res.write(JSON.stringify({ type: "done", result }) + "\n");
      res.end();
    } catch (e: any) {
      if (handleFeatureError(e, res)) return;
      if (typeof e?.message === "string" && e.message.includes("GEMINI_API_KEY")) {
        res.status(503).json({
          error: e.message,
          code: "GEMINI_NOT_CONFIGURED",
        });
        return;
      }
      next(e);
    }
  });

  // Assistant Conversation History
  router.get("/assistant/conversations", async (req: AuthenticatedRequest, res, next) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q : undefined;
      const conversations = await deps.store.listAssistantConversations(req.authUser!.id, q);
      res.json({ conversations });
    } catch (e) {
      next(e);
    }
  });

  router.patch(
    "/assistant/conversations/:conversationId",
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = z.object({ title: z.string().trim().min(1).max(120) }).parse(req.body || {});
        const conversation = await deps.store.renameAssistantConversation(
          req.params.conversationId,
          req.authUser!.id,
          body.title
        );
        if (!conversation) {
          res.status(404).json({ error: "Conversation not found." });
          return;
        }
        res.json({ conversation });
      } catch (e) {
        next(e);
      }
    }
  );

  router.get(
    "/assistant/conversations/:conversationId/messages",
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const messages = await deps.store.listAssistantMessages(
          req.params.conversationId,
          req.authUser!.id
        );
        res.json({ messages });
      } catch (e) {
        next(e);
      }
    }
  );

  router.delete(
    "/assistant/conversations/:conversationId",
    async (req: AuthenticatedRequest, res, next) => {
      try {
        await deps.store.deleteAssistantConversation(
          req.params.conversationId,
          req.authUser!.id
        );
        res.json({ deleted: true });
      } catch (e) {
        next(e);
      }
    }
  );

  // Personal Planner, Goals & Task Manager CRUD
  router.get("/planner/items", async (req: AuthenticatedRequest, res, next) => {
    try {
      const items = await deps.store.listPlannerItems(req.authUser!.id);
      res.json({ items });
    } catch (e) {
      next(e);
    }
  });

  const PlannerItemSchema = z.object({
    kind: z.enum(["daily", "weekly", "monthly", "goal", "task", "project"]).default("task"),
    priority: z.enum(["high", "medium", "low"]).default("medium"),
    title: z.string().min(1).max(200),
    description: z.string().max(2000).default(""),
    category: z.string().max(80).default("general"),
    dueAtIso: z.string().optional(),
    reminderAtIso: z.string().optional(),
    isCompleted: z.boolean().default(false),
    progressPercent: z.number().int().min(0).max(100).default(0),
  });

  router.post("/planner/items", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = PlannerItemSchema.parse(req.body || {});
      const now = new Date();
      const item = await deps.store.savePlannerItem({
        id: crypto.randomUUID(),
        userId: req.authUser!.id,
        kind: body.kind,
        priority: body.priority,
        title: body.title,
        description: body.description,
        category: body.category,
        dueAt: body.dueAtIso ? new Date(body.dueAtIso) : undefined,
        reminderAt: body.reminderAtIso ? new Date(body.reminderAtIso) : undefined,
        isCompleted: body.isCompleted,
        progressPercent: body.isCompleted ? 100 : body.progressPercent,
        createdAt: now,
        updatedAt: now,
      });
      res.status(201).json({ item });
    } catch (e) {
      next(e);
    }
  });

  router.post("/planner/items/batch", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z.object({ items: z.array(PlannerItemSchema).min(1).max(40) }).parse(req.body);
      const now = new Date();
      const created = [];
      for (const it of body.items) {
        const saved = await deps.store.savePlannerItem({
          id: crypto.randomUUID(),
          userId: req.authUser!.id,
          kind: it.kind,
          priority: it.priority,
          title: it.title,
          description: it.description,
          category: it.category,
          dueAt: it.dueAtIso ? new Date(it.dueAtIso) : undefined,
          reminderAt: it.reminderAtIso ? new Date(it.reminderAtIso) : undefined,
          isCompleted: it.isCompleted,
          progressPercent: it.isCompleted ? 100 : it.progressPercent,
          createdAt: now,
          updatedAt: now,
        });
        created.push(saved);
      }
      res.status(201).json({ items: created });
    } catch (e) {
      next(e);
    }
  });

  router.patch("/planner/items/:itemId", async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await deps.store.getPlannerItem(req.params.itemId);
      if (!existing || existing.userId !== req.authUser!.id) {
        res.status(404).json({ error: "Planner item not found." });
        return;
      }
      const patch = PlannerItemSchema.partial().parse(req.body || {});
      const nextCompleted = patch.isCompleted ?? existing.isCompleted;
      const saved = await deps.store.savePlannerItem({
        ...existing,
        kind: patch.kind ?? existing.kind,
        priority: patch.priority ?? existing.priority,
        title: patch.title ?? existing.title,
        description: patch.description ?? existing.description,
        category: patch.category ?? existing.category,
        dueAt: patch.dueAtIso !== undefined ? new Date(patch.dueAtIso) : existing.dueAt,
        reminderAt:
          patch.reminderAtIso !== undefined ? new Date(patch.reminderAtIso) : existing.reminderAt,
        isCompleted: nextCompleted,
        progressPercent: nextCompleted
          ? 100
          : patch.progressPercent ?? existing.progressPercent,
      });
      res.json({ item: saved });
    } catch (e) {
      next(e);
    }
  });

  router.delete("/planner/items/:itemId", async (req: AuthenticatedRequest, res, next) => {
    try {
      await deps.store.deletePlannerItem(req.params.itemId, req.authUser!.id);
      res.json({ deleted: true });
    } catch (e) {
      next(e);
    }
  });

  // Smart Personal Memory CRUD (with strict sensitive secret rejection)
  router.get("/memory", async (req: AuthenticatedRequest, res, next) => {
    try {
      const facts = await deps.store.listMemoryFacts(req.authUser!.id);
      res.json({ facts });
    } catch (e) {
      next(e);
    }
  });

  router.post("/memory", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          key: z.string().min(1).max(120),
          value: z.string().min(1).max(600),
          category: z.enum(["preference", "goal", "style", "context"]).default("preference"),
          source: z.enum(["user", "ai_suggested"]).default("user"),
        })
        .parse(req.body || {});
      if (containsSensitiveSecret(`${body.key} ${body.value}`)) {
        res.status(400).json({
          error:
            "For your security, passwords, OTP codes, bank cards, national IDs, and API tokens cannot be stored in Smart Memory.",
          code: "SENSITIVE_MEMORY_REJECTED",
        });
        return;
      }
      const now = new Date();
      const fact = await deps.store.saveMemoryFact({
        id: crypto.randomUUID(),
        userId: req.authUser!.id,
        key: body.key,
        value: body.value,
        category: body.category,
        isActive: true,
        source: body.source,
        createdAt: now,
        updatedAt: now,
      });
      res.status(201).json({ fact });
    } catch (e) {
      next(e);
    }
  });

  router.patch("/memory/:factId", async (req: AuthenticatedRequest, res, next) => {
    try {
      const existing = await deps.store.getMemoryFact(req.params.factId);
      if (!existing || existing.userId !== req.authUser!.id) {
        res.status(404).json({ error: "Memory fact not found." });
        return;
      }
      const patch = z
        .object({
          key: z.string().min(1).max(120).optional(),
          value: z.string().min(1).max(600).optional(),
          category: z.enum(["preference", "goal", "style", "context"]).optional(),
          isActive: z.boolean().optional(),
        })
        .parse(req.body || {});
      const combined = `${patch.key ?? existing.key} ${patch.value ?? existing.value}`;
      if (containsSensitiveSecret(combined)) {
        res.status(400).json({
          error: "Sensitive secrets or credentials cannot be stored in Smart Memory.",
          code: "SENSITIVE_MEMORY_REJECTED",
        });
        return;
      }
      const saved = await deps.store.saveMemoryFact({
        ...existing,
        ...patch,
      });
      res.json({ fact: saved });
    } catch (e) {
      next(e);
    }
  });

  router.delete("/memory", async (req: AuthenticatedRequest, res, next) => {
    try {
      const deletedCount = await deps.store.clearMemoryFacts(req.authUser!.id);
      res.json({ deletedCount });
    } catch (e) {
      next(e);
    }
  });

  router.delete("/memory/:factId", async (req: AuthenticatedRequest, res, next) => {
    try {
      await deps.store.deleteMemoryFact(req.params.factId, req.authUser!.id);
      res.json({ deleted: true });
    } catch (e) {
      next(e);
    }
  });

  // --- Content Publishing, Reels & Content Calendar ---
  router.get("/content/posts", async (req: AuthenticatedRequest, res, next) => {
    try {
      const accountId = typeof req.query.accountId === "string" ? req.query.accountId : undefined;
      const posts = await deps.store.listScheduledPosts(req.authUser!.id, accountId);
      res.json({ posts });
    } catch (e) {
      next(e);
    }
  });

  router.post("/content/posts", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          accountId: z.string().min(1),
          mediaType: z.enum(["IMAGE", "VIDEO", "REELS"]).default("IMAGE"),
          caption: z.string().min(1).max(2200),
          mediaUrl: z.string().url().max(2000),
          coverUrl: z.string().url().max(2000).optional(),
          shareToFeed: z.boolean().default(true),
          mode: z.enum(["draft", "schedule", "publish_now"]).default("draft"),
          scheduledAtIso: z.string().optional(),
          timezone: z.string().max(64).optional(),
        })
        .parse(req.body);

      const post = await deps.contentPublishingService.createPost({
        userId: req.authUser!.id,
        accountId: body.accountId,
        mediaType: body.mediaType,
        caption: body.caption,
        mediaUrl: body.mediaUrl,
        coverUrl: body.coverUrl,
        shareToFeed: body.shareToFeed,
        mode: body.mode,
        scheduledAt: body.scheduledAtIso ? new Date(body.scheduledAtIso) : undefined,
        timezone: body.timezone,
      });
      res.status(201).json({ post });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.patch("/content/posts/:postId", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          caption: z.string().min(1).max(2200).optional(),
          mediaUrl: z.string().url().max(2000).optional(),
          mediaType: z.enum(["IMAGE", "VIDEO", "REELS"]).optional(),
          scheduledAtIso: z.string().optional(),
          timezone: z.string().max(64).optional(),
          shareToFeed: z.boolean().optional(),
        })
        .parse(req.body);
      const post = await deps.contentPublishingService.updatePost(
        req.authUser!.id,
        req.params.postId,
        {
          caption: body.caption,
          mediaUrl: body.mediaUrl,
          mediaType: body.mediaType,
          scheduledAt: body.scheduledAtIso ? new Date(body.scheduledAtIso) : undefined,
          timezone: body.timezone,
          shareToFeed: body.shareToFeed,
        }
      );
      res.json({ post });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.delete("/content/posts/:postId", async (req: AuthenticatedRequest, res, next) => {
    try {
      await deps.contentPublishingService.deletePost(req.authUser!.id, req.params.postId);
      res.json({ deleted: true });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.post("/content/posts/:postId/publish", async (req: AuthenticatedRequest, res, next) => {
    try {
      const post = await deps.contentPublishingService.publishPostNow(
        req.authUser!.id,
        req.params.postId
      );
      res.json({ post });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.post("/content/posts/:postId/cancel", async (req: AuthenticatedRequest, res, next) => {
    try {
      const post = await deps.contentPublishingService.cancelPost(
        req.authUser!.id,
        req.params.postId
      );
      res.json({ post });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.post("/content/posts/:postId/retry", async (req: AuthenticatedRequest, res, next) => {
    try {
      const post = await deps.contentPublishingService.retryPost(
        req.authUser!.id,
        req.params.postId
      );
      res.json({ post });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  // --- Smart Automation Rules, Leads, Scheduling & Emergency Kill Switch ---
  router.get("/automation/overview", async (req: AuthenticatedRequest, res, next) => {
    try {
      const overview = await deps.automationService.getOverview(req.authUser!.id);
      res.json(overview);
    } catch (e) {
      next(e);
    }
  });

  router.post("/automation/rules", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          igAccountId: z.string().min(1),
          accountHandle: z.string().min(1),
          name: z.string().min(1).max(100),
          triggerType: z.enum([
            "dm_keyword",
            "comment_keyword",
            "story_reply",
            "scheduled_post",
            "faq_auto_reply",
          ]),
          triggerKeywords: z.string().min(1).max(200),
          isFaq: z.boolean().default(false),
          readyTemplate: z.string().min(1).max(1000),
          aiEnabled: z.boolean().default(true),
          aiTone: z.string().min(1).max(60).default("Sales Closer"),
          scheduledForIso: z.string().optional(),
        })
        .parse(req.body);
      const rule = await deps.automationService.createRule({
        userId: req.authUser!.id,
        igAccountId: body.igAccountId,
        accountHandle: body.accountHandle,
        name: body.name,
        triggerType: body.triggerType,
        triggerKeywords: body.triggerKeywords,
        isFaq: body.isFaq,
        readyTemplate: body.readyTemplate,
        aiEnabled: body.aiEnabled,
        aiTone: body.aiTone,
        scheduledFor: body.scheduledForIso ? new Date(body.scheduledForIso) : undefined,
      });
      res.status(201).json({ rule });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.patch("/automation/rules/:ruleId", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          name: z.string().min(1).max(100).optional(),
          triggerKeywords: z.string().min(1).max(200).optional(),
          readyTemplate: z.string().min(1).max(1000).optional(),
          aiEnabled: z.boolean().optional(),
          aiTone: z.string().min(1).max(60).optional(),
          isActive: z.boolean().optional(),
        })
        .parse(req.body);
      const rule = await deps.automationService.updateRule(
        req.authUser!.id,
        req.params.ruleId,
        body
      );
      res.json({ rule });
    } catch (e) {
      next(e);
    }
  });

  router.delete("/automation/rules/:ruleId", async (req: AuthenticatedRequest, res, next) => {
    try {
      await deps.automationService.deleteRule(req.authUser!.id, req.params.ruleId);
      res.json({ deleted: true });
    } catch (e) {
      next(e);
    }
  });

  router.post(
    "/automation/rules/:ruleId/toggle",
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = z.object({ active: z.boolean() }).parse(req.body);
        const rule = await deps.automationService.toggleRule(
          req.authUser!.id,
          req.params.ruleId,
          body.active
        );
        res.json({ rule });
      } catch (e) {
        next(e);
      }
    }
  );

  router.post("/automation/emergency-stop", async (req: AuthenticatedRequest, res, next) => {
    try {
      const result = await deps.automationService.emergencyStopAll(req.authUser!.id);
      res.json(result);
    } catch (e) {
      next(e);
    }
  });

  // Subscriptions & Entitlements
  router.get("/subscriptions/history", async (req: AuthenticatedRequest, res, next) => {
    try {
      const subscriptions = await deps.store.listSubscriptionsByUser(req.authUser!.id);
      const payments = await deps.store.listPaymentsByUser(req.authUser!.id);
      res.json({ subscriptions, payments });
    } catch (e) {
      next(e);
    }
  });

  router.post("/subscriptions/trial", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z.object({ planCode: PlanCodeSchema.default("pro_monthly") }).parse(req.body);
      const sub = await deps.subscriptionService.startThreeDayTrial(
        req.authUser!.id,
        body.planCode
      );
      res.status(201).json({ subscription: sub });
    } catch (e) {
      next(e);
    }
  });

  router.post("/subscriptions/cancel", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({ subscriptionId: z.string().min(1), reason: z.string().max(300).optional() })
        .parse(req.body);
      const sub = await deps.subscriptionService.cancelSubscription(
        req.authUser!.id,
        body.subscriptionId,
        body.reason
      );
      res.json({ subscription: sub });
    } catch (e) {
      next(e);
    }
  });

  router.post("/discounts/preview", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z.object({ code: z.string().min(3), planCode: PlanCodeSchema }).parse(req.body);
      const plan = await deps.store.getPlan(body.planCode);
      if (!plan) {
        res.status(404).json({ error: "Plan not found." });
        return;
      }
      const evaluation = await deps.discountService.evaluateCode(
        body.code,
        req.authUser!.id,
        plan.priceToman
      );
      res.json({
        discountAmountToman: evaluation.discountAmountToman,
        finalAmountToman: evaluation.finalAmountToman,
        campaignName: evaluation.discount.campaignName,
      });
    } catch (e) {
      next(e);
    }
  });

  // Dual-Store Server-Side Receipt Verification (Myket + CafeBazaar)
  const StoreReceiptVerifySchema = z.object({
    store: z.enum(["myket", "cafebazaar"]).default("myket"),
    planCode: PlanCodeSchema,
    sku: z.string().min(1),
    orderId: z.string().min(1),
    purchaseToken: z.string().min(1),
    purchaseTime: z.number().int().nonnegative(),
    signedPayload: z.string().optional(),
    signature: z.string().optional(),
    environment: z.enum(["production", "demo_sandbox"]),
    discountCode: z.string().optional(),
    autoRenew: z.boolean().optional(),
  });

  async function handleStoreVerify(
    req: AuthenticatedRequest,
    res: any,
    next: any,
    forcedStore?: StoreProvider
  ) {
    try {
      const body = StoreReceiptVerifySchema.parse(req.body);
      const storeProvider = forcedStore ?? body.store;
      const result = await deps.subscriptionService.verifyStorePurchaseAndActivate({
        userId: req.authUser!.id,
        planCode: body.planCode as PlanCode,
        storeProvider,
        receipt: {
          sku: body.sku,
          orderId: body.orderId,
          purchaseToken: body.purchaseToken,
          purchaseTime: body.purchaseTime,
          signedPayload: body.signedPayload,
          signature: body.signature,
          environment: body.environment,
        },
        discountCode: body.discountCode,
        autoRenew: body.autoRenew,
      });
      res.status(201).json(result);
    } catch (e) {
      if (e instanceof DuplicateTransactionError) {
        res.status(409).json({ error: e.message });
        return;
      }
      if (e instanceof PaymentVerificationError) {
        res.status(402).json({ error: e.message });
        return;
      }
      next(e);
    }
  }

  router.post("/billing/myket/verify", (req: AuthenticatedRequest, res, next) =>
    handleStoreVerify(req, res, next, "myket")
  );

  router.post("/billing/bazaar/verify", (req: AuthenticatedRequest, res, next) =>
    handleStoreVerify(req, res, next, "cafebazaar")
  );

  router.post("/billing/verify", (req: AuthenticatedRequest, res, next) =>
    handleStoreVerify(req, res, next)
  );

  router.post("/billing/restore", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          store: z.enum(["myket", "cafebazaar"]).default("myket"),
          receipts: z
            .array(
              z.object({
                sku: z.string().min(1),
                orderId: z.string().min(1),
                purchaseToken: z.string().min(1),
                purchaseTime: z.number().int().nonnegative(),
                signedPayload: z.string().optional(),
                signature: z.string().optional(),
                environment: z.enum(["production", "demo_sandbox"]).default("production"),
              })
            )
            .max(20)
            .default([]),
        })
        .parse(req.body || {});
      const restored = await deps.subscriptionService.restoreStorePurchases({
        userId: req.authUser!.id,
        storeProvider: body.store,
        receipts: body.receipts,
      });
      res.json(restored);
    } catch (e) {
      if (e instanceof DuplicateTransactionError) {
        res.status(409).json({ error: e.message });
        return;
      }
      next(e);
    }
  });

  // Server-Verified AdMob Rewarded Ad Bonus AI Credits
  router.post("/ads/reward-challenge", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          adUnitId: z.string().min(3).max(160).default("rewarded_ai_credits"),
        })
        .parse(req.body || {});
      const challenge = await deps.adRewardService.issueChallenge(
        req.authUser!.id,
        body.adUnitId
      );
      res.status(201).json({
        ...challenge,
        nonce: challenge.challengeNonce,
        rewardAiCredits: challenge.creditsPerView,
      });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.post("/ads/reward-claim", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          challengeNonce: z.string().min(16).max(128).optional(),
          nonce: z.string().min(16).max(128).optional(),
          ssvTransactionId: z.string().max(200).optional(),
        })
        .refine((v) => Boolean(v.challengeNonce || v.nonce), {
          message: "challengeNonce is required.",
        })
        .parse(req.body);
      const resolvedNonce = (body.challengeNonce || body.nonce)!;
      const claim = await deps.adRewardService.claimChallenge({
        userId: req.authUser!.id,
        challengeNonce: resolvedNonce,
        ssvTransactionId: body.ssvTransactionId,
      });
      res.json({
        ...claim,
        grantedCredits: claim.creditsGranted,
      });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  // Entitlement-enforced Instagram & AI Actions
  router.post("/entitlements/check-ig-slot", async (req: AuthenticatedRequest, res, next) => {
    try {
      await deps.entitlementService.assertCanAddInstagramAccount(req.authUser!.id);
      res.json({ allowed: true });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  router.post("/entitlements/consume-ai", async (req: AuthenticatedRequest, res, next) => {
    try {
      const used = await deps.entitlementService.assertAndConsumeAiUsage(req.authUser!.id);
      res.json({ allowed: true, monthlyAiUsed: used });
    } catch (e) {
      if (!handleFeatureError(e, res)) next(e);
    }
  });

  // Referrals
  router.post("/referrals/apply", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z.object({ referralCode: z.string().min(4) }).parse(req.body);
      const referral = await deps.referralService.registerReferral(
        req.authUser!.id,
        body.referralCode
      );
      res.status(201).json({ referral });
    } catch (e) {
      next(e);
    }
  });

  router.get("/referrals/mine", async (req: AuthenticatedRequest, res, next) => {
    try {
      const referrals = await deps.store.listReferralsByReferrer(req.authUser!.id);
      res.json({ referralCode: req.authUser!.referralCode, referrals });
    } catch (e) {
      next(e);
    }
  });

  // Support Tickets & Notifications
  router.get("/support/tickets", async (req: AuthenticatedRequest, res, next) => {
    try {
      const tickets = await deps.store.listTickets(req.authUser!.id);
      res.json({ tickets });
    } catch (e) {
      next(e);
    }
  });

  router.post("/support/tickets", async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          subject: z.string().min(2).max(120),
          message: z.string().min(2).max(2000),
        })
        .parse(req.body);
      const ent = await deps.entitlementService.getEffectiveEntitlement(req.authUser!.id);
      const now = new Date();
      const ticket = await deps.store.saveTicket({
        id: "",
        userId: req.authUser!.id,
        subject: body.subject,
        message: body.message,
        priority: ent.supportPriority,
        status: "open",
        createdAt: now,
        updatedAt: now,
      });
      res.status(201).json({ ticket });
    } catch (e) {
      next(e);
    }
  });

  router.get("/notifications", async (req: AuthenticatedRequest, res, next) => {
    try {
      const notifications = await deps.store.listNotifications(req.authUser!.id);
      res.json({ notifications });
    } catch (e) {
      next(e);
    }
  });

  // Primary Admin Routes (Server-Side RBAC Enforced)
  router.get("/admin/overview", adminOnly, async (_req, res, next) => {
    try {
      const report = await deps.analyticsService.generateRevenueReport();
      const webhooks = await deps.store.listWebhookEvents(25);
      res.json({ report, webhooks });
    } catch (e) {
      next(e);
    }
  });

  router.get("/admin/users", adminOnly, async (req, res, next) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q : undefined;
      const users = await deps.store.listUsers(q);
      res.json({ users });
    } catch (e) {
      next(e);
    }
  });

  router.post("/admin/users/:userId/suspend", adminOnly, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z.object({ reason: z.string().min(2).max(300) }).parse(req.body);
      const user = await deps.adminService.suspendUser(req.authUser!, req.params.userId, body.reason);
      res.json({ user });
    } catch (e) {
      next(e);
    }
  });

  router.post("/admin/users/:userId/restore", adminOnly, async (req: AuthenticatedRequest, res, next) => {
    try {
      const user = await deps.adminService.restoreUser(req.authUser!, req.params.userId);
      res.json({ user });
    } catch (e) {
      next(e);
    }
  });

  router.post("/admin/subscriptions/assign", adminOnly, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          userId: z.string().min(1),
          planCode: PlanCodeSchema,
          durationDays: z.number().int().positive().optional(),
        })
        .parse(req.body);
      const subscription = await deps.adminService.assignSubscription(
        req.authUser!,
        body.userId,
        body.planCode,
        body.durationDays
      );
      res.json({ subscription });
    } catch (e) {
      next(e);
    }
  });

  router.patch("/admin/plans/:code", adminOnly, async (req: AuthenticatedRequest, res, next) => {
    try {
      const code = PlanCodeSchema.parse(req.params.code);
      const patch = z
        .object({
          priceToman: z.number().int().nonnegative().optional(),
          durationDays: z.number().int().positive().optional(),
          maxIgAccounts: z.number().int().positive().optional(),
          monthlyAiLimit: z.number().int().positive().optional(),
          dailyAutomationLimit: z.number().int().positive().optional(),
          maxTeamMembers: z.number().int().positive().optional(),
          analyticsTier: z.enum(["basic", "advanced"]).optional(),
          advancedAutomation: z.boolean().optional(),
          contentScheduling: z.boolean().optional(),
          supportPriority: z.enum(["standard", "priority"]).optional(),
          isActive: z.boolean().optional(),
        })
        .parse(req.body);
      const plan = await deps.adminService.updatePlanConfig(req.authUser!, code, patch);
      res.json({ plan });
    } catch (e) {
      next(e);
    }
  });

  router.post("/admin/discounts", adminOnly, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          code: z.string().min(3).max(40),
          discountType: z.enum(["percentage", "fixed"]),
          discountValue: z.number().int().positive(),
          maxUses: z.number().int().positive().default(100),
          oneTimePerUser: z.boolean().default(true),
          campaignName: z.string().min(1).max(100),
          expiresAtIso: z.string(),
        })
        .parse(req.body);
      const created = await deps.discountService.createCode({
        ...body,
        expiresAt: new Date(body.expiresAtIso),
      });
      res.status(201).json({ discount: created });
    } catch (e) {
      next(e);
    }
  });

  router.get("/admin/audit-logs", adminOnly, async (_req, res, next) => {
    try {
      const logs = await deps.store.listAuditLogs(200);
      res.json({ logs });
    } catch (e) {
      next(e);
    }
  });

  router.get("/admin/tickets", adminOnly, async (_req, res, next) => {
    try {
      const tickets = await deps.store.listTickets();
      res.json({ tickets });
    } catch (e) {
      next(e);
    }
  });

  router.post("/admin/tickets/:ticketId/reply", adminOnly, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          reply: z.string().min(2).max(2000),
          status: z.enum(["open", "in_progress", "resolved"]).default("resolved"),
        })
        .parse(req.body);
      const all = await deps.store.listTickets();
      const existing = all.find((t) => t.id === req.params.ticketId);
      if (!existing) {
        res.status(404).json({ error: "Support ticket not found." });
        return;
      }
      const updated = await deps.store.saveTicket({
        ...existing,
        adminReply: body.reply,
        status: body.status,
      });
      res.json({ ticket: updated });
    } catch (e) {
      next(e);
    }
  });

  router.post("/admin/subscriptions/extend", adminOnly, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({ userId: z.string().min(1), extraDays: z.number().int().positive() })
        .parse(req.body);
      const subscription = await deps.adminService.extendSubscription(
        req.authUser!,
        body.userId,
        body.extraDays
      );
      res.json({ subscription });
    } catch (e) {
      next(e);
    }
  });

  router.post("/admin/subscriptions/revoke", adminOnly, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({ userId: z.string().min(1), reason: z.string().min(2).max(300) })
        .parse(req.body);
      const subscription = await deps.adminService.revokeSubscription(
        req.authUser!,
        body.userId,
        body.reason
      );
      res.json({ subscription });
    } catch (e) {
      next(e);
    }
  });

  router.get("/admin/ai-config", adminOnly, async (_req, res, next) => {
    try {
      const config = await deps.geminiService.getRuntimeConfig();
      res.json({ config });
    } catch (e) {
      next(e);
    }
  });

  router.put("/admin/ai-config", adminOnly, async (req: AuthenticatedRequest, res, next) => {
    try {
      const body = z
        .object({
          activeModel: z
            .string()
            .min(3)
            .max(80)
            .regex(/^[a-zA-Z0-9._-]+$/),
          fallbackModel: z
            .string()
            .min(3)
            .max(80)
            .regex(/^[a-zA-Z0-9._-]+$/)
            .optional(),
          allowStreaming: z.boolean().optional(),
          maxMemoryFactsPerUser: z.number().int().min(10).max(200).optional(),
        })
        .parse(req.body || {});
      const current = await deps.geminiService.getRuntimeConfig();
      const updated = {
        ...current,
        activeModel: body.activeModel,
        fallbackModel: body.fallbackModel ?? current.fallbackModel,
        allowStreaming: body.allowStreaming ?? current.allowStreaming,
        maxMemoryFactsPerUser: body.maxMemoryFactsPerUser ?? current.maxMemoryFactsPerUser,
        updatedAt: new Date().toISOString(),
      };
      await deps.store.setSetting("ai_runtime", updated);
      await deps.store.appendAuditLog({
        id: crypto.randomUUID(),
        actorUserId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: "admin.ai_config.update",
        targetType: "ai_runtime",
        targetId: updated.activeModel,
        metadata: updated,
        createdAt: new Date(),
      });
      res.json({ config: updated });
    } catch (e) {
      next(e);
    }
  });

  router.get("/admin/system-health", adminOnly, async (_req, res, next) => {
    try {
      const [users, webhooks, tickets, errorLogs, aiCfg] = await Promise.all([
        deps.store.listUsers(),
        deps.store.listWebhookEvents(50),
        deps.store.listTickets(),
        deps.store.listSystemErrorLogs(25),
        deps.geminiService.getRuntimeConfig(),
      ]);
      res.json({
        storage: deps.storageMode || (deps.config.databaseUrl ? "postgres" : "memory"),
        uptimeSeconds: Math.round(process.uptime()),
        metaOAuthConfigured: Boolean(deps.config.metaAppId && deps.config.metaAppSecret),
        geminiConfigured: Boolean(
          deps.config.geminiApiKey && deps.config.geminiApiKey !== "YOUR_GEMINI_API_KEY"
        ),
        activeGeminiModel: aiCfg.activeModel,
        myketConfigured: Boolean(deps.config.myketRsaPublicKey || deps.config.myketSandboxMode),
        bazaarConfigured: Boolean(deps.config.bazaarRsaPublicKey || deps.config.bazaarSandboxMode),
        totalUsers: users.length,
        openTickets: tickets.filter((t) => t.status !== "resolved").length,
        invalidWebhooks: webhooks.filter((w) => !w.signatureValid).length,
        recentErrorsCount: errorLogs.length,
      });
    } catch (e) {
      next(e);
    }
  });

  router.get("/admin/errors", adminOnly, async (_req, res, next) => {
    try {
      const errors = await deps.store.listSystemErrorLogs(100);
      res.json({ errors });
    } catch (e) {
      next(e);
    }
  });

  router.get("/admin/ai-usage-logs", adminOnly, async (req, res, next) => {
    try {
      const targetUserId =
        typeof req.query.userId === "string" && req.query.userId.trim()
          ? req.query.userId.trim()
          : undefined;
      const limit = Number(req.query.limit || 100);
      const logs = await deps.store.listAiUsageLogs(targetUserId, limit);
      res.json({ logs });
    } catch (e) {
      next(e);
    }
  });

  return router;
}
