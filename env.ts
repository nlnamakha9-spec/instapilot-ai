import crypto from "node:crypto";
import dotenv from "dotenv";

dotenv.config();

const SAMPLE_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function resolveEncryptionKeyHex(nodeEnv: string, databaseUrl: string): string {
  const raw = (process.env.ENCRYPTION_KEY || "").trim();
  const isValidHex64 = /^[0-9a-fA-F]{64}$/.test(raw);
  const isSample = raw.toLowerCase() === SAMPLE_ENCRYPTION_KEY;
  if (isValidHex64 && !isSample) {
    return raw.toLowerCase();
  }
  const isPersistentProduction =
    nodeEnv === "production" && databaseUrl.trim().length > 0;
  if (isPersistentProduction) {
    throw new Error(
      "ENCRYPTION_KEY must be set to a unique 64-character hex string in production with PostgreSQL enabled."
    );
  }
  // Dev/test/in-memory ephemeral key (never a hardcoded predictable key)
  return crypto.randomBytes(32).toString("hex");
}

export interface AppConfig {
  nodeEnv: string;
  port: number;
  appMode: "demo" | "production";
  databaseUrl: string;
  encryptionKeyHex: string;
  corsAllowedOrigins: string[];
  primaryAdminEmail: string;
  myketPackageName: string;
  myketClientId: string;
  myketClientSecret: string;
  myketRefreshToken: string;
  myketRsaPublicKey: string;
  myketSandboxMode: boolean;
  // CafeBazaar Developer Billing Verification
  bazaarPackageName: string;
  bazaarClientId: string;
  bazaarClientSecret: string;
  bazaarRefreshToken: string;
  bazaarRsaPublicKey: string;
  bazaarSandboxMode: boolean;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  firebaseProjectId: string;
  // Meta Instagram API & Official Instagram Login OAuth
  metaAppId: string;
  metaAppSecret: string;
  metaRedirectUri: string;
  metaWebhookVerifyToken: string;
  metaGraphVersion: string;
  oauthAppDeepLink: string;
  // Server-side Gemini AI (NEVER exposed to Android APK)
  geminiApiKey: string;
  geminiModel: string;
  geminiFallbackModel: string;
  geminiImageModel: string;
  // Google AdMob Rewarded Ads & SSV
  admobAppId?: string;
  admobRewardCreditsPerView?: number;
  admobRewardDailyLimit?: number;
  admobRewardCooldownSeconds?: number;
  admobSsvRequireSignature?: boolean;
}

export function loadConfig(): AppConfig {
  const nodeEnv = process.env.NODE_ENV || "development";
  const databaseUrl = process.env.DATABASE_URL || "";
  const corsAllowedOrigins = (process.env.CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    nodeEnv,
    port: Number(process.env.PORT || 4000),
    appMode: process.env.APP_MODE === "demo" ? "demo" : "production",
    databaseUrl,
    encryptionKeyHex: resolveEncryptionKeyHex(nodeEnv, databaseUrl),
    corsAllowedOrigins,
    primaryAdminEmail: (process.env.PRIMARY_ADMIN_EMAIL || "mrsintpgoen@gmail.com").toLowerCase(),
    myketPackageName: process.env.MYKET_PACKAGE_NAME || "com.aistudio.instapilot.kpvxqr",
    myketClientId: process.env.MYKET_CLIENT_ID || "",
    myketClientSecret: process.env.MYKET_CLIENT_SECRET || "",
    myketRefreshToken: process.env.MYKET_REFRESH_TOKEN || "",
    myketRsaPublicKey: process.env.MYKET_RSA_PUBLIC_KEY || "",
    myketSandboxMode: process.env.MYKET_SANDBOX_MODE === "true",
    bazaarPackageName:
      process.env.BAZAAR_PACKAGE_NAME ||
      process.env.MYKET_PACKAGE_NAME ||
      "com.aistudio.instapilot.kpvxqr",
    bazaarClientId: process.env.BAZAAR_CLIENT_ID || "",
    bazaarClientSecret: process.env.BAZAAR_CLIENT_SECRET || "",
    bazaarRefreshToken: process.env.BAZAAR_REFRESH_TOKEN || "",
    bazaarRsaPublicKey: process.env.BAZAAR_RSA_PUBLIC_KEY || "",
    bazaarSandboxMode: process.env.BAZAAR_SANDBOX_MODE === "true",
    rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 60_000),
    rateLimitMaxRequests: Number(process.env.RATE_LIMIT_MAX_REQUESTS || 120),
    firebaseProjectId: process.env.FIREBASE_PROJECT_ID || "gen-lang-client-0420746992",
    metaAppId: process.env.META_APP_ID || "",
    metaAppSecret: process.env.META_APP_SECRET || "",
    metaRedirectUri:
      process.env.META_REDIRECT_URI ||
      "https://api.instapilot.example.com/api/v1/instagram/oauth/callback",
    metaWebhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN || "",
    metaGraphVersion: process.env.META_GRAPH_VERSION || "v21.0",
    oauthAppDeepLink: process.env.OAUTH_APP_DEEP_LINK || "instapilot://oauth/instagram",
    geminiApiKey: process.env.GEMINI_API_KEY || "",
    geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
    geminiFallbackModel: process.env.GEMINI_FALLBACK_MODEL || "gemini-2.0-flash",
    geminiImageModel: process.env.GEMINI_IMAGE_MODEL || "imagen-3.0-generate-002",
    admobAppId: process.env.ADMOB_APP_ID || "",
    admobRewardCreditsPerView: Number(process.env.ADMOB_REWARD_CREDITS_PER_VIEW || 15),
    admobRewardDailyLimit: Number(process.env.ADMOB_REWARD_DAILY_LIMIT || 5),
    admobRewardCooldownSeconds: Number(process.env.ADMOB_REWARD_COOLDOWN_SECONDS || 60),
    admobSsvRequireSignature: process.env.ADMOB_SSV_REQUIRE_SIGNATURE === "true",
  };
}
