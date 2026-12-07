import crypto from "node:crypto";
import { AppConfig } from "../../config/env";
import {
  DirectMessageRecord,
  IgTokenStatus,
  InstagramAccountRecord,
  InstagramCommentRecord,
  InstagramInsightsDto,
  PublicInstagramAccountDto,
} from "../../models/types";
import { DataStore } from "../../store/dataStore";
import { decryptSensitive, encryptSensitive } from "../../utils/crypto";
import { EntitlementService } from "../entitlements/entitlementService";
import { NotificationService } from "../notifications/notificationService";
import { MetaApiError, MetaGraphClient } from "./metaGraphClient";

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function toPublicAccountDto(acc: InstagramAccountRecord, now = new Date()): PublicInstagramAccountDto {
  let tokenStatus: IgTokenStatus = "valid";
  if (acc.status === "disconnected") {
    tokenStatus = "revoked";
  } else if (acc.status === "token_expired") {
    tokenStatus = "expired";
  } else if (acc.tokenExpiresAt) {
    const remainingMs = acc.tokenExpiresAt.getTime() - now.getTime();
    if (remainingMs <= 0) {
      tokenStatus = "expired";
    } else if (remainingMs <= SEVEN_DAYS_MS) {
      tokenStatus = "expiring_soon";
    }
  }

  return {
    id: acc.id,
    igUserId: acc.igUserId,
    username: acc.username,
    displayName: acc.displayName,
    accountType: acc.accountType,
    profilePictureUrl: acc.profilePictureUrl,
    followersCount: acc.followersCount,
    mediaCount: acc.mediaCount,
    connectionMode: acc.connectionMode,
    status: tokenStatus === "expired" ? "token_expired" : acc.status,
    tokenStatus,
    tokenExpiresAt: acc.tokenExpiresAt?.toISOString(),
    permissionsGranted: acc.permissionsGranted,
    lastSyncedAt: acc.lastSyncedAt?.toISOString(),
    lastError: acc.lastError,
  };
}

export function detectCommentSpamHeuristic(text: string): { isSpam: boolean; reason?: string } {
  const lower = text.toLowerCase();
  if (/https?:\/\/|t\.me\/|wa\.me\/|follow me|check my bio|free followers|crypto|forex|بت|شرط بندی|فالو کن|تبلیغ/i.test(lower)) {
    return { isSpam: true, reason: "Promotional link or spam keyword detected" };
  }
  return { isSpam: false };
}

export function classifyMessageHeuristic(text: string): {
  category: DirectMessageRecord["category"];
  intent: DirectMessageRecord["purchaseIntent"];
  importance: DirectMessageRecord["importance"];
} {
  const lower = text.toLowerCase();
  if (/http:\/\/|https:\/\/|free followers|crypto|شرط/.test(lower)) {
    return { category: "spam", intent: "none", importance: "low" };
  }
  if (/قیمت|خرید|سفارش|هزینه|موجود|ارسال|پرداخت|price|buy|order|cost|checkout|link/.test(lower)) {
    return { category: "sales_inquiry", intent: "high", importance: "urgent" };
  }
  if (/پیگیری|مرجوع|کد رهگیری|خراب|مشکل|نرسید|tracking|refund|issue|broken|help/.test(lower)) {
    return { category: "support", intent: "low", importance: "high" };
  }
  if (/ساعت|آدرس|کجا|شرایط|چطور|address|hours|how/.test(lower)) {
    return { category: "faq", intent: "medium", importance: "normal" };
  }
  return { category: "general", intent: "none", importance: "normal" };
}

export class InstagramService {
  constructor(
    private readonly store: DataStore,
    private readonly config: AppConfig,
    private readonly metaClient: MetaGraphClient,
    private readonly entitlementService: EntitlementService,
    private readonly notificationService: NotificationService
  ) {}

