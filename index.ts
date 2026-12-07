import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import express from "express";
import * as admin from "firebase-admin";
import helmet from "helmet";
import { loadConfig } from "./config/env";
import { createAuthMiddleware } from "./middleware/auth";
import { createRateLimiter } from "./middleware/rateLimit";
import { AdminService } from "./modules/admin/adminService";
import { AdRewardService } from "./modules/ads/adRewardService";
import { GeminiBackendService, OfficialGeminiRestGateway } from "./modules/ai/geminiBackendService";
import { AnalyticsService } from "./modules/analytics/analyticsService";
import { AutomationService } from "./modules/automation/automationService";
import { OfficialCafeBazaarVerifier } from "./modules/billing/cafebazaarVerifier";
import { OfficialMyketVerifier } from "./modules/billing/myketVerifier";
import { DiscountService } from "./modules/discounts/discountService";
import { EntitlementService } from "./modules/entitlements/entitlementService";
import { InstagramService } from "./modules/instagram/instagramService";
import { OfficialMetaGraphClient } from "./modules/instagram/metaGraphClient";
import { NotificationService } from "./modules/notifications/notificationService";
import { ContentPublishingService } from "./modules/publishing/contentPublishingService";
import { ReferralService } from "./modules/referrals/referralService";
import { SchedulerService } from "./modules/scheduler/schedulerService";
import { SubscriptionService } from "./modules/subscriptions/subscriptionService";
import { buildApiRouter, createPublicHealthHandler } from "./routes/apiRouter";
import { DataStore, InMemoryDataStore } from "./store/dataStore";
import { PostgresDataStore } from "./store/postgresStore";

const config = loadConfig();

const rawFirebaseSa = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "").trim();
if (rawFirebaseSa) {
  const jsonText = rawFirebaseSa.startsWith("{")
    ? rawFirebaseSa
    : fs.readFileSync(path.resolve(rawFirebaseSa), "utf8");
  const serviceAccount = JSON.parse(jsonText);
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    projectId: config.firebaseProjectId,
  });
} else if (admin.apps.length === 0) {
  admin.initializeApp({ projectId: config.firebaseProjectId });
}

const usePostgres = Boolean(config.databaseUrl && config.databaseUrl.trim().length > 0);
const pgStore = usePostgres ? new PostgresDataStore(config.databaseUrl) : null;
const store: DataStore = pgStore ?? new InMemoryDataStore();

const entitlementService = new EntitlementService(store);
const discountService = new DiscountService(store);
const referralService = new ReferralService(store);
const notificationService = new NotificationService(store);
const myketVerifier = new OfficialMyketVerifier(config);
const bazaarVerifier = new OfficialCafeBazaarVerifier(config);
const subscriptionService = new SubscriptionService(
  store,
  config,
  myketVerifier,
  discountService,
  referralService,
  notificationService,
  bazaarVerifier
);
const analyticsService = new AnalyticsService(store);
const adminService = new AdminService(
  store,
  config.primaryAdminEmail,
  subscriptionService,
  notificationService
);
const metaGraphClient = new OfficialMetaGraphClient(config);
const instagramService = new InstagramService(
  store,
  config,
  metaGraphClient,
  entitlementService,
  notificationService
);
const geminiGateway = new OfficialGeminiRestGateway(config, store);
const geminiService = new GeminiBackendService(geminiGateway, entitlementService, store, config);
const automationService = new AutomationService(
  store,
  entitlementService,
  notificationService
);
const contentPublishingService = new ContentPublishingService(
  store,
  metaGraphClient,
  instagramService,
  entitlementService,
  notificationService
);
const adRewardService = new AdRewardService(store, config, entitlementService);
const schedulerService = new SchedulerService(contentPublishingService, subscriptionService);

const app = express();
app.use(helmet());
app.use(
  config.corsAllowedOrigins.length > 0
    ? cors({ origin: config.corsAllowedOrigins })
    : cors()
);
app.use(
  express.json({
    limit: "8mb",
    verify: (req, _res, buf) => {
      // Preserve raw buffer for Meta Webhook X-Hub-Signature-256 HMAC validation
      (req as any).rawBody = buf;
    },
  })
);
app.use(createRateLimiter(config.rateLimitWindowMs, config.rateLimitMaxRequests));

const authMiddleware = createAuthMiddleware(store, config, referralService);
app.get(
  "/api/v1/health",
  createPublicHealthHandler({
    config,
    geminiService,
    storageMode: usePostgres ? "postgres" : "memory",
  })
);
app.use(
  "/api/v1",
  buildApiRouter({
    config,
    store,
    authMiddleware,
    entitlementService,
    subscriptionService,
    discountService,
    referralService,
    analyticsService,
    adminService,
    notificationService,
    instagramService,
    geminiService,
    automationService,
    contentPublishingService,
    adRewardService,
    storageMode: usePostgres ? "postgres" : "memory",
  })
);

app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    // Never log raw secrets or access tokens
    res.status(400).json({ error: err.message || "Unexpected backend error" });
  }
);

async function bootstrap() {
  if (pgStore) {
    await pgStore.init();
    console.log("PostgreSQL schema migrations and commercial seed verified.");
  } else {
    console.warn("DATABASE_URL is empty; running with ephemeral InMemoryDataStore (dev/test mode only).");
  }

  if (config.nodeEnv === "production") {
    if (config.myketSandboxMode || config.bazaarSandboxMode) {
      console.warn(
        "SECURITY WARNING: MYKET_SANDBOX_MODE or BAZAAR_SANDBOX_MODE is enabled while NODE_ENV=production. Disable before live launch."
      );
    }
    if (!config.geminiApiKey || config.geminiApiKey === "YOUR_GEMINI_API_KEY") {
      console.warn("CONFIG WARNING: GEMINI_API_KEY is not configured; AI endpoints will return 503.");
    }
    if (!config.metaAppId || config.metaAppId === "YOUR_META_INSTAGRAM_APP_ID" || !config.metaAppSecret) {
      console.warn("CONFIG WARNING: Meta OAuth credentials are not configured; Instagram OAuth will return 503.");
    }
  }

  schedulerService.start();
  const server = app.listen(config.port, () => {
    console.log(`InstaPilot AI commercial backend listening on port ${config.port}`);
  });

  const shutdown = async () => {
    schedulerService.stop();
    server.close();
    if (pgStore) {
      await pgStore.close();
    }
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error("Failed to start InstaPilot backend:", err);
    process.exit(1);
  });
}

export { app, schedulerService, contentPublishingService };
