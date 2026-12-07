import { AppConfig } from "../../config/env";
import { IgAccountType } from "../../models/types";

export class MetaApiError extends Error {
  constructor(
    public readonly code:
      | "META_NOT_CONFIGURED"
      | "OAUTH_EXCHANGE_FAILED"
      | "PERSONAL_ACCOUNT_UNSUPPORTED"
      | "TOKEN_EXPIRED"
      | "RATE_LIMITED"
      | "PERMISSION_DENIED"
      | "POLICY_24H_WINDOW"
      | "GRAPH_API_ERROR",
    message: string,
    public readonly httpStatus = 400,
    public readonly guidanceFa?: string,
    public readonly guidanceEn?: string
  ) {
    super(message);
    this.name = "MetaApiError";
  }
}

export interface MetaTokenBundle {
  accessToken: string;
  tokenType: string;
  expiresInSeconds: number;
  permissions: string[];
}

export interface MetaProfile {
  igUserId: string;
  username: string;
  name: string;
  accountType: IgAccountType;
  profilePictureUrl?: string;
  followersCount: number;
  mediaCount: number;
}

export interface MetaConversationMessage {
  externalMessageId: string;
  conversationId: string;
  senderId: string;
  senderUsername: string;
  senderName: string;
  text: string;
  sentAt: Date;
  isFromPage: boolean;
}

export interface MetaPostComment {
  externalCommentId: string;
  mediaId: string;
  mediaCaption?: string;
  mediaPermalink?: string;
  authorUsername: string;
  text: string;
  commentedAt: Date;
  isHidden: boolean;
  hasOwnerReply: boolean;
  ownerReplyText?: string;
}

export interface MetaGraphClient {
  buildAuthorizeUrl(state: string): string;
  exchangeCodeForLongLivedToken(code: string): Promise<MetaTokenBundle>;
  refreshLongLivedToken(accessToken: string): Promise<MetaTokenBundle>;
  fetchProfile(accessToken: string): Promise<MetaProfile>;
  fetchConversations(igUserId: string, accessToken: string): Promise<MetaConversationMessage[]>;
  sendDirectMessage(
    igUserId: string,
    recipientId: string,
    text: string,
    accessToken: string
  ): Promise<{ messageId: string }>;
  fetchComments(igUserId: string, accessToken: string): Promise<MetaPostComment[]>;
  replyToComment(commentId: string, text: string, accessToken: string): Promise<{ commentId: string }>;
  moderateComment(
    commentId: string,
    action: "hide" | "unhide" | "delete",
    accessToken: string
  ): Promise<void>;
  createMediaContainer(params: {
    igUserId: string;
    accessToken: string;
    mediaType: "IMAGE" | "VIDEO" | "REELS";
    mediaUrl: string;
    caption: string;
    coverUrl?: string;
    shareToFeed?: boolean;
  }): Promise<{ containerId: string }>;
  getContainerStatus(
    containerId: string,
    accessToken: string
  ): Promise<{ statusCode: "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED"; status?: string }>;
  publishMediaContainer(
    igUserId: string,
    containerId: string,
    accessToken: string
  ): Promise<{ mediaId: string; permalink?: string }>;
  fetchAccountInsights(
    igUserId: string,
    accessToken: string,
    period: "days_7" | "days_30"
  ): Promise<{
    reach?: number;
    profileViews?: number;
    accountsEngaged?: number;
    totalInteractions?: number;
    availableMetrics: string[];
    unavailableReason?: string;
    topMedia: Array<{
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
    }>;
  }>;
}

export const OFFICIAL_INSTAGRAM_SCOPES = [
  "instagram_business_basic",
  "instagram_business_manage_messages",
  "instagram_business_manage_comments",
  "instagram_business_content_publish",
] as const;

export class OfficialMetaGraphClient implements MetaGraphClient {
  constructor(private readonly config: AppConfig) {}

  private assertConfigured(): void {
    if (!this.config.metaAppId || !this.config.metaAppSecret || !this.config.metaRedirectUri) {
      throw new MetaApiError(
        "META_NOT_CONFIGURED",
        "Meta App ID, App Secret, and Redirect URI must be configured in backend environment variables.",
        503,
        "شناسه اپلیکیشن متا (META_APP_ID)، App Secret و Redirect URI باید در تنظیمات سرور ثبت شوند.",
        "Configure META_APP_ID, META_APP_SECRET, and META_REDIRECT_URI on the backend server."
      );
    }
  }