  async startOAuth(userId: string, appRedirectUri?: string): Promise<{ authUrl: string; state: string }> {
    await this.entitlementService.assertCanAddInstagramAccount(userId);

    const state = crypto.randomBytes(24).toString("hex");
    await this.store.saveOAuthState({
      state,
      userId,
      appRedirectUri: appRedirectUri || this.config.oauthAppDeepLink,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      used: false,
      createdAt: new Date(),
    });

    const authUrl = this.metaClient.buildAuthorizeUrl(state);
    return { authUrl, state };
  }

  async handleOAuthCallback(params: {
    code?: string;
    state?: string;
    error?: string;
    errorDescription?: string;
  }): Promise<{
    account: PublicInstagramAccountDto;
    appRedirectUri: string;
  }> {
    if (params.error) {
      throw new MetaApiError(
        "PERMISSION_DENIED",
        params.errorDescription || params.error,
        403,
        "دسترسی اینستاگرام توسط کاربر لغو شد.",
        "Instagram authorization was denied or cancelled by user."
      );
    }
    if (!params.state || !params.code) {
      throw new MetaApiError("OAUTH_EXCHANGE_FAILED", "Missing OAuth code or CSRF state.", 400);
    }

    const oauthState = await this.store.consumeOAuthState(params.state);
    if (!oauthState) {
      throw new MetaApiError(
        "OAUTH_EXCHANGE_FAILED",
        "Invalid or expired OAuth state (CSRF validation failed).",
        400,
        "کد امنیتی OAuth نامعتبر یا منقضی شده است. دوباره تلاش کنید.",
        "OAuth CSRF state invalid or expired. Please restart connection."
      );
    }

    await this.entitlementService.assertCanAddInstagramAccount(oauthState.userId);

    const tokenBundle = await this.metaClient.exchangeCodeForLongLivedToken(params.code);
    const profile = await this.metaClient.fetchProfile(tokenBundle.accessToken);

    // Reject Personal accounts with official Business/Creator guidance
    if (profile.accountType === "PERSONAL") {
      throw new MetaApiError(
        "PERSONAL_ACCOUNT_UNSUPPORTED",
        "Personal Instagram accounts are not supported by the official Meta Instagram API. Convert your account to Business or Creator in Instagram Settings.",
        400,
        "حساب‌های شخصی (Personal) توسط API رسمی متا پشتیبانی نمی‌شوند. در اینستاگرام به Settings > Account type and tools بروید و حساب خود را به Business یا Creator تبدیل کنید.",
        "Personal accounts cannot connect via Meta Instagram API. Open Instagram -> Settings -> Account type and tools -> Switch to Professional (Business or Creator)."
      );
    }

    const encryptedToken = encryptSensitive(tokenBundle.accessToken, this.config.encryptionKeyHex);
    const existingList = await this.store.listInstagramAccounts(oauthState.userId);
    const existing = existingList.find((a) => a.igUserId === profile.igUserId);
    const now = new Date();
    const tokenExpiresAt = new Date(now.getTime() + tokenBundle.expiresInSeconds * 1000);

    const saved = await this.store.saveInstagramAccount({
      id: existing?.id || crypto.randomUUID(),
      userId: oauthState.userId,
      igUserId: profile.igUserId,
      username: profile.username.startsWith("@") ? profile.username : `@${profile.username}`,
      displayName: profile.name || profile.username,
      accountType: profile.accountType,
      profilePictureUrl: profile.profilePictureUrl,
      followersCount: profile.followersCount,
      mediaCount: profile.mediaCount,
      connectionMode: "production",
      status: "connected",
      accessTokenEncrypted: encryptedToken,
      tokenExpiresAt,
      permissionsGranted: tokenBundle.permissions,
      lastSyncedAt: now,
      lastError: undefined,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    });

    await this.notificationService.sendNotification({
      userId: oauthState.userId,
      type: "security_alert",
      titleEn: "Instagram Professional Account Connected",
      titleFa: "اتصال رسمی حساب حرفه‌ای اینستاگرام انجام شد",
      bodyEn: `${saved.username} (${saved.accountType}) connected via official Meta OAuth.`,
      bodyFa: `حساب ${saved.username} (${saved.accountType}) با موفقیت از طریق OAuth رسمی متا متصل شد.`,
    });

    return {
      account: toPublicAccountDto(saved, now),
      appRedirectUri: oauthState.appRedirectUri,
    };
  }

