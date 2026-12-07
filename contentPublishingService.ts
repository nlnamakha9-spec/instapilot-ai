import crypto from "node:crypto";
import { PublishMediaType, ScheduledPostRecord } from "../../models/types";
import { DataStore } from "../../store/dataStore";
import { EntitlementService } from "../entitlements/entitlementService";
import { InstagramService } from "../instagram/instagramService";
import { MetaApiError, MetaGraphClient } from "../instagram/metaGraphClient";
import { NotificationService } from "../notifications/notificationService";

export class ContentPublishingService {
  constructor(
    private readonly store: DataStore,
    private readonly metaClient: MetaGraphClient,
    private readonly instagramService: InstagramService,
    private readonly entitlementService: EntitlementService,
    private readonly notificationService: NotificationService
  ) {}

  private validatePostPayload(input: {
    caption: string;
    mediaUrl: string;
    mediaType: PublishMediaType;
    scheduledAt?: Date;
  }): void {
    if (input.caption.trim().length === 0 || input.caption.length > 2200) {
      throw new MetaApiError(
        "GRAPH_API_ERROR",
        "Caption must be between 1 and 2200 characters.",
        400,
        "کپشن باید بین ۱ تا ۲۲۰۰ کاراکتر باشد.",
        "Instagram captions must be between 1 and 2200 characters."
      );
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(input.mediaUrl);
    } catch {
      throw new MetaApiError(
        "GRAPH_API_ERROR",
        "Valid HTTPS media URL is required by the official Meta Container API.",
        400,
        "آدرس اینترنتی معتبر HTTPS برای فایل تصویر یا ویدیو (Reels) الزامی است.",
        "A valid public HTTPS media URL is required for Meta Instagram publishing."
      );
    }
    if (parsedUrl.protocol !== "https:") {
      throw new MetaApiError(
        "GRAPH_API_ERROR",
        "Meta Container API requires an HTTPS media URL.",
        400
      );
    }
    if (input.scheduledAt && Number.isNaN(input.scheduledAt.getTime())) {
      throw new MetaApiError("GRAPH_API_ERROR", "Invalid scheduled timestamp.", 400);
    }
  }

  async createPost(input: {
    userId: string;
    accountId: string;
    mediaType: PublishMediaType;
    caption: string;
    mediaUrl: string;
    coverUrl?: string;
    shareToFeed?: boolean;
    mode: "draft" | "schedule" | "publish_now";
    scheduledAt?: Date;
    timezone?: string;
  }): Promise<ScheduledPostRecord> {
    this.validatePostPayload(input);

    if (input.mode === "schedule") {
      await this.entitlementService.assertFeatureAccess(input.userId, "content_scheduling");
      if (!input.scheduledAt || input.scheduledAt.getTime() <= Date.now() - 60_000) {
        throw new MetaApiError(
          "GRAPH_API_ERROR",
          "Scheduled time must be in the future.",
          400,
          "زمان‌بندی انتشار باید در آینده باشد.",
          "Scheduled publish time must be in the future."
        );
      }
    }

    const { account } = await this.instagramService.getOwnedAccountWithToken(
      input.userId,
      input.accountId
    );
    const now = new Date();
    const record = await this.store.saveScheduledPost({
      id: crypto.randomUUID(),
      userId: input.userId,
      accountId: account.id,
      accountHandle: account.username,
      mediaType: input.mediaType,
      caption: input.caption.trim(),
      mediaUrl: input.mediaUrl.trim(),
      coverUrl: input.coverUrl?.trim() || undefined,
      shareToFeed: input.shareToFeed ?? true,
      scheduledAt: input.mode === "schedule" ? input.scheduledAt : undefined,
      timezone: input.timezone?.trim() || "UTC",
      status: input.mode === "schedule" ? "scheduled" : "draft",
      retryCount: 0,
      createdAt: now,
      updatedAt: now,
    });

    if (input.mode === "publish_now") {
      return this.publishPostNow(input.userId, record.id);
    }

    if (input.mode === "schedule") {
      await this.store.appendAutomationActivity({
        id: crypto.randomUUID(),
        userId: input.userId,
        igAccountId: account.id,
        actionType: "scheduled_task",
        targetHandle: account.username,
        summary: `Scheduled ${record.mediaType} for ${record.scheduledAt?.toISOString()}`,
        status: "executed",
        createdAt: now,
      });
    }

    return record;
  }