  buildAuthorizeUrl(state: string): string {
    this.assertConfigured();
    const params = new URLSearchParams({
      enable_fb_login: "0",
      force_authentication: "1",
      client_id: this.config.metaAppId,
      redirect_uri: this.config.metaRedirectUri,
      response_type: "code",
      scope: OFFICIAL_INSTAGRAM_SCOPES.join(","),
      state,
    });
    return `https://www.instagram.com/oauth/authorize?${params.toString()}`;
  }

  private mapMetaGraphError(status: number, body: any): MetaApiError {
    const err = body?.error;
    const msg = err?.message || body?.error_message || `Meta Graph API error (${status})`;
    const code = Number(err?.code || 0);
    if (code === 190 || status === 401) {
      return new MetaApiError(
        "TOKEN_EXPIRED",
        msg,
        401,
        "توکن دسترسی اینستاگرام منقضی یا لغو شده است. لطفاً توکن را تمدید یا حساب را دوباره متصل کنید.",
        "Instagram access token expired or revoked. Refresh token or reconnect via Meta OAuth."
      );
    }
    if (code === 4 || code === 17 || code === 32 || status === 429) {
      return new MetaApiError(
        "RATE_LIMITED",
        msg,
        429,
        "سقف مجاز درخواست‌های ساعتی متا پر شده است. کمی بعد دوباره تلاش کنید.",
        "Meta API hourly rate limit reached. Retry after cooldown."
      );
    }
    if (code === 10 || code === 200 || code === 230) {
      return new MetaApiError(
        "PERMISSION_DENIED",
        msg,
        403,
        "مجوز رسمی متا برای این عملیات صادر نشده یا کاربر دسترسی را لغو کرده است.",
        "Official Meta permission missing or revoked by the Instagram account."
      );
    }
    if (code === 10900 || /24.?hour|window/i.test(msg)) {
      return new MetaApiError(
        "POLICY_24H_WINDOW",
        msg,
        400,
        "پنجره مجاز ۲۴ ساعته پاسخگویی متا برای این مکالمه بسته شده است.",
        "Meta 24-hour customer messaging window has closed for this conversation."
      );
    }
    return new MetaApiError("GRAPH_API_ERROR", msg, status >= 400 ? status : 400);
  }

  async exchangeCodeForLongLivedToken(code: string): Promise<MetaTokenBundle> {
    this.assertConfigured();
    const form = new URLSearchParams({
      client_id: this.config.metaAppId,
      client_secret: this.config.metaAppSecret,
      grant_type: "authorization_code",
      redirect_uri: this.config.metaRedirectUri,
      code,
    });

    const shortRes = await fetch("https://api.instagram.com/oauth/access_token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const shortJson: any = await shortRes.json().catch(() => ({}));
    if (!shortRes.ok || !shortJson.access_token) {
      throw new MetaApiError(
        "OAUTH_EXCHANGE_FAILED",
        shortJson?.error_message || shortJson?.error?.message || "Failed to exchange authorization code.",
        400,
        "تبادل کد OAuth با توکن متا ناموفق بود. تنظیمات Redirect URI و App Secret را بررسی کنید.",
        "Failed to exchange Instagram OAuth code. Verify META_REDIRECT_URI and META_APP_SECRET."
      );
    }

    const shortToken = String(shortJson.access_token);
    const permissions = Array.isArray(shortJson.permissions)
      ? shortJson.permissions.map(String)
      : [...OFFICIAL_INSTAGRAM_SCOPES];

    // Exchange for 60-day long-lived token
    const longUrl = new URL("https://graph.instagram.com/access_token");
    longUrl.searchParams.set("grant_type", "ig_exchange_token");
    longUrl.searchParams.set("client_secret", this.config.metaAppSecret);
    longUrl.searchParams.set("access_token", shortToken);

    const longRes = await fetch(longUrl.toString());
    const longJson: any = await longRes.json().catch(() => ({}));
    if (!longRes.ok || !longJson.access_token) {
      return {
        accessToken: shortToken,
        tokenType: "bearer",
        expiresInSeconds: 3600,
        permissions,
      };
    }

    return {
      accessToken: String(longJson.access_token),
      tokenType: String(longJson.token_type || "bearer"),
      expiresInSeconds: Number(longJson.expires_in || 5184000),
      permissions,
    };
  }

  async refreshLongLivedToken(accessToken: string): Promise<MetaTokenBundle> {
    const refreshUrl = new URL("https://graph.instagram.com/refresh_access_token");
    refreshUrl.searchParams.set("grant_type", "ig_refresh_token");
    refreshUrl.searchParams.set("access_token", accessToken);

    const res = await fetch(refreshUrl.toString());
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || !json.access_token) {
      throw this.mapMetaGraphError(res.status, json);
    }
    return {
      accessToken: String(json.access_token),
      tokenType: String(json.token_type || "bearer"),
      expiresInSeconds: Number(json.expires_in || 5184000),
      permissions: [...OFFICIAL_INSTAGRAM_SCOPES],
    };
  }