  async listAccounts(userId: string): Promise<PublicInstagramAccountDto[]> {
    const accounts = await this.store.listInstagramAccounts(userId);
    return accounts
      .filter((a) => a.status !== "disconnected")
      .map((a) => toPublicAccountDto(a));
  }

  async getOwnedAccountWithToken(
    userId: string,
    accountId: string
  ): Promise<{ account: InstagramAccountRecord; accessToken: string }> {
    const account = await this.getOwnedActiveAccount(userId, accountId);
    const accessToken = this.decryptToken(account);
    return { account, accessToken };
  }

  private async getOwnedActiveAccount(userId: string, accountId: string): Promise<InstagramAccountRecord> {
    const account = await this.store.getInstagramAccount(accountId);
    if (!account || account.userId !== userId || account.status === "disconnected") {
      throw new MetaApiError("PERMISSION_DENIED", "Connected Instagram account not found.", 404);
    }
    return account;
  }

  private decryptToken(account: InstagramAccountRecord): string {
    if (!account.accessTokenEncrypted) {
      throw new MetaApiError("TOKEN_EXPIRED", "No access token stored for this account.", 401);
    }
    return decryptSensitive(account.accessTokenEncrypted, this.config.encryptionKeyHex);
  }

  async refreshAccountToken(userId: string, accountId: string): Promise<PublicInstagramAccountDto> {
    const account = await this.getOwnedActiveAccount(userId, accountId);
    const plainToken = this.decryptToken(account);
    try {
      const bundle = await this.metaClient.refreshLongLivedToken(plainToken);
      const profile = await this.metaClient.fetchProfile(bundle.accessToken);
      const now = new Date();
      const updated = await this.store.saveInstagramAccount({
        ...account,
        username: profile.username.startsWith("@") ? profile.username : `@${profile.username}`,
        displayName: profile.name || profile.username,
        accountType: profile.accountType,
        profilePictureUrl: profile.profilePictureUrl ?? account.profilePictureUrl,
        followersCount: profile.followersCount,
        mediaCount: profile.mediaCount,
        status: "connected",
        accessTokenEncrypted: encryptSensitive(bundle.accessToken, this.config.encryptionKeyHex),
        tokenExpiresAt: new Date(now.getTime() + bundle.expiresInSeconds * 1000),
        lastSyncedAt: now,
        lastError: undefined,
      });
      return toPublicAccountDto(updated, now);
    } catch (e: any) {
      await this.store.saveInstagramAccount({
        ...account,
        status: e instanceof MetaApiError && e.code === "TOKEN_EXPIRED" ? "token_expired" : account.status,
        lastError: e?.message || "Token refresh failed",
      });
      throw e;
    }
  }

  async disconnectAccount(userId: string, accountId: string): Promise<void> {
    const account = await this.getOwnedActiveAccount(userId, accountId);
    // Wipe encrypted token and mark disconnected, freeing entitlement slot
    await this.store.saveInstagramAccount({
      ...account,
      status: "disconnected",
      accessTokenEncrypted: "",
      lastError: undefined,
    });
    await this.store.deleteInstagramAccount(account.id);
    await this.notificationService.sendNotification({
      userId,
      type: "security_alert",
      titleEn: "Instagram Account Disconnected",
      titleFa: "اتصال حساب اینستاگرام قطع شد",
      bodyEn: `${account.username} was disconnected and its encrypted token wiped from the server.`,
      bodyFa: `اتصال ${account.username} قطع شد و توکن رمزنگاری‌شده آن از سرور پاک گردید.`,
    });
  }