  async updatePost(
    userId: string,
    postId: string,
    patch: {
      caption?: string;
      mediaUrl?: string;
      mediaType?: PublishMediaType;
      scheduledAt?: Date;
      timezone?: string;
      shareToFeed?: boolean;
    }
  ): Promise<ScheduledPostRecord> {
    const existing = await this.store.getScheduledPost(postId);
    if (!existing || existing.userId !== userId) {
      throw new MetaApiError("PERMISSION_DENIED", "Post not found.", 404);
    }
    if (existing.status === "published" || existing.status === "publishing") {
      throw new MetaApiError("GRAPH_API_ERROR", "Cannot edit a published post.", 400);
    }

    const merged = {
      ...existing,
      caption: patch.caption !== undefined ? patch.caption.trim() : existing.caption,
      mediaUrl: patch.mediaUrl !== undefined ? patch.mediaUrl.trim() : existing.mediaUrl,
      mediaType: patch.mediaType ?? existing.mediaType,
      scheduledAt: patch.scheduledAt !== undefined ? patch.scheduledAt : existing.scheduledAt,
      timezone: patch.timezone !== undefined ? patch.timezone.trim() || "UTC" : existing.timezone || "UTC",
      shareToFeed: patch.shareToFeed ?? existing.shareToFeed,
      status: patch.scheduledAt ? ("scheduled" as const) : existing.status,
    };

    if (merged.status === "scheduled") {
      await this.entitlementService.assertFeatureAccess(userId, "content_scheduling");
    }
    this.validatePostPayload(merged);
    return this.store.saveScheduledPost(merged);
  }

  async deletePost(userId: string, postId: string): Promise<void> {
    const existing = await this.store.getScheduledPost(postId);
    if (!existing || existing.userId !== userId) {
      throw new MetaApiError("PERMISSION_DENIED", "Post not found.", 404);
    }
    if (existing.status === "publishing") {
      throw new MetaApiError("GRAPH_API_ERROR", "Cannot delete a post while publishing is in progress.", 400);
    }
    if (existing.status === "published") {
      throw new MetaApiError(
        "GRAPH_API_ERROR",
        "Published posts remain in publish history and must be deleted from Instagram directly.",
        400
      );
    }
    await this.store.deleteScheduledPost(postId);
  }

  async cancelPost(userId: string, postId: string): Promise<ScheduledPostRecord> {
    const existing = await this.store.getScheduledPost(postId);
    if (!existing || existing.userId !== userId) {
      throw new MetaApiError("PERMISSION_DENIED", "Post not found.", 404);
    }
    if (existing.status === "published") {
      throw new MetaApiError("GRAPH_API_ERROR", "Already published posts cannot be cancelled.", 400);
    }
    return this.store.saveScheduledPost({
      ...existing,
      status: "cancelled",
    });
  }

  async retryPost(userId: string, postId: string): Promise<ScheduledPostRecord> {
    const existing = await this.store.getScheduledPost(postId);
    if (!existing || existing.userId !== userId) {
      throw new MetaApiError("PERMISSION_DENIED", "Post not found.", 404);
    }
    if (existing.status !== "failed" && existing.status !== "draft") {
      throw new MetaApiError("GRAPH_API_ERROR", "Only failed or draft posts can be retried.", 400);
    }
    return this.publishPostNow(userId, postId);
  }

