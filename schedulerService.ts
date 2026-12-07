import { ContentPublishingService } from "../publishing/contentPublishingService";
import { SubscriptionService } from "../subscriptions/subscriptionService";

export class SchedulerService {
  private publishTimer: NodeJS.Timeout | null = null;
  private subscriptionTimer: NodeJS.Timeout | null = null;
  private runningCycle = false;

  constructor(
    private readonly contentPublishingService: ContentPublishingService,
    private readonly subscriptionService: SubscriptionService
  ) {}

  async runPublishTick(now = new Date()): Promise<{
    processedCount: number;
    publishedCount: number;
    failedCount: number;
  }> {
    if (this.runningCycle) {
      return { processedCount: 0, publishedCount: 0, failedCount: 0 };
    }
    this.runningCycle = true;
    try {
      return await this.contentPublishingService.processDueScheduledPosts(now);
    } finally {
      this.runningCycle = false;
    }
  }

  async runSubscriptionSweep(now = new Date()): Promise<{
    expiredCount: number;
    remindedCount: number;
  }> {
    return this.subscriptionService.processExpirationsAndReminders(now);
  }

  start(publishIntervalMs = 60_000, subscriptionSweepIntervalMs = 3_600_000): void {
    if (!this.publishTimer) {
      this.publishTimer = setInterval(() => {
        this.runPublishTick().catch((err) => {
          console.error("[SchedulerService] Scheduled post tick failed:", err?.message || err);
        });
      }, publishIntervalMs);
      this.publishTimer.unref();
    }
    if (!this.subscriptionTimer) {
      this.subscriptionTimer = setInterval(() => {
        this.runSubscriptionSweep().catch((err) => {
          console.error("[SchedulerService] Subscription sweep failed:", err?.message || err);
        });
      }, subscriptionSweepIntervalMs);
      this.subscriptionTimer.unref();
    }
  }

  stop(): void {
    if (this.publishTimer) {
      clearInterval(this.publishTimer);
      this.publishTimer = null;
    }
    if (this.subscriptionTimer) {
      clearInterval(this.subscriptionTimer);
      this.subscriptionTimer = null;
    }
  }
}