  async syncDirectMessages(userId: string, accountId: string): Promise<DirectMessageRecord[]> {
    const account = await this.getOwnedActiveAccount(userId, accountId);
    const token = this.decryptToken(account);

    try {
      const fetched = await this.metaClient.fetchConversations(account.igUserId, token);
      const saved: DirectMessageRecord[] = [];
      for (const m of fetched) {
        const cls = classifyMessageHeuristic(m.text);
        const windowExpiresAt = new Date(m.sentAt.getTime() + TWENTY_FOUR_HOURS_MS);
        const existingList = await this.store.listDirectMessages(userId, account.id);
        const existing = existingList.find((item) => item.externalMessageId === m.externalMessageId);
        const record = await this.store.saveDirectMessage({
          id: existing?.id || crypto.randomUUID(),
          userId,
          accountId: account.id,
          conversationId: m.conversationId,
          externalMessageId: m.externalMessageId,
          senderId: m.senderId,
          senderUsername: m.senderUsername,
          senderName: m.senderName,
          text: m.text,
          isFromPage: m.isFromPage,
          sentAt: m.sentAt,
          windowExpiresAt,
          category: cls.category,
          purchaseIntent: cls.intent,
          importance: cls.importance,
          suggestedReply: existing?.suggestedReply,
          deliveryStatus: existing?.deliveryStatus || (m.isFromPage ? "sent" : "received"),
          deliveryError: existing?.deliveryError,
          createdAt: existing?.createdAt || new Date(),
        });
        saved.push(record);

        if (!m.isFromPage && cls.intent !== "none") {
          await this.store.saveCustomerLead({
            id: `${userId}:${m.senderUsername.toLowerCase()}`,
            userId,
            accountId: account.id,
            igHandle: m.senderUsername,
            displayName: m.senderName,
            segment: cls.intent === "high" ? "interested_buyer" : cls.category === "support" ? "support" : "returning",
            lastIntent: cls.intent,
            lastTopic: cls.category,
            lastMessageSnippet: m.text.slice(0, 120),
            updatedAt: new Date(),
          });
        }
      }

      await this.store.saveInstagramAccount({
        ...account,
        lastSyncedAt: new Date(),
        lastError: undefined,
      });

      return saved;
    } catch (e: any) {
      await this.store.saveInstagramAccount({
        ...account,
        status: e instanceof MetaApiError && e.code === "TOKEN_EXPIRED" ? "token_expired" : account.status,
        lastError: e?.message || "Failed to sync Instagram messages",
      });
      throw e;
    }
  }

