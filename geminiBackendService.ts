import crypto from "node:crypto";
import { AppConfig } from "../../config/env";
import {
  AiRuntimeConfig,
  AssistantToolId,
  ImportanceLevel,
  MemoryCategory,
  MemoryFactRecord,
  MessageCategory,
  PlannerItemKind,
  PlannerPriority,
  PurchaseIntentLevel,
  SupportedLocale,
} from "../../models/types";
import { DataStore } from "../../store/dataStore";
import { EntitlementService } from "../entitlements/entitlementService";

export type SupportedAiLocale = SupportedLocale;

export interface GeminiAnalysisRequest {
  userId: string;
  messageText: string;
  sourceType: "dm" | "comment" | "manual";
  tone: string;
  language: SupportedAiLocale;
  faqHints?: string[];
}

export interface GeminiAnalysisResult {
  topic: MessageCategory;
  purchaseIntent: PurchaseIntentLevel;
  importance: ImportanceLevel;
  isSpam: boolean;
  spamReason?: string;
  leadSegment: "interested_buyer" | "support" | "vip" | "returning" | "spam";
  suggestedReply: string;
  faqMatched?: string;
  monthlyAiUsed: number;
  monthlyAiLimit: number;
  nearLimitWarning: boolean;
}

export type ContentStudioTask =
  | "caption"
  | "hashtags"
  | "content_topics"
  | "post_idea"
  | "story_ideas"
  | "reels_script"
  | "promo_copy"
  | "rewrite_caption"
  | "shorten_caption"
  | "lengthen_caption"
  | "grammar_fix"
  | "content_strategy"
  | "content_calendar"
  | "performance_analysis"
  | "best_post_time"
  | "growth_tips"
  | "competitor_analysis"
  | "page_audit";

export interface ContentStudioRequest {
  userId: string;
  task: ContentStudioTask;
  topicPrompt: string;
  businessType: string;
  brandPersona: string;
  tone: string;
  language: SupportedAiLocale;
  existingText?: string;
}

export interface ContentStudioResult {
  task: ContentStudioTask;
  title: string;
  primaryText: string;
  hashtags: string[];
  hookOrScript: string;
  calendarItems: Array<{ day: string; format: string; idea: string }>;
  strategyNotes: string;
  monthlyAiUsed: number;
  monthlyAiLimit: number;
  nearLimitWarning: boolean;
}

export interface MultimodalImageInput {
  mimeType: string;
  dataBase64: string;
}

export interface CentralAssistantRequest {
  userId: string;
  prompt: string;
  tool?: AssistantToolId;
  chatLocale: SupportedAiLocale;
  conversationId?: string;
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  memoryEnabled?: boolean;
  tone?: string;
  parameters?: Record<string, string>;
  documentName?: string;
  documentMime?: string;
  documentText?: string;
  image?: MultimodalImageInput;
}

export interface CentralPlannerSuggestion {
  kind: PlannerItemKind;
  priority?: PlannerPriority;
  title: string;
  description: string;
  category: string;
  dayOffset?: number;
}

export interface CentralScriptSection {
  sectionTitle: string;
  dialogueOrVisual: string;
  durationHint: string;
}

export interface CentralStudyCard {
  front: string;
  back: string;
  quizQuestion?: string;
  options?: string[];
  answer?: string;
}

export interface CentralCodeBlock {
  language: string;
  filename?: string;
  code: string;
  explanation: string;
}

export interface CentralAssistantResult {
  conversationId: string;
  detectedIntent: string;
  toolUsed: AssistantToolId;
  replyText: string;
  followUpQuestions: string[];
  plannerItems: CentralPlannerSuggestion[];
  scriptSections: CentralScriptSection[];
  studyCards: CentralStudyCard[];
  codeBlocks: CentralCodeBlock[];
  hashtags: string[];
  memorySuggestion?: {
    key: string;
    value: string;
    category: MemoryCategory;
  };
  modelUsed: string;
  monthlyAiUsed: number;
  monthlyAiLimit: number;
  nearLimitWarning: boolean;
}

export type AiImageStyle =
  | "realistic"
  | "luxury_3d"
  | "minimalist"
  | "social_ad"
  | "illustration"
  | "editorial";

export type AiImageAspectRatio = "1:1" | "9:16" | "4:5" | "16:9";

export interface AiImageGenerationRequest {
  userId: string;
  prompt: string;
  style?: AiImageStyle;
  aspectRatio?: AiImageAspectRatio;
  purpose?: "instagram_post" | "story" | "ad_creative" | "product" | "general";
  language?: SupportedAiLocale;
}

