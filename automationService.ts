import crypto from "node:crypto";
import {
  AutomationActivityRecord,
  AutomationRuleRecord,
  CustomerLeadRecord,
} from "../../models/types";
import { DataStore } from "../../store/dataStore";
import { EntitlementDeniedError, EntitlementService } from "../entitlements/entitlementService";
import { NotificationService } from "../notifications/notificationService";

export class AutomationService {
  constructor(
    private readonly store: DataStore,
    private readonly entitlementService: EntitlementService,
    private readonly notificationService: NotificationService
  ) {}

  async createRule(input: {
    userId: string;
    igAccountId: string;
    accountHandle: string;
    name: string;
    triggerType: AutomationRuleRecord["triggerType"];
    triggerKeywords: string;
    isFaq: boolean;
    readyTemplate: string;
    aiEnabled: boolean;
    aiTone: string;
    scheduledFor?: Date;
  }): Promise<AutomationRuleRecord> {
    if (input.triggerType === "scheduled_post" || input.scheduledFor) {
      await this.entitlementService.assertFeatureAccess(input.userId, "content_scheduling");
    }
    if (input.triggerType === "dm_keyword" || input.triggerType === "story_reply") {
      await this.entitlementService.assertFeatureAccess(input.userId, "advanced_automation");
    }

    const now = new Date();
    const rule = await this.store.saveAutomationRule({
      id: crypto.randomUUID(),
      userId: input.userId,
      igAccountId: input.igAccountId,
      accountHandle: input.accountHandle,
      name: input.name,
      triggerType: input.triggerType,
      triggerKeywords: input.triggerKeywords,
      isFaq: input.isFaq,
      readyTemplate: input.readyTemplate,
      aiEnabled: input.aiEnabled,
      aiTone: input.aiTone,
      isActive: true,
      scheduledFor: input.scheduledFor,
      executionsToday: 0,
      createdAt: now,
      updatedAt: now,
    });

    await this.store.appendAutomationActivity({
      id: crypto.randomUUID(),
      userId: input.userId,
      igAccountId: input.igAccountId,
      ruleId: rule.id,
      actionType: input.scheduledFor ? "scheduled_task" : "dm_auto_reply",
      targetHandle: input.accountHandle,
      summary: `Created rule "${rule.name}" (${rule.triggerType})`,
      status: "executed",
      createdAt: now,
    });

    return rule;
  }

  async toggleRule(userId: string, ruleId: string, active: boolean): Promise<AutomationRuleRecord> {
    const existing = await this.store.getAutomationRule(ruleId);
    if (!existing || existing.userId !== userId) {
      throw new Error("Automation rule not found.");
    }
    return this.store.saveAutomationRule({ ...existing, isActive: active });
  }

  async updateRule(
    userId: string,
    ruleId: string,
    patch: {
      name?: string;
      triggerKeywords?: string;
      readyTemplate?: string;
      aiEnabled?: boolean;
      aiTone?: string;
      isActive?: boolean;
    }
  ): Promise<AutomationRuleRecord> {
    const existing = await this.store.getAutomationRule(ruleId);
    if (!existing || existing.userId !== userId) {
      throw new Error("Automation rule not found.");
    }
    const updated = await this.store.saveAutomationRule({
      ...existing,
      name: patch.name ?? existing.name,
      triggerKeywords: patch.triggerKeywords ?? existing.triggerKeywords,
      readyTemplate: patch.readyTemplate ?? existing.readyTemplate,
      aiEnabled: patch.aiEnabled ?? existing.aiEnabled,
      aiTone: patch.aiTone ?? existing.aiTone,
      isActive: patch.isActive ?? existing.isActive,
    });
    await this.store.appendAutomationActivity({
      id: crypto.randomUUID(),
      userId,
      igAccountId: updated.igAccountId,
      ruleId: updated.id,
      actionType: "dm_auto_reply",
      targetHandle: updated.accountHandle,
      summary: `Updated rule "${updated.name}"`,
      status: "executed",
      createdAt: new Date(),
    });
    return updated;
  }

  async deleteRule(userId: string, ruleId: string): Promise<void> {
    const existing = await this.store.getAutomationRule(ruleId);
    if (!existing || existing.userId !== userId) {
      throw new Error("Automation rule not found.");
    }
    await this.store.deleteAutomationRule(ruleId);
    await this.store.appendAutomationActivity({
      id: crypto.randomUUID(),
      userId,
      igAccountId: existing.igAccountId,
      actionType: "dm_auto_reply",
      targetHandle: existing.accountHandle,
      summary: `Deleted rule "${existing.name}"`,
      status: "executed",
      createdAt: new Date(),
    });
  }