  async sendDirectMessageReply(input: {
    userId: string;
    messageId: string;
    replyText: string;
    confirmedByUser: boolean;
    now?: Date;
  }): Promise<DirectMessageRecord> {
    if (!input.confirmedByUser) {
      throw new MetaApiError("GRAPH_API_ERROR", "Explicit user approval is required before sending DM reply.", 400);
    }

    const msg = await this.store.getDirectMessage(input.messageId);
    if (!msg || msg.userId !== input.userId) {
      throw new MetaApiError("PERMISSION_DENIED", "Direct message not found.", 404);
    }

    const now = input.now ?? new Date();
    // Enforce Meta 24-hour messaging window policy
    if (now.getTime() > msg.windowExpiresAt.getTime()) {
      const updatedExpired = await this.store.saveDirectMessage({
        ...msg,
        deliveryStatus: "window_expired",
        deliveryError: "Meta 24-hour messaging window expired; cannot send automated/manual DM reply.",
      });
      await this.store.appendAutomationActivity({
        id: crypto.randomUUID(),
        userId: input.userId,
        igAccountId: msg.accountId,
        actionType: "dm_auto_reply",
        targetHandle: msg.senderUsername,
        summary: "Blocked reply: Meta 24h messaging window expired",
        status: "blocked_policy",
        createdAt: now,
      });
      throw new MetaApiError(
        "POLICY_24H_WINDOW",
        updatedExpired.deliveryError!,
        400,
        "بازه ۲۴ ساعته مجاز متا برای پاسخگویی به این پیام تمام شده است.",
        "Meta 24-hour messaging window has expired for this conversation."
      );
    }

    await this.entitlementService.assertAndConsumeDailyAutomation(input.userId, now);
    const account = await this.getOwnedActiveAccount(input.userId, msg.accountId);
    const token = this.decryptToken(account);

    try {
      const sent = await this.metaClient.sendDirectMessage(account.igUserId, msg.senderId, input.replyText, token);
      const updated = await this.store.saveDirectMessage({
        ...msg,
        deliveryStatus: "sent",
        deliveryError: undefined,
      });

      await this.store.saveDirectMessage({
        id: crypto.randomUUID(),
        userId: input.userId,
        accountId: account.id,
        conversationId: msg.conversationId,
        externalMessageId: sent.messageId || `out_${crypto.randomUUID()}`,
        senderId: account.igUserId,
        senderUsername: account.username,
        senderName: account.displayName,
        text: input.replyText,
        isFromPage: true,
        sentAt: now,
        windowExpiresAt: msg.windowExpiresAt,
        category: msg.category,
        purchaseIntent: "none",
        importance: "normal",
        deliveryStatus: "sent",
        createdAt: now,
      });

      await this.store.appendAutomationActivity({
        id: crypto.randomUUID(),
        userId: input.userId,
        igAccountId: account.id,
        actionType: "dm_auto_reply",
        targetHandle: msg.senderUsername,
        summary: `Replied to ${msg.senderUsername}: "${input.replyText.slice(0, 60)}"`,
        status: "executed",
        createdAt: now,
      });

      return updated;
    } catch (e: any) {
      await this.store.saveDirectMessage({
        ...msg,
        deliveryStatus: "failed",
        deliveryError: e?.message || "Meta DM send failed",
      });
      await this.store.appendAutomationActivity({
        id: crypto.randomUUID(),
        userId: input.userId,
        igAccountId: account.id,
        actionType: "dm_auto_reply",
        targetHandle: msg.senderUsername,
        summary: `Failed DM reply: ${e?.message || "Unknown Meta error"}`,
        status: "failed",
        createdAt: now,
      });
      throw e;
    }
  }

  async handoffDmToHuman(input: {
    userId: string;
    messageId: string;
    handoff: boolean;
    note?: string;
  }): Promise<DirectMessageRecord> {
    const msg = await this.store.getDirectMessage(input.messageId);
    if (!msg || msg.userId !== input.userId) {
      throw new MetaApiError("PERMISSION_DENIED", "Direct message not found.", 404);
    }
    const updated = await this.store.saveDirectMessage({
      ...msg,
      handoffToHuman: input.handoff,
      handoffNote: input.note,
    });
    await this.store.appendAutomationActivity({
      id: crypto.randomUUID(),
      userId: input.userId,
      igAccountId: msg.accountId,
      actionType: "lead_tagged",
      targetHandle: msg.senderUsername,
      summary: input.handoff
        ? `Conversation escalated to human operator (${msg.senderUsername})`
        : `Conversation returned to AI assistant (${msg.senderUsername})`,
      status: "executed",
      createdAt: new Date(),
    });
    return updated;
  }

  async getAccountInsights(
    userId: string,
    accountId: string,
    period: "days_7" | "days_30" = "days_7"
  ): Promise<InstagramInsightsDto> {
    const account = await this.getOwnedActiveAccount(userId, accountId);
    const token = this.decryptToken(account);
    const profile = await this.metaClient.fetchProfile(token);
    const insights = await this.metaClient.fetchAccountInsights(account.igUserId, token, period);

    await this.store.saveInstagramAccount({
      ...account,
      followersCount: profile.followersCount,
      mediaCount: profile.mediaCount,
      lastSyncedAt: new Date(),
    });

    return {
      accountId: account.id,
      igUserId: account.igUserId,
      username: account.username,
      period,
      followersCount: profile.followersCount,
      mediaCount: profile.mediaCount,
      reach: insights.reach,
      profileViews: insights.profileViews,
      accountsEngaged: insights.accountsEngaged,
      totalInteractions: insights.totalInteractions,
      availableMetrics: insights.availableMetrics,
      unavailableReason: insights.unavailableReason,
      topMedia: insights.topMedia,
      fetchedAt: new Date().toISOString(),
    };
  }