export interface AiImageGenerationResult {
  imageBase64: string;
  mimeType: string;
  modelUsed: string;
  revisedPrompt: string;
  aspectRatio: AiImageAspectRatio;
  style: AiImageStyle;
  monthlyAiUsed: number;
  monthlyAiLimit: number;
  nearLimitWarning: boolean;
}

export interface GeminiGatewayOptions {
  modelOverride?: string;
  image?: MultimodalImageInput;
}

export interface GeminiImageGatewayInput {
  prompt: string;
  aspectRatio: AiImageAspectRatio;
  modelOverride?: string;
}

export interface GeminiImageGatewayOutput {
  imageBase64: string;
  mimeType: string;
  modelUsed: string;
}

export interface GeminiModelGateway {
  generateStructuredJson(prompt: string, options?: GeminiGatewayOptions): Promise<string>;
  generateImage?(input: GeminiImageGatewayInput): Promise<GeminiImageGatewayOutput>;
}

const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);
const MAX_BASE64_LENGTH = 5_800_000; // ~4.2 MB decoded
const MAX_DOCUMENT_CHARS = 60_000;

export function containsSensitiveSecret(text: string): boolean {
  const lower = text.toLowerCase();
  const sensitiveKeywords = [
    "password",
    "passcode",
    "api_key",
    "apikey",
    "secret_key",
    "private_key",
    "access_token",
    "refresh_token",
    "cvv",
    "cvc",
    "pin code",
    "otp",
    "رمز عبور",
    "کد ملی",
    "شماره کارت",
    "رمز کارت",
    "کد تایید",
    "کلید خصوصی",
  ];
  if (sensitiveKeywords.some((kw) => lower.includes(kw))) return true;
  // 16-digit bank card numbers or Bearer/JWT/Google/Meta API tokens
  if (/\b(?:\d[ -]*?){16}\b/.test(text)) return true;
  if (/(AIza[0-9A-Za-z\-_]{20,}|Bearer\s+[A-Za-z0-9\-._~+/]+=*|sk-[A-Za-z0-9]{20,})/i.test(text)) {
    return true;
  }
  return false;
}

export class AssistantValidationError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "AssistantValidationError";
  }
}

export class GeminiUpstreamError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message: string,
    public readonly retryable: boolean = false
  ) {
    super(message);
    this.name = "GeminiUpstreamError";
  }
}

export function parseModelJsonObject(raw: string): Record<string, any> {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  try {
    const direct = JSON.parse(cleaned);
    if (direct && typeof direct === "object") {
      return direct as Record<string, any>;
    }
  } catch {
    // Attempt extracting outermost JSON object if model wrapped JSON with prose
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        const sliced = cleaned.slice(firstBrace, lastBrace + 1);
        const parsed = JSON.parse(sliced);
        if (parsed && typeof parsed === "object") {
          return parsed as Record<string, any>;
        }
      } catch {
        // Fall through to typed error
      }
    }
  }
  throw new GeminiUpstreamError(
    502,
    "GEMINI_INVALID_JSON",
    "Gemini returned malformed JSON output.",
    true
  );
}

export class OfficialGeminiRestGateway implements GeminiModelGateway {
  constructor(
    private readonly config: AppConfig,
    private readonly store?: DataStore
  ) {}

  async resolveActiveModel(): Promise<string> {
    if (this.store) {
      const cfg = (await this.store.getSetting("ai_runtime")) as Partial<AiRuntimeConfig> | null;
      if (cfg?.activeModel && cfg.activeModel.trim()) {
        return cfg.activeModel.trim();
      }
    }
    return this.config.geminiModel || "gemini-2.5-flash";
  }