  async publishPostNow(userId: string, postId: string): Promise<ScheduledPostRecord> {
    const post = await this.store.getScheduledPost(postId);
    if (!post || post.userId !== userId) {
      throw new MetaApiError("PERMISSION_DENIED", "Post not found.", 404);
    }
    if (post.status === "published") {
      return post;
    }

    await this.entitlementService.assertAndConsumeDailyAutomation(userId);
    const { account, accessToken } = await this.instagramService.getOwnedAccountWithToken(
      userId,
      post.accountId
    );

    const inProgress = await this.store.saveScheduledPost({
      ...post,
      status: "publishing",
      errorReason: undefined,
    });

    try {
      const { containerId } = await this.metaClient.createMediaContainer({
        igUserId: account.igUserId,
        accessToken,
        mediaType: post.mediaType,
        mediaUrl: post.mediaUrl,
        caption: post.caption,
        coverUrl: post.coverUrl,
        shareToFeed: post.shareToFeed,
      });

      const statusCheck = await this.metaClient.getContainerStatus(containerId, accessToken);
      if (statusCheck.statusCode === "ERROR" || statusCheck.statusCode === "EXPIRED") {
        throw new MetaApiError(
          "GRAPH_API_ERROR",
          statusCheck.status || `Instagram media container ${statusCheck.statusCode}.`,
          400
        );
      }

      const published = await this.metaClient.publishMediaContainer(
        account.igUserId,
        containerId,
        accessToken
      );

      const now = new Date();
      const done = await this.store.saveScheduledPost({
        ...inProgress,
        status: "published",
        externalContainerId: containerId,
        externalMediaId: published.mediaId,
        permalink: published.permalink,
        publishedAt: now,
        errorReason: undefined,
      });

      await this.store.appendAutomationActivity({
        id: crypto.randomUUID(),
        userId,
        igAccountId: account.id,
        actionType: "scheduled_task",
        targetHandle: account.username,
        summary: `Published ${done.mediaType} to ${account.username}`,
        status: "executed",
        createdAt: now,
      });

      await this.notificationService.sendNotification({
        userId,
        type: "content_published",
        titleEn: "Instagram Post Published",
        titleFa: "محتوای اینستاگرام منتشر شد",
        bodyEn: `${done.mediaType} was published to ${account.username}.`,
        bodyFa: `پست/ریلز (${done.mediaType}) در پیج ${account.username} با موفقیت منتشر شد.`,
      });

      return done;
    } catch (e: any) {
      const failed = await this.store.saveScheduledPost({
        ...inProgress,
        status: "failed",
        retryCount: inProgress.retryCount + 1,
        errorReason: e?.message || "Meta media publishing failed.",
      });

      await this.store.appendAutomationActivity({
        id: crypto.randomUUID(),
        userId,
        igAccountId: account.id,
        actionType: "scheduled_task",
        targetHandle: account.username,
        summary: `Publish failed: ${failed.errorReason}`,
        status: "failed",
        createdAt: new Date(),
      });

      await this.store.appendSystemErrorLog({
        id: crypto.randomUUID(),
        source: "content_publishing",
        severity: "error",
        message: failed.errorReason || "Meta media publishing failed.",
        userId,
        metadata: { postId: failed.id, mediaType: failed.mediaType },
        createdAt: new Date(),
      });

      await this.notificationService.sendNotification({
        userId,
        type: "publish_error",
        titleEn: "Instagram Publish Failed",
        titleFa: "خطا در انتشار محتوای اینستاگرام",
        bodyEn: `${failed.mediaType} failed for ${account.username}: ${failed.errorReason}`,
        bodyFa: `انتشار ${failed.mediaType} در پیج ${account.username} ناموفق بود.`,
      });

      throw e;
    }
  }

  async processDueScheduledPosts(now = new Date()): Promise<{
    processedCount: number;
    publishedCount: number;
    failedCount: number;
  }> {
    const duePosts = await this.store.listDueScheduledPosts(now);
    let publishedCount = 0;
    let failedCount = 0;

    for (const post of duePosts) {
      try {
        await this.publishPostNow(post.userId, post.id);
        publishedCount++;
      } catch {
        failedCount++;
      }
    }

    return {
      processedCount: duePosts.length,
      publishedCount,
      failedCount,
    };
  }
}