  async syncComments(userId: string, accountId: string): Promise<InstagramCommentRecord[]> {
    const account = await this.getOwnedActiveAccount(userId, accountId);
    const token = this.decryptToken(account);
    const fetched = await this.metaClient.fetchComments(account.igUserId, token);

    const existingList = await this.store.listComments(userId, account.id);
    const saved: InstagramCommentRecord[] = [];
    for (const c of fetched) {
      const existing = existingList.find((item) => item.externalCommentId === c.externalCommentId);
      const spam = detectCommentSpamHeuristic(c.text);
      const cls = classifyMessageHeuristic(c.text);
      const record = await this.store.saveComment({
        id: existing?.id || crypto.randomUUID(),
        userId,
        accountId: account.id,
        mediaId: c.mediaId,
        mediaCaption: c.mediaCaption,
        mediaPermalink: c.mediaPermalink,
        externalCommentId: c.externalCommentId,
        authorUsername: c.authorUsername,
        text: c.text,
        commentedAt: c.commentedAt,
        isSpam: existing?.isSpam ?? spam.isSpam,
        spamReason: existing?.spamReason ?? spam.reason,
        isHidden: c.isHidden,
        topic: cls.category,
        purchaseIntent: cls.intent,
        suggestedReply: existing?.suggestedReply,
        replyText: c.ownerReplyText ?? existing?.replyText,
        replyStatus: c.isHidden
          ? "hidden"
          : c.hasOwnerReply
            ? "replied"
            : existing?.replyStatus || "unreplied",
        errorReason: existing?.errorReason,
      });
      saved.push(record);
    }

    await this.store.saveInstagramAccount({
      ...account,
      lastSyncedAt: new Date(),
      lastError: undefined,
    });
    return saved;
  }

  async replyToComment(input: {
    userId: string;
    commentId: string;
    replyText: string;
    confirmedByUser: boolean;
  }): Promise<InstagramCommentRecord> {
    if (!input.confirmedByUser) {
      throw new MetaApiError("GRAPH_API_ERROR", "Explicit approval required before publishing comment reply.", 400);
    }
    const comment = await this.store.getComment(input.commentId);
    if (!comment || comment.userId !== input.userId) {
      throw new MetaApiError("PERMISSION_DENIED", "Comment not found.", 404);
    }

    await this.entitlementService.assertAndConsumeDailyAutomation(input.userId);
    const account = await this.getOwnedActiveAccount(input.userId, comment.accountId);
    const token = this.decryptToken(account);

    try {
      await this.metaClient.replyToComment(comment.externalCommentId, input.replyText, token);
      const updated = await this.store.saveComment({
        ...comment,
        replyText: input.replyText,
        replyStatus: "replied",
        errorReason: undefined,
      });
      await this.store.appendAutomationActivity({
        id: crypto.randomUUID(),
        userId: input.userId,
        igAccountId: account.id,
        actionType: "comment_auto_reply",
        targetHandle: comment.authorUsername,
        summary: `Replied to comment by ${comment.authorUsername}`,
        status: "executed",
        createdAt: new Date(),
      });
      return updated;
    } catch (e: any) {
      await this.store.saveComment({
        ...comment,
        replyStatus: "failed",
        errorReason: e?.message || "Comment reply failed",
      });
      throw e;
    }
  }

  async moderateComment(input: {
    userId: string;
    commentId: string;
    action: "hide" | "unhide" | "delete";
  }): Promise<InstagramCommentRecord> {
    const comment = await this.store.getComment(input.commentId);
    if (!comment || comment.userId !== input.userId) {
      throw new MetaApiError("PERMISSION_DENIED", "Comment not found.", 404);
    }
    const account = await this.getOwnedActiveAccount(input.userId, comment.accountId);
    const token = this.decryptToken(account);
    await this.metaClient.moderateComment(comment.externalCommentId, input.action, token);

    return this.store.saveComment({
      ...comment,
      isHidden: input.action === "hide" ? true : input.action === "unhide" ? false : comment.isHidden,
      replyStatus:
        input.action === "delete"
          ? "deleted"
          : input.action === "hide"
            ? "hidden"
            : "unreplied",
    });
  }