  async generateStructuredJson(prompt: string, options?: GeminiGatewayOptions): Promise<string> {
    if (!this.config.geminiApiKey || this.config.geminiApiKey === "YOUR_GEMINI_API_KEY") {
      throw new GeminiUpstreamError(
        503,
        "GEMINI_NOT_CONFIGURED",
        "GEMINI_API_KEY is not configured in backend environment variables.",
        false
      );
    }

    const model = options?.modelOverride?.trim() || (await this.resolveActiveModel());
    const parts: Array<Record<string, unknown>> = [{ text: prompt }];
    if (options?.image) {
      parts.push({
        inlineData: {
          mimeType: options.image.mimeType,
          data: options.image.dataBase64,
        },
      });
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(this.config.geminiApiKey)}`;
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: 0.45,
            responseMimeType: "application/json",
          },
        }),
      });
    } catch (err: any) {
      throw new GeminiUpstreamError(
        503,
        "GEMINI_NETWORK_ERROR",
        err?.message || "Failed to reach Gemini API.",
        true
      );
    }

    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const upstreamMsg = json?.error?.message || `Gemini API failed with HTTP ${res.status}`;
      if (res.status === 429) {
        throw new GeminiUpstreamError(429, "GEMINI_RATE_LIMITED", upstreamMsg, true);
      }
      if (res.status === 404) {
        throw new GeminiUpstreamError(503, "GEMINI_MODEL_NOT_FOUND", upstreamMsg, true);
      }
      if (res.status === 401 || res.status === 403) {
        throw new GeminiUpstreamError(503, "GEMINI_AUTH_ERROR", upstreamMsg, false);
      }
      if (res.status === 408 || res.status === 504) {
        throw new GeminiUpstreamError(504, "GEMINI_TIMEOUT", upstreamMsg, true);
      }
      if (res.status >= 500) {
        throw new GeminiUpstreamError(503, "GEMINI_UNAVAILABLE", upstreamMsg, true);
      }
      throw new GeminiUpstreamError(400, "GEMINI_REQUEST_ERROR", upstreamMsg, false);
    }

    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      throw new GeminiUpstreamError(
        502,
        "GEMINI_EMPTY_RESPONSE",
        "Gemini API returned empty content.",
        true
      );
    }
    return String(text);
  }

  async generateImage(input: GeminiImageGatewayInput): Promise<GeminiImageGatewayOutput> {
    if (!this.config.geminiApiKey || this.config.geminiApiKey === "YOUR_GEMINI_API_KEY") {
      throw new GeminiUpstreamError(
        503,
        "GEMINI_NOT_CONFIGURED",
        "GEMINI_API_KEY is not configured in backend environment variables.",
        false
      );
    }

    const primaryModel = input.modelOverride?.trim() || this.config.geminiImageModel || "imagen-3.0-generate-002";
    const apiRatio = input.aspectRatio === "4:5" ? "3:4" : input.aspectRatio;

    if (primaryModel.startsWith("imagen-")) {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        primaryModel
      )}:predict?key=${encodeURIComponent(this.config.geminiApiKey)}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instances: [{ prompt: input.prompt }],
          parameters: {
            sampleCount: 1,
            aspectRatio: apiRatio,
          },
        }),
      });
      const json: any = await res.json().catch(() => ({}));
      if (res.ok) {
        const pred = json?.predictions?.[0];
        const b64 = pred?.bytesBase64Encoded;
        const mime = pred?.mimeType || "image/png";
        if (b64) {
          return { imageBase64: String(b64), mimeType: String(mime), modelUsed: primaryModel };
        }
      }
      // Fallback to Gemini native image generation model if Imagen returns 404/unsupported
      if (res.status !== 404 && res.status !== 400) {
        const msg = json?.error?.message || `Imagen API failed with HTTP ${res.status}`;
        if (res.status === 429) {
          throw new GeminiUpstreamError(429, "GEMINI_RATE_LIMITED", msg, false);
        }
        throw new GeminiUpstreamError(503, "GEMINI_IMAGE_UNAVAILABLE", msg, false);
      }
    }

    const geminiImgModel = primaryModel.startsWith("gemini-") ? primaryModel : "gemini-2.5-flash-image";
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      geminiImgModel
    )}:generateContent?key=${encodeURIComponent(this.config.geminiApiKey)}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: input.prompt }] }],
        generationConfig: {
          responseModalities: ["TEXT", "IMAGE"],
        },
      }),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = json?.error?.message || `Gemini Image API failed with HTTP ${res.status}`;
      if (res.status === 429) {
        throw new GeminiUpstreamError(429, "GEMINI_RATE_LIMITED", msg, false);
      }
      throw new GeminiUpstreamError(res.status >= 500 ? 503 : 400, "GEMINI_IMAGE_UNAVAILABLE", msg, false);
    }
    const parts: any[] = json?.candidates?.[0]?.content?.parts || [];
    const imgPart = parts.find((p) => p?.inlineData?.data);
    if (!imgPart?.inlineData?.data) {
      throw new GeminiUpstreamError(
        502,
        "GEMINI_IMAGE_EMPTY",
        "Gemini Image API did not return image bytes.",
        false
      );
    }
    return {
      imageBase64: String(imgPart.inlineData.data),
      mimeType: String(imgPart.inlineData.mimeType || "image/png"),
      modelUsed: geminiImgModel,
    };
  }
}

function getLocaleDirective(language: SupportedAiLocale): string {
  switch (language) {
    case "fa":
      return "Write output in natural, polished, modern Persian (Farsi).";
    case "zh-CN":
      return "Write output in natural, fluent Simplified Chinese (简体中文).";
    case "hi":
      return "Write output in natural, clear Hindi (हिन्दी).";
    case "es":
      return "Write output in natural, engaging Spanish (Español).";
    case "ar":
      return "Write output in natural, clear Modern Standard Arabic (العربية).";
    case "fr":
      return "Write output in natural, polished French (Français).";
    case "bn":
      return "Write output in natural, fluent Bengali (বাংলা).";
    case "pt":
      return "Write output in natural, engaging Portuguese (Português).";
    case "ru":
      return "Write output in natural, clear Russian (Русский).";
    case "de":
      return "Write output in natural, professional German (Deutsch).";
    default:
      return "Write output in natural, concise, high-converting English.";
  }
}

function heuristicRouteTool(prompt: string, requested?: AssistantToolId): AssistantToolId {
  if (requested && requested !== "auto") return requested;
  const p = prompt.toLowerCase();
  if (/سناریو|فیلمنامه|دیالوگ|پادکست|script|screenplay|tiktok|youtube|reels script/.test(p)) {
    return "scriptwriter";
  }
  if (/برنامه.?ریز|۳۰ روز|30.?day|روال|تایم|مقصد|هدف|plan|schedule|roadmap/.test(p)) {
    return "planner";
  }
  if (/وظیفه|تسک|پروژه|چک.?لیست|task|todo|project|deadline/.test(p)) {
    return "task_manager";
  }
  if (/درس|آزمون|فلش.?کارت|آموزش|معلم|امتحان|quiz|flashcard|tutor|study|learn/.test(p)) {
    return "smart_tutor";
  }
  if (/کسب.?و.?کار|بازاریابی|فروش|مارکتینگ|استارتاپ|business|marketing|sales|pitch/.test(p)) {
    return "business_assistant";
  }
  if (/ترجمه|translate|translation/.test(p)) {
    return "translator";
  }
  if (/کد|برنامه.?نویسی|باگ|دیباگ|کوتلین|پایتون|جاوا|code|debug|kotlin|python|typescript|sql/.test(p)) {
    return "coding_assistant";
  }
  if (/اینستاگرام|هشتگ|کپشن|پیج|instagram|caption|hashtag|reel/.test(p)) {
    return "content_creator";
  }
  return "general_assistant";
}

export class GeminiBackendService {
  constructor(
    private readonly gateway: GeminiModelGateway,
    private readonly entitlementService: EntitlementService,
    private readonly store?: DataStore,
    private readonly config?: AppConfig
  ) {}

  async getRuntimeConfig(): Promise<AiRuntimeConfig> {
    const saved = this.store
      ? ((await this.store.getSetting("ai_runtime")) as Partial<AiRuntimeConfig> | null)
      : null;
    return {
      activeModel: saved?.activeModel || this.config?.geminiModel || "gemini-2.5-flash",
      fallbackModel:
        saved?.fallbackModel || this.config?.geminiFallbackModel || "gemini-2.0-flash",
      allowStreaming: saved?.allowStreaming ?? true,
      maxMemoryFactsPerUser: saved?.maxMemoryFactsPerUser ?? 50,
      updatedAt: saved?.updatedAt || new Date().toISOString(),
    };
  }

  private async generateJsonWithFallback(
    prompt: string,
    options?: Omit<GeminiGatewayOptions, "modelOverride">,
    runtimeConfig?: AiRuntimeConfig
  ): Promise<{ parsed: Record<string, any>; modelUsed: string }> {
    const cfg = runtimeConfig || (await this.getRuntimeConfig());
    const primary = cfg.activeModel;
    const fallback = cfg.fallbackModel;

    try {
      const rawJson = await this.gateway.generateStructuredJson(prompt, {
        ...options,
        modelOverride: primary,
      });
      return { parsed: parseModelJsonObject(rawJson), modelUsed: primary };
    } catch (err) {
      const canRetry =
        fallback &&
        fallback !== primary &&
        (!(err instanceof GeminiUpstreamError) || err.retryable);
      if (!canRetry) {
        throw err;
      }
      const fallbackRaw = await this.gateway.generateStructuredJson(prompt, {
        ...options,
        modelOverride: fallback,
      });
      return { parsed: parseModelJsonObject(fallbackRaw), modelUsed: fallback };
    }
  }

  async analyzeAndSuggestReply(input: GeminiAnalysisRequest): Promise<GeminiAnalysisResult> {
    const used = await this.entitlementService.assertAndConsumeAiUsage(input.userId);
    const ent = await this.entitlementService.getEffectiveEntitlement(input.userId);
    const nearLimitWarning = ent.monthlyAiLimit > 0 && used / ent.monthlyAiLimit >= 0.8;

    const langDirective = getLocaleDirective(input.language);

    const faqContext =
      input.faqHints && input.faqHints.length > 0
        ? `Available FAQ templates:\n${input.faqHints.map((f, i) => `${i + 1}. ${f}`).join("\n")}`
        : "No FAQ templates supplied.";

    const prompt = `
Analyze this Instagram ${input.sourceType} message for InstaPilot AI and return ONLY valid JSON with keys:
- topic: one of ["sales_inquiry","support","order_status","faq","urgent","general","spam"]
- purchaseIntent: one of ["high","medium","low","none"]
- importance: one of ["urgent","high","normal","low"]
- isSpam: boolean
- spamReason: string or null
- leadSegment: one of ["interested_buyer","support","vip","returning","spam"]
- suggestedReply: string (under 65 words, tone: "${input.tone}". ${langDirective})
- faqMatched: string or null

${faqContext}

Incoming message:
"""${input.messageText}"""
`.trim();

    const { parsed } = await this.generateJsonWithFallback(prompt);

    return {
      topic: parsed.topic || "general",
      purchaseIntent: parsed.purchaseIntent || "none",
      importance: parsed.importance || "normal",
      isSpam: Boolean(parsed.isSpam),
      spamReason: parsed.spamReason ? String(parsed.spamReason) : undefined,
      leadSegment: parsed.leadSegment || (parsed.isSpam ? "spam" : "returning"),
      suggestedReply: String(parsed.suggestedReply || ""),
      faqMatched: parsed.faqMatched ? String(parsed.faqMatched) : undefined,
      monthlyAiUsed: used,
      monthlyAiLimit: ent.monthlyAiLimit,
      nearLimitWarning,
    };
  }

  async generateStudioContent(input: ContentStudioRequest): Promise<ContentStudioResult> {
    const used = await this.entitlementService.assertAndConsumeAiUsage(input.userId);
    const ent = await this.entitlementService.getEffectiveEntitlement(input.userId);
    const nearLimitWarning = ent.monthlyAiLimit > 0 && used / ent.monthlyAiLimit >= 0.8;

    const langDirective = getLocaleDirective(input.language);
    const integrityDirective =
      input.task === "competitor_analysis" || input.task === "page_audit" || input.task === "performance_analysis"
        ? "CRITICAL ACCURACY RULE: Analyze ONLY real metrics and facts provided in the prompt. NEVER invent or fabricate follower counts, reach, revenue, or competitor statistics that were not provided. Clearly state when external competitor live metrics require manual input."
        : "";

    const prompt = `
You are InstaPilot Content Studio AI for an Instagram creator/business account.
Task type: ${input.task}
Business type: "${input.businessType}"
Brand persona / style: "${input.brandPersona}"
Tone: "${input.tone}"
Language directive: ${langDirective}
${integrityDirective}

Return ONLY valid JSON with these exact keys:
- title: short descriptive title
- primaryText: the main generated Instagram caption / story sequence / competitor strategy / page audit / promo copy / rewritten caption / core answer (non-empty)
- hashtags: array of 5 to 12 relevant Instagram hashtags (each starting with #)
- hookOrScript: 3-second opening hook or full step-by-step Reels/Story video script (or empty string if not applicable)
- calendarItems: array of objects { "day": string, "format": "Reels" | "Carousel" | "Post" | "Story", "idea": string } (up to 7 items for content_calendar, story_ideas, or strategy)
- strategyNotes: concise actionable marketing tip tailored to this brand

User brief / topic:
"""${input.topicPrompt}"""
${input.existingText ? `Existing caption/draft to rewrite:\n"""${input.existingText}"""` : ""}
`.trim();

    const { parsed } = await this.generateJsonWithFallback(prompt);

    return {
      task: input.task,
      title: String(parsed.title || "AI Studio Output"),
      primaryText: String(parsed.primaryText || ""),
      hashtags: Array.isArray(parsed.hashtags) ? parsed.hashtags.map(String) : [],
      hookOrScript: String(parsed.hookOrScript || ""),
      calendarItems: Array.isArray(parsed.calendarItems)
        ? parsed.calendarItems.map((it: any) => ({
            day: String(it?.day || ""),
            format: String(it?.format || "Post"),
            idea: String(it?.idea || ""),
          }))
        : [],
      strategyNotes: String(parsed.strategyNotes || ""),
      monthlyAiUsed: used,
      monthlyAiLimit: ent.monthlyAiLimit,
      nearLimitWarning,
    };
  }

  async generateAiImage(input: AiImageGenerationRequest): Promise<AiImageGenerationResult> {
    const cleanPrompt = input.prompt.trim();
    if (cleanPrompt.length < 3) {
      throw new AssistantValidationError(
        "EMPTY_IMAGE_PROMPT",
        "Image generation prompt must be at least 3 characters."
      );
    }
    if (!this.gateway.generateImage) {
      throw new Error("Image generation gateway is not configured on this server.");
    }

    const style: AiImageStyle = input.style || "realistic";
    const aspectRatio: AiImageAspectRatio = input.aspectRatio || "1:1";
    const purpose = input.purpose || "instagram_post";

    const used = await this.entitlementService.assertAndConsumeAiUsage(input.userId);
    const ent = await this.entitlementService.getEffectiveEntitlement(input.userId);
    const nearLimitWarning = ent.monthlyAiLimit > 0 && used / ent.monthlyAiLimit >= 0.8;

    const styleGuide: Record<AiImageStyle, string> = {
      realistic: "photorealistic studio photography, crisp natural lighting, sharp focus",
      luxury_3d: "luxury 3D render, dramatic studio lighting, sleek obsidian and amethyst accents",
      minimalist: "clean minimalist modern graphic design, balanced negative space, crisp composition",
      social_ad: "high-converting social media promotional banner, vibrant product focus, clean typography-safe area",
      illustration: "refined digital editorial illustration, rich shading, cohesive color palette",
      editorial: "high-fashion magazine editorial aesthetic, cinematic framing",
    };
    const purposeHint =
      purpose === "story"
        ? "vertical Instagram Story composition"
        : purpose === "ad_creative"
        ? "eye-catching Instagram advertising visual"
        : purpose === "product"
        ? "commercial product showcase"
        : "polished Instagram visual";

    const finalPrompt = `${cleanPrompt}. Style: ${styleGuide[style]}. Composition: ${purposeHint}, aspect ratio ${aspectRatio}, high resolution, no watermark.`;
    const generated = await this.gateway.generateImage({
      prompt: finalPrompt,
      aspectRatio,
    });

    return {
      imageBase64: generated.imageBase64,
      mimeType: generated.mimeType,
      modelUsed: generated.modelUsed,
      revisedPrompt: finalPrompt,
      aspectRatio,
      style,
      monthlyAiUsed: used,
      monthlyAiLimit: ent.monthlyAiLimit,
      nearLimitWarning,
    };
  }

  /**
   * Central Multi-Tool Smart AI Assistant:
   * Handles all 12 tools, auto intent detection, multi-turn history, memory injection,
   * image OCR/vision, document analysis, and structured outputs (planner, scripts, study cards, code).
   */
  async runCentralAssistant(input: CentralAssistantRequest): Promise<CentralAssistantResult> {
    const cleanPrompt = input.prompt.trim();
    if (!cleanPrompt && !input.image && !input.documentText) {
      throw new AssistantValidationError(
        "EMPTY_REQUEST",
        "Prompt, file text, or image is required."
      );
    }

    if (input.image) {
      const normalizedMime = input.image.mimeType.toLowerCase();
      if (!ALLOWED_IMAGE_MIMES.has(normalizedMime)) {
        throw new AssistantValidationError(
          "UNSUPPORTED_IMAGE_FORMAT",
          "Only JPEG, PNG, and WEBP images are supported."
        );
      }
      if (!input.image.dataBase64 || input.image.dataBase64.length > MAX_BASE64_LENGTH) {
        throw new AssistantValidationError(
          "IMAGE_TOO_LARGE",
          "Image exceeds maximum allowed size (4 MB)."
        );
      }
    }

    if (input.documentText && input.documentText.length > MAX_DOCUMENT_CHARS) {
      throw new AssistantValidationError(
        "FILE_TOO_LARGE",
        "Extracted document text exceeds maximum 60,000 characters."
      );
    }

    // Consume quota AFTER validation passes
    const used = await this.entitlementService.assertAndConsumeAiUsage(input.userId);
    const ent = await this.entitlementService.getEffectiveEntitlement(input.userId);
    const nearLimitWarning = ent.monthlyAiLimit > 0 && used / ent.monthlyAiLimit >= 0.8;
    const runtimeCfg = await this.getRuntimeConfig();

    const effectiveTool: AssistantToolId = input.image
      ? "image_analyzer"
      : input.documentText && (!input.tool || input.tool === "auto")
      ? "file_analyzer"
      : heuristicRouteTool(cleanPrompt, input.tool);

    let activeMemories: MemoryFactRecord[] = [];
    if (input.memoryEnabled !== false && this.store) {
      activeMemories = (await this.store.listMemoryFacts(input.userId))
        .filter((m) => m.isActive && !containsSensitiveSecret(m.value))
        .slice(0, 15);
    }

    let persistedConvId = input.conversationId;
    let historyTurns = input.history ?? [];
    if (this.store) {
      if (persistedConvId) {
        const existingConv = await this.store.getAssistantConversation(persistedConvId);
        if (!existingConv || existingConv.userId !== input.userId) {
          persistedConvId = undefined;
        } else if (historyTurns.length === 0) {
          const prevMsgs = await this.store.listAssistantMessages(persistedConvId, input.userId);
          historyTurns = prevMsgs.slice(-10).map((m) => ({ role: m.role, text: m.text }));
        }
      }
      if (!persistedConvId) {
        const conv = await this.store.saveAssistantConversation({
          id: crypto.randomUUID(),
          userId: input.userId,
          title: cleanPrompt.slice(0, 64) || input.documentName || "AI Conversation",
          lastTool: effectiveTool,
          chatLocale: input.chatLocale,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        persistedConvId = conv.id;
      }
    } else if (!persistedConvId) {
      persistedConvId = crypto.randomUUID();
    }

    const langDirective = getLocaleDirective(input.chatLocale);
    const memoryContext =
      activeMemories.length > 0
        ? `User Smart Personal Memory (use subtly only when relevant):\n${activeMemories
            .map((m) => `- [${m.category}] ${m.key}: ${m.value}`)
            .join("\n")}`
        : "No saved user memories active.";

    const historyContext =
      historyTurns.length > 0
        ? `Recent Conversation History:\n${historyTurns
            .slice(-10)
            .map((h) => `${h.role.toUpperCase()}: ${h.text}`)
            .join("\n")}`
        : "First turn in this conversation.";

    const paramsContext =
      input.parameters && Object.keys(input.parameters).length > 0
        ? `Tool Parameters: ${JSON.stringify(input.parameters)}`
        : "";

    const documentContext = input.documentText
      ? `Attached Document (${input.documentName || "document"} / ${input.documentMime || "text"}):\n"""${input.documentText.slice(
          0,
          24000
        )}"""`
      : "";

    const prompt = `
You are InstaPilot AI — an All-in-One Smart Personal & Business AI Assistant ("یک دستیار هوشمند برای تمام کارهای تو").
Selected / Suggested Tool Mode: "${effectiveTool}".
Language Directive: ${langDirective}
${input.tone ? `Preferred Tone: "${input.tone}"` : ""}
${paramsContext}

Available Specialized Capabilities:
- general_assistant: everyday questions, drafting, brainstorming, problem solving
- scriptwriter: Reels, YouTube, TikTok, Short Film, Story, Theater Play, Dialogue, Ad, Podcast, Educational scripts with hook, scene breakdown, dialogue & CTA
- content_creator: captions, hashtags, titles, articles, ad copy, product descriptions, content calendar
- planner / task_manager: daily/weekly/monthly schedules, goals, projects, executable tasks with deadlines & reminders
- smart_tutor: step-by-step lessons, study plans, flashcards, quizzes with answers, language learning
- business_assistant: business ideas, marketing & sales plans, market analysis, customer communication, business plan
- translator: accurate natural translation preserving tone and domain context
- file_analyzer: concise executive summary, key takeaways, action items & Q&A from documents
- image_analyzer: OCR text extraction, scene/object analysis, document reading & actionable suggestions
- coding_assistant: clean code generation, debugging, refactoring, architecture explanation
- social_media: Instagram growth, Reels strategy, engagement hooks & workflow

${memoryContext}

${historyContext}

${documentContext}

User Request:
"""${cleanPrompt || "Analyze the attached media/document thoroughly."}"""

Return ONLY valid JSON with these exact keys (use empty arrays [] or null when not needed):
{
  "detectedIntent": "short_snake_case_intent",
  "toolUsed": one of ["general_assistant","scriptwriter","content_creator","planner","task_manager","smart_tutor","business_assistant","translator","file_analyzer","image_analyzer","coding_assistant","social_media"],
  "replyText": "Rich, accurate, well-structured response strictly in the requested language",
  "followUpQuestions": ["up to 3 clarifying or next-step questions"],
  "plannerItems": [{"kind":"daily|weekly|monthly|goal|task|project","priority":"high|medium|low","title":"string","description":"string","category":"string","dayOffset":0}],
  "scriptSections": [{"sectionTitle":"string","dialogueOrVisual":"string","durationHint":"0-3s"}],
  "studyCards": [{"front":"string","back":"string","quizQuestion":"optional","options":["A","B"],"answer":"optional"}],
  "codeBlocks": [{"language":"kotlin","filename":"optional","code":"string","explanation":"string"}],
  "hashtags": ["#optional"],
  "memorySuggestion": {"key":"short_label","value":"helpful non-sensitive preference or goal","category":"preference|goal|style|context"} or null
}

Important Safety Rule:
- NEVER suggest storing passwords, national IDs, bank cards, OTPs, or secret tokens in memorySuggestion.
- If the request asks for a multi-day plan (e.g., 30-day plan, study plan, project roadmap), populate plannerItems with actionable items so the user can save them in 1 tap.
`.trim();

    const { parsed, modelUsed } = await this.generateJsonWithFallback(
      prompt,
      { image: input.image },
      runtimeCfg
    );

    const toolUsed: AssistantToolId =
      typeof parsed.toolUsed === "string" ? (parsed.toolUsed as AssistantToolId) : effectiveTool;
    const detectedIntent = String(parsed.detectedIntent || toolUsed);
    const replyText = String(parsed.replyText || "");

    const followUpQuestions: string[] = Array.isArray(parsed.followUpQuestions)
      ? parsed.followUpQuestions.map(String).slice(0, 4)
      : [];

    const plannerItems: CentralPlannerSuggestion[] = Array.isArray(parsed.plannerItems)
      ? parsed.plannerItems
          .filter((it: any) => it?.title)
          .slice(0, 35)
          .map((it: any) => ({
            kind: (["daily", "weekly", "monthly", "goal", "task", "project"].includes(it.kind)
              ? it.kind
              : "task") as PlannerItemKind,
            priority: (["high", "medium", "low"].includes(it.priority)
              ? it.priority
              : "medium") as PlannerPriority,
            title: String(it.title).slice(0, 180),
            description: String(it.description || ""),
            category: String(it.category || "assistant"),
            dayOffset: typeof it.dayOffset === "number" ? it.dayOffset : undefined,
          }))
      : [];

    const scriptSections: CentralScriptSection[] = Array.isArray(parsed.scriptSections)
      ? parsed.scriptSections.slice(0, 15).map((s: any) => ({
          sectionTitle: String(s?.sectionTitle || "Scene"),
          dialogueOrVisual: String(s?.dialogueOrVisual || ""),
          durationHint: String(s?.durationHint || ""),
        }))
      : [];

    const studyCards: CentralStudyCard[] = Array.isArray(parsed.studyCards)
      ? parsed.studyCards.slice(0, 15).map((c: any) => ({
          front: String(c?.front || ""),
          back: String(c?.back || ""),
          quizQuestion: c?.quizQuestion ? String(c.quizQuestion) : undefined,
          options: Array.isArray(c?.options) ? c.options.map(String) : undefined,
          answer: c?.answer ? String(c.answer) : undefined,
        }))
      : [];

    const codeBlocks: CentralCodeBlock[] = Array.isArray(parsed.codeBlocks)
      ? parsed.codeBlocks.slice(0, 8).map((b: any) => ({
          language: String(b?.language || "text"),
          filename: b?.filename ? String(b.filename) : undefined,
          code: String(b?.code || ""),
          explanation: String(b?.explanation || ""),
        }))
      : [];

    const hashtags: string[] = Array.isArray(parsed.hashtags)
      ? parsed.hashtags.map(String).slice(0, 20)
      : [];

    let memorySuggestion: CentralAssistantResult["memorySuggestion"];
    if (
      input.memoryEnabled !== false &&
      parsed.memorySuggestion?.key &&
      parsed.memorySuggestion?.value &&
      !containsSensitiveSecret(
        `${parsed.memorySuggestion.key} ${parsed.memorySuggestion.value}`
      )
    ) {
      const cat = ["preference", "goal", "style", "context"].includes(
        parsed.memorySuggestion.category
      )
        ? (parsed.memorySuggestion.category as MemoryCategory)
        : "preference";
      memorySuggestion = {
        key: String(parsed.memorySuggestion.key).slice(0, 100),
        value: String(parsed.memorySuggestion.value).slice(0, 500),
        category: cat,
      };
    }

    if (this.store && persistedConvId) {
      const now = new Date();
      await this.store.saveAssistantConversation({
        id: persistedConvId,
        userId: input.userId,
        title: cleanPrompt.slice(0, 64) || input.documentName || "AI Conversation",
        lastTool: toolUsed,
        chatLocale: input.chatLocale,
        createdAt: now,
        updatedAt: now,
      });
      await this.store.saveAssistantMessage({
        id: crypto.randomUUID(),
        conversationId: persistedConvId,
        userId: input.userId,
        role: "user",
        text: cleanPrompt || `[Attachment: ${input.documentName || "Image"}]`,
        toolUsed,
        detectedIntent,
        createdAt: now,
      });
      await this.store.saveAssistantMessage({
        id: crypto.randomUUID(),
        conversationId: persistedConvId,
        userId: input.userId,
        role: "assistant",
        text: replyText,
        toolUsed,
        detectedIntent,
        structuredPayloadJson: {
          followUpQuestions,
          plannerItems,
          scriptSections,
          studyCards,
          codeBlocks,
          hashtags,
          memorySuggestion,
        },
        createdAt: new Date(now.getTime() + 1),
      });
    }

    return {
      conversationId: persistedConvId!,
      detectedIntent,
      toolUsed,
      replyText,
      followUpQuestions,
      plannerItems,
      scriptSections,
      studyCards,
      codeBlocks,
      hashtags,
      memorySuggestion,
      modelUsed,
      monthlyAiUsed: used,
      monthlyAiLimit: ent.monthlyAiLimit,
      nearLimitWarning,
    };
  }
}
