import crypto from "node:crypto";
import { PlanCode, SubscriptionPlanRecord, SubscriptionRecord, UserRecord } from "../../models/types";
import { DataStore } from "../../store/dataStore";
import { NotificationService } from "../notifications/notificationService";
import { SubscriptionService } from "../subscriptions/subscriptionService";

export class AdminAuthorizationError extends Error {
  constructor(message = "Forbidden: Primary administrator role required.") {
    super(message);
    this.name = "AdminAuthorizationError";
  }
}

export class AdminService {
  constructor(
    private readonly store: DataStore,
    private readonly primaryAdminEmail: string,
    private readonly subscriptionService: SubscriptionService,
    private readonly notificationService: NotificationService
  ) {}

  assertPrimaryAdmin(actor: UserRecord | null): asserts actor is UserRecord {
    if (
      !actor ||
      actor.status !== "active" ||
      actor.role !== "admin" ||
      actor.email.toLowerCase() !== this.primaryAdminEmail.toLowerCase()
    ) {
      throw new AdminAuthorizationError();
    }
  }

  private async logAction(
    actor: UserRecord,
    action: string,
    targetType: string,
    targetId: string,
    metadata: Record<string, unknown> = {}
  ): Promise<void> {
    await this.store.appendAuditLog({
      id: crypto.randomUUID(),
      actorUserId: actor.id,
      actorEmail: actor.email,
      action,
      targetType,
      targetId,
      metadata,
      createdAt: new Date(),
    });
  }

  async suspendUser(actor: UserRecord, targetUserId: string, reason: string): Promise<UserRecord> {
    this.assertPrimaryAdmin(actor);
    const target = await this.store.getUserById(targetUserId);
    if (!target) throw new Error("User not found.");
    const updated = await this.store.saveUser({ ...target, status: "suspended" });
    await this.logAction(actor, "SUSPEND_USER", "user", targetUserId, { reason });
    await this.notificationService.sendNotification({
      userId: targetUserId,
      type: "security_alert",
      titleEn: "Account Suspended",
      titleFa: "حساب کاربری تعلیق شد",
      bodyEn: `Your account was suspended by administrator: ${reason}`,
      bodyFa: `حساب کاربری شما توسط مدیر تعلیق شد: ${reason}`,
    });
    return updated;
  }

  async restoreUser(actor: UserRecord, targetUserId: string): Promise<UserRecord> {
    this.assertPrimaryAdmin(actor);
    const target = await this.store.getUserById(targetUserId);
    if (!target) throw new Error("User not found.");
    const updated = await this.store.saveUser({ ...target, status: "active" });
    await this.logAction(actor, "RESTORE_USER", "user", targetUserId);
    return updated;
  }

  async assignSubscription(
    actor: UserRecord,
    targetUserId: string,
    planCode: PlanCode,
    durationDays?: number
  ): Promise<SubscriptionRecord> {
    this.assertPrimaryAdmin(actor);
    const plan = await this.store.getPlan(planCode);
    if (!plan) throw new Error("Subscription plan not found.");
    const result = await this.subscriptionService.changePlan({
      userId: targetUserId,
      targetPlanCode: planCode,
      billingSource: "admin",
    });
    if (durationDays && durationDays > 0) {
      const customExp = new Date(Date.now() + durationDays * 86_400_000);
      await this.store.saveSubscription({ ...result.subscription, expiresAt: customExp });
      result.subscription.expiresAt = customExp;
    }
    await this.logAction(actor, "ASSIGN_SUBSCRIPTION", "subscription", result.subscription.id, {
      targetUserId,
      planCode,
      durationDays: durationDays ?? plan.durationDays,
    });
    return result.subscription;
  }

  async extendSubscription(
    actor: UserRecord,
    targetUserId: string,
    extraDays: number
  ): Promise<SubscriptionRecord> {
    this.assertPrimaryAdmin(actor);
    const subs = await this.store.listSubscriptionsByUser(targetUserId);
    const active = subs.find((s) => s.status === "active" || s.status === "trial");
    if (!active) throw new Error("No active subscription found to extend.");
    const updated = await this.store.saveSubscription({
      ...active,
      expiresAt: new Date(active.expiresAt.getTime() + extraDays * 86_400_000),
    });
    await this.logAction(actor, "EXTEND_SUBSCRIPTION", "subscription", updated.id, {
      targetUserId,
      extraDays,
    });
    return updated;
  }

  async revokeSubscription(
    actor: UserRecord,
    targetUserId: string,
    reason: string
  ): Promise<SubscriptionRecord> {
    this.assertPrimaryAdmin(actor);
    const subs = await this.store.listSubscriptionsByUser(targetUserId);
    const active = subs.find((s) => s.status === "active" || s.status === "trial");
    if (!active) throw new Error("No active subscription found to revoke.");
    const updated = await this.store.saveSubscription({
      ...active,
      status: "revoked",
      expiresAt: new Date(),
      cancellationReason: reason,
    });
    await this.logAction(actor, "REVOKE_SUBSCRIPTION", "subscription", updated.id, {
      targetUserId,
      reason,
    });
    return updated;
  }

  async updatePlanConfig(
    actor: UserRecord,
    code: PlanCode,
    patch: Partial<
      Pick<
        SubscriptionPlanRecord,
        | "priceToman"
        | "durationDays"
        | "maxIgAccounts"
        | "monthlyAiLimit"
        | "dailyAutomationLimit"
        | "maxTeamMembers"
        | "analyticsTier"
        | "advancedAutomation"
        | "contentScheduling"
        | "supportPriority"
        | "isActive"
      >
    >
  ): Promise<SubscriptionPlanRecord> {
    this.assertPrimaryAdmin(actor);
    const plan = await this.store.getPlan(code);
    if (!plan) throw new Error("Plan not found.");
    const updated = await this.store.upsertPlan({ ...plan, ...patch });
    await this.logAction(actor, "UPDATE_PLAN_CONFIG", "subscription_plan", code, patch);
    return updated;
  }

  async broadcastAnnouncement(
    actor: UserRecord,
    titleEn: string,
    titleFa: string,
    bodyEn: string,
    bodyFa: string
  ): Promise<number> {
    this.assertPrimaryAdmin(actor);
    const users = await this.store.listUsers();
    let count = 0;
    for (const u of users.filter((u) => u.status === "active")) {
      await this.notificationService.sendNotification({
        userId: u.id,
        type: "promo_announcement",
        titleEn,
        titleFa,
        bodyEn,
        bodyFa,
      });
      count++;
    }
    await this.logAction(actor, "BROADCAST_NOTIFICATION", "notifications", "all", { count });
    return count;
  }
}