  verifyWebhookSignature(rawBody: Buffer, signatureHeader?: string): boolean {
    if (!this.config.metaAppSecret || !signatureHeader) return false;
    const expected =
      "sha256=" +
      crypto.createHmac("sha256", this.config.metaAppSecret).update(rawBody).digest("hex");
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(signatureHeader, "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async processWebhookPayload(rawBody: Buffer, signatureHeader: string | undefined, payload: any): Promise<number> {
    const valid = this.verifyWebhookSignature(rawBody, signatureHeader);
    if (!valid) {
      await this.store.appendWebhookEvent({
        id: crypto.randomUUID(),
        objectType: String(payload?.object || "unknown"),
        entryId: "invalid_signature",
        eventType: "signature_rejected",
        signatureValid: false,
        summary: "Rejected webhook with invalid X-Hub-Signature-256",
        receivedAt: new Date(),
      });
      throw new MetaApiError("PERMISSION_DENIED", "Invalid Meta X-Hub-Signature-256 header.", 403);
    }

    const entries = Array.isArray(payload?.entry) ? payload.entry : [];
    let processed = 0;
    for (const entry of entries) {
      const igId = String(entry.id || "");
      const account = await this.store.findInstagramAccountByIgUserId(igId);

      // Process messaging events
      const messaging = Array.isArray(entry.messaging) ? entry.messaging : [];
      for (const ev of messaging) {
        const text = ev?.message?.text ? String(ev.message.text) : "";
        const senderId = String(ev?.sender?.id || "");
        if (account && text && senderId !== igId) {
          const cls = classifyMessageHeuristic(text);
          const sentAt = ev.timestamp ? new Date(Number(ev.timestamp)) : new Date();
          await this.store.saveDirectMessage({
            id: crypto.randomUUID(),
            userId: account.userId,
            accountId: account.id,
            conversationId: `conv_${senderId}`,
            externalMessageId: String(ev.message?.mid || crypto.randomUUID()),
            senderId,
            senderUsername: `@ig_${senderId.slice(-6)}`,
            senderName: "Instagram User",
            text,
            isFromPage: false,
            sentAt,
            windowExpiresAt: new Date(sentAt.getTime() + TWENTY_FOUR_HOURS_MS),
            category: cls.category,
            purchaseIntent: cls.intent,
            importance: cls.importance,
            deliveryStatus: "received",
            createdAt: new Date(),
          });
          processed++;
        }
      }

      // Process comment changes
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (const ch of changes) {
        if (account && ch.field === "comments" && ch.value?.text) {
          const text = String(ch.value.text);
          const spam = detectCommentSpamHeuristic(text);
          const cls = classifyMessageHeuristic(text);
          const author = String(ch.value.from?.username || "instagram_user");
          await this.store.saveComment({
            id: crypto.randomUUID(),
            userId: account.userId,
            accountId: account.id,
            mediaId: String(ch.value.media?.id || "unknown_media"),
            externalCommentId: String(ch.value.id || crypto.randomUUID()),
            authorUsername: author.startsWith("@") ? author : `@${author}`,
            text,
            commentedAt: new Date(),
            isSpam: spam.isSpam,
            spamReason: spam.reason,
            isHidden: false,
            topic: cls.category,
            purchaseIntent: cls.intent,
            replyStatus: "unreplied",
          });
          processed++;
        }
      }

      await this.store.appendWebhookEvent({
        id: crypto.randomUUID(),
        objectType: String(payload?.object || "instagram"),
        entryId: igId,
        eventType: messaging.length > 0 ? "messages" : changes.length > 0 ? "comments" : "other",
        signatureValid: true,
        summary: `Processed ${processed} webhook item(s) for IG ${igId}`,
        receivedAt: new Date(),
      });
    }

    return processed;
  }
}