  async emergencyStopAll(userId: string): Promise<{ pausedCount: number }> {
    const rules = await this.store.listAutomationRules(userId);
    let pausedCount = 0;
    for (const r of rules) {
      if (r.isActive) {
        await this.store.saveAutomationRule({ ...r, isActive: false });
        pausedCount++;
      }
    }

    await this.store.appendAutomationActivity({
      id: crypto.randomUUID(),
      userId,
      igAccountId: "all",
      actionType: "emergency_stop",
      targetHandle: "all_accounts",
      summary: `Emergency kill-switch paused ${pausedCount} active automation rule(s).`,
      status: "paused",
      createdAt: new Date(),
    });

    await this.notificationService.sendNotification({
      userId,
      type: "security_alert",
      titleEn: "All Automations Paused",
      titleFa: "توقف فوری تمام اتوماسیون‌ها انجام شد",
      bodyEn: `${pausedCount} active automation rule(s) were paused via Emergency Stop.`,
      bodyFa: `${pausedCount} قانون اتوماسیون فعال از طریق توقف فوری متوقف شدند.`,
    });

    return { pausedCount };
  }

  async executeEligibleFaqMatch(input: {
    userId: string;
    igAccountId: string;
    targetHandle: string;
    incomingText: string;
    eventId?: string;
    now?: Date;
  }): Promise<{ matchedRule?: AutomationRuleRecord; replyText?: string; blockedReason?: string; deduplicated?: boolean }> {
    const now = input.now ?? new Date();
    const rules = await this.store.listAutomationRules(input.userId);
    const activeFaq = rules.filter(
      (r) =>
        r.isActive &&
        (r.igAccountId === input.igAccountId || r.igAccountId === "all" || !r.igAccountId) &&
        (r.isFaq || r.triggerType === "faq_auto_reply" || r.triggerType === "dm_keyword")
    );

    const lower = input.incomingText.toLowerCase();
    const matched = activeFaq.find((r) =>
      r.triggerKeywords
        .split(",")
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean)
        .some((kw) => lower.includes(kw))
    );

    if (!matched) return {};

    const idempotencyKey = input.eventId
      ? `rule:${matched.id}:ev:${input.eventId}`
      : undefined;
    if (idempotencyKey && (await this.store.hasAutomationExecuted(idempotencyKey))) {
      return { deduplicated: true, blockedReason: "Duplicate event already processed." };
    }

    try {
      await this.entitlementService.assertAndConsumeDailyAutomation(input.userId, now);
    } catch (e) {
      if (e instanceof EntitlementDeniedError) {
        await this.store.appendAutomationActivity({
          id: crypto.randomUUID(),
          userId: input.userId,
          igAccountId: input.igAccountId,
          ruleId: matched.id,
          actionType: "dm_auto_reply",
          targetHandle: input.targetHandle,
          summary: e.message,
          status: "blocked_quota",
          createdAt: now,
        });
        return { blockedReason: e.message };
      }
      throw e;
    }

    if (idempotencyKey) {
      await this.store.recordAutomationExecution(input.userId, matched.id, idempotencyKey);
    }

    const updated = await this.store.saveAutomationRule({
      ...matched,
      executionsToday: matched.executionsToday + 1,
      lastExecutedAt: now,
    });

    await this.store.appendAutomationActivity({
      id: crypto.randomUUID(),
      userId: input.userId,
      igAccountId: input.igAccountId,
      ruleId: matched.id,
      actionType: "dm_auto_reply",
      targetHandle: input.targetHandle,
      summary: `Auto-matched FAQ/Rule "${matched.name}" for ${input.targetHandle}`,
      status: "executed",
      createdAt: now,
    });

    return { matchedRule: updated, replyText: matched.readyTemplate };
  }

  async getOverview(userId: string): Promise<{
    rules: AutomationRuleRecord[];
    activities: AutomationActivityRecord[];
    leads: CustomerLeadRecord[];
    nearLimitWarnings: {
      aiNearLimit: boolean;
      dailyAutoNearLimit: boolean;
      aiPercent: number;
      dailyAutoPercent: number;
    };
  }> {
    const [rules, activities, leads, ent] = await Promise.all([
      this.store.listAutomationRules(userId),
      this.store.listAutomationActivities(userId, 50),
      this.store.listCustomerLeads(userId),
      this.entitlementService.getEffectiveEntitlement(userId),
    ]);

    const aiPercent = ent.monthlyAiLimit > 0 ? Math.round((ent.monthlyAiUsed / ent.monthlyAiLimit) * 100) : 0;
    const dailyAutoPercent =
      ent.dailyAutomationLimit > 0
        ? Math.round((ent.dailyAutomationUsed / ent.dailyAutomationLimit) * 100)
        : 0;

    return {
      rules,
      activities,
      leads,
      nearLimitWarnings: {
        aiNearLimit: aiPercent >= 80,
        dailyAutoNearLimit: dailyAutoPercent >= 80,
        aiPercent,
        dailyAutoPercent,
      },
    };
  }
}