  async fetchProfile(accessToken: string): Promise<MetaProfile> {
    const url = new URL(`https://graph.instagram.com/${this.config.metaGraphVersion}/me`);
    url.searchParams.set(
      "fields",
      "id,user_id,username,name,account_type,profile_picture_url,followers_count,media_count"
    );
    url.searchParams.set("access_token", accessToken);

    const res = await fetch(url.toString());
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || (!json.user_id && !json.id)) {
      throw this.mapMetaGraphError(res.status, json);
    }

    const rawType = String(json.account_type || "PERSONAL").toUpperCase();
    const accountType: IgAccountType =
      rawType === "BUSINESS"
        ? "BUSINESS"
        : rawType === "MEDIA_CREATOR"
          ? "MEDIA_CREATOR"
          : rawType === "CREATOR"
            ? "CREATOR"
            : "PERSONAL";

    return {
      igUserId: String(json.user_id || json.id),
      username: String(json.username || ""),
      name: String(json.name || json.username || ""),
      accountType,
      profilePictureUrl: json.profile_picture_url ? String(json.profile_picture_url) : undefined,
      followersCount: Number(json.followers_count || 0),
      mediaCount: Number(json.media_count || 0),
    };
  }

  async fetchConversations(igUserId: string, accessToken: string): Promise<MetaConversationMessage[]> {
    const url = new URL(`https://graph.instagram.com/${this.config.metaGraphVersion}/${igUserId}/conversations`);
    url.searchParams.set("platform", "instagram");
    url.searchParams.set(
      "fields",
      "id,updated_time,participants,messages.limit(20){id,from,to,message,created_time}"
    );
    url.searchParams.set("access_token", accessToken);

    const res = await fetch(url.toString());
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw this.mapMetaGraphError(res.status, json);
    }

    const out: MetaConversationMessage[] = [];
    const conversations = Array.isArray(json.data) ? json.data : [];
    for (const conv of conversations) {
      const convId = String(conv.id || "");
      const msgs = Array.isArray(conv.messages?.data) ? conv.messages.data : [];
      for (const m of msgs) {
        const fromId = String(m.from?.id || "");
        const fromUsername = String(m.from?.username || "instagram_user");
        const fromName = String(m.from?.name || fromUsername);
        const text = String(m.message || "").trim();
        if (!text) continue;
        out.push({
          externalMessageId: String(m.id),
          conversationId: convId,
          senderId: fromId,
          senderUsername: fromUsername.startsWith("@") ? fromUsername : `@${fromUsername}`,
          senderName: fromName,
          text,
          sentAt: m.created_time ? new Date(m.created_time) : new Date(),
          isFromPage: fromId === igUserId,
        });
      }
    }
    return out;
  }

  async sendDirectMessage(
    igUserId: string,
    recipientId: string,
    text: string,
    accessToken: string
  ): Promise<{ messageId: string }> {
    const url = `https://graph.instagram.com/${this.config.metaGraphVersion}/${igUserId}/messages`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        recipient: { id: recipientId },
        message: { text },
      }),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw this.mapMetaGraphError(res.status, json);
    }
    return { messageId: String(json.message_id || json.id || "") };
  }

  async fetchComments(igUserId: string, accessToken: string): Promise<MetaPostComment[]> {
    const url = new URL(`https://graph.instagram.com/${this.config.metaGraphVersion}/${igUserId}/media`);
    url.searchParams.set(
      "fields",
      "id,caption,permalink,timestamp,comments.limit(30){id,text,username,timestamp,hidden,replies{id,text,username,timestamp}}"
    );
    url.searchParams.set("limit", "15");
    url.searchParams.set("access_token", accessToken);

    const res = await fetch(url.toString());
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw this.mapMetaGraphError(res.status, json);
    }

    const out: MetaPostComment[] = [];
    const mediaList = Array.isArray(json.data) ? json.data : [];
    for (const media of mediaList) {
      const comments = Array.isArray(media.comments?.data) ? media.comments.data : [];
      for (const c of comments) {
        const replies = Array.isArray(c.replies?.data) ? c.replies.data : [];
        const firstReply = replies[0];
        const rawAuthor = String(c.username || "instagram_user");
        out.push({
          externalCommentId: String(c.id),
          mediaId: String(media.id),
          mediaCaption: media.caption ? String(media.caption).slice(0, 120) : undefined,
          mediaPermalink: media.permalink ? String(media.permalink) : undefined,
          authorUsername: rawAuthor.startsWith("@") ? rawAuthor : `@${rawAuthor}`,
          text: String(c.text || ""),
          commentedAt: c.timestamp ? new Date(c.timestamp) : new Date(),
          isHidden: Boolean(c.hidden),
          hasOwnerReply: replies.length > 0,
          ownerReplyText: firstReply?.text ? String(firstReply.text) : undefined,
        });
      }
    }
    return out;
  }

  async replyToComment(commentId: string, text: string, accessToken: string): Promise<{ commentId: string }> {
    const url = new URL(`https://graph.instagram.com/${this.config.metaGraphVersion}/${commentId}/replies`);
    url.searchParams.set("message", text);
    url.searchParams.set("access_token", accessToken);

    const res = await fetch(url.toString(), { method: "POST" });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw this.mapMetaGraphError(res.status, json);
    }
    return { commentId: String(json.id || "") };
  }

  async moderateComment(
    commentId: string,
    action: "hide" | "unhide" | "delete",
    accessToken: string
  ): Promise<void> {
    if (action === "delete") {
      const url = new URL(`https://graph.instagram.com/${this.config.metaGraphVersion}/${commentId}`);
      url.searchParams.set("access_token", accessToken);
      const res = await fetch(url.toString(), { method: "DELETE" });
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw this.mapMetaGraphError(res.status, json);
      }
      return;
    }

    const url = new URL(`https://graph.instagram.com/${this.config.metaGraphVersion}/${commentId}`);
    url.searchParams.set("hide", action === "hide" ? "true" : "false");
    url.searchParams.set("access_token", accessToken);
    const res = await fetch(url.toString(), { method: "POST" });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw this.mapMetaGraphError(res.status, json);
    }
  }

  async createMediaContainer(params: {
    igUserId: string;
    accessToken: string;
    mediaType: "IMAGE" | "VIDEO" | "REELS";
    mediaUrl: string;
    caption: string;
    coverUrl?: string;
    shareToFeed?: boolean;
  }): Promise<{ containerId: string }> {
    const url = `https://graph.instagram.com/${this.config.metaGraphVersion}/${params.igUserId}/media`;
    const body: Record<string, unknown> = {
      caption: params.caption,
    };
    if (params.mediaType === "IMAGE") {
      body.image_url = params.mediaUrl;
    } else if (params.mediaType === "REELS") {
      body.media_type = "REELS";
      body.video_url = params.mediaUrl;
      body.share_to_feed = params.shareToFeed ?? true;
      if (params.coverUrl) body.cover_url = params.coverUrl;
    } else {
      body.media_type = "VIDEO";
      body.video_url = params.mediaUrl;
      if (params.coverUrl) body.thumb_offset = 0;
    }

    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.accessToken}`,
      },
      body: JSON.stringify(body),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || !json.id) {
      throw this.mapMetaGraphError(res.status, json);
    }
    return { containerId: String(json.id) };
  }

  async getContainerStatus(
    containerId: string,
    accessToken: string
  ): Promise<{ statusCode: "EXPIRED" | "ERROR" | "FINISHED" | "IN_PROGRESS" | "PUBLISHED"; status?: string }> {
    const url = new URL(`https://graph.instagram.com/${this.config.metaGraphVersion}/${containerId}`);
    url.searchParams.set("fields", "status_code,status");
    url.searchParams.set("access_token", accessToken);
    const res = await fetch(url.toString());
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw this.mapMetaGraphError(res.status, json);
    }
    const codeRaw = String(json.status_code || "FINISHED").toUpperCase();
    const statusCode =
      codeRaw === "EXPIRED" ||
      codeRaw === "ERROR" ||
      codeRaw === "FINISHED" ||
      codeRaw === "IN_PROGRESS" ||
      codeRaw === "PUBLISHED"
        ? codeRaw
        : "IN_PROGRESS";
    return {
      statusCode,
      status: json.status ? String(json.status) : undefined,
    };
  }

  async publishMediaContainer(
    igUserId: string,
    containerId: string,
    accessToken: string
  ): Promise<{ mediaId: string; permalink?: string }> {
    const publishUrl = `https://graph.instagram.com/${this.config.metaGraphVersion}/${igUserId}/media_publish`;
    const res = await fetch(publishUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ creation_id: containerId }),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || !json.id) {
      throw this.mapMetaGraphError(res.status, json);
    }

    const mediaId = String(json.id);
    let permalink: string | undefined;
    try {
      const pUrl = new URL(`https://graph.instagram.com/${this.config.metaGraphVersion}/${mediaId}`);
      pUrl.searchParams.set("fields", "permalink");
      pUrl.searchParams.set("access_token", accessToken);
      const pRes = await fetch(pUrl.toString());
      const pJson: any = await pRes.json().catch(() => ({}));
      if (pRes.ok && pJson.permalink) {
        permalink = String(pJson.permalink);
      }
    } catch {
      // Permalink fetch is best-effort
    }

    return { mediaId, permalink };
  }

  async fetchAccountInsights(
    igUserId: string,
    accessToken: string,
    period: "days_7" | "days_30"
  ): Promise<{
    reach?: number;
    profileViews?: number;
    accountsEngaged?: number;
    totalInteractions?: number;
    availableMetrics: string[];
    unavailableReason?: string;
    topMedia: Array<{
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
    }>;
  }> {
    const nowSec = Math.floor(Date.now() / 1000);
    const days = period === "days_7" ? 7 : 30;
    const sinceSec = nowSec - days * 86400;

    let reach: number | undefined;
    let profileViews: number | undefined;
    let accountsEngaged: number | undefined;
    let totalInteractions: number | undefined;
    const availableMetrics: string[] = [];
    let unavailableReason: string | undefined;

    try {
      const insUrl = new URL(`https://graph.instagram.com/${this.config.metaGraphVersion}/${igUserId}/insights`);
      insUrl.searchParams.set("metric", "reach,profile_views,accounts_engaged,total_interactions");
      insUrl.searchParams.set("period", "day");
      insUrl.searchParams.set("metric_type", "total_value");
      insUrl.searchParams.set("since", String(sinceSec));
      insUrl.searchParams.set("until", String(nowSec));
      insUrl.searchParams.set("access_token", accessToken);

      const insRes = await fetch(insUrl.toString());
      const insJson: any = await insRes.json().catch(() => ({}));
      if (insRes.ok && Array.isArray(insJson.data)) {
        for (const item of insJson.data) {
          const name = String(item.name || "");
          const val =
            typeof item.total_value?.value === "number"
              ? item.total_value.value
              : Array.isArray(item.values)
                ? item.values.reduce((acc: number, v: any) => acc + Number(v.value || 0), 0)
                : undefined;
          if (typeof val === "number") {
            availableMetrics.push(name);
            if (name === "reach") reach = val;
            if (name === "profile_views") profileViews = val;
            if (name === "accounts_engaged") accountsEngaged = val;
            if (name === "total_interactions") totalInteractions = val;
          }
        }
      } else {
        unavailableReason =
          insJson?.error?.message ||
          "Account-level Insights unavailable (may require instagram_manage_insights or >=100 followers).";
      }
    } catch (e: any) {
      unavailableReason = e?.message || "Failed to fetch Meta account insights.";
    }

    const mediaUrl = new URL(`https://graph.instagram.com/${this.config.metaGraphVersion}/${igUserId}/media`);
    mediaUrl.searchParams.set(
      "fields",
      "id,caption,media_type,media_product_type,like_count,comments_count,timestamp,permalink,thumbnail_url,media_url"
    );
    mediaUrl.searchParams.set("limit", "10");
    mediaUrl.searchParams.set("access_token", accessToken);

    const mediaRes = await fetch(mediaUrl.toString());
    const mediaJson: any = await mediaRes.json().catch(() => ({}));
    if (!mediaRes.ok && unavailableReason) {
      throw this.mapMetaGraphError(mediaRes.status, mediaJson);
    }

    const topMedia = (Array.isArray(mediaJson.data) ? mediaJson.data : []).map((m: any) => ({
      mediaId: String(m.id),
      mediaType: String(m.media_type || "IMAGE"),
      mediaProductType: m.media_product_type ? String(m.media_product_type) : undefined,
      caption: m.caption ? String(m.caption).slice(0, 140) : undefined,
      permalink: m.permalink ? String(m.permalink) : undefined,
      thumbnailUrl: m.thumbnail_url ? String(m.thumbnail_url) : m.media_url ? String(m.media_url) : undefined,
      timestamp: m.timestamp ? String(m.timestamp) : new Date().toISOString(),
      likeCount: Number(m.like_count || 0),
      commentsCount: Number(m.comments_count || 0),
    }));

    return {
      reach,
      profileViews,
      accountsEngaged,
      totalInteractions,
      availableMetrics,
      unavailableReason,
      topMedia,
    };
  }
}
