import { PlanCode, SubscriptionPlanRecord } from "../../models/types";
import { DataStore } from "../../store/dataStore";

export class EntitlementDeniedError extends Error {
  constructor(
    public readonly feature: string,
    public readonly currentPlan: PlanCode,
    public readonly requiredPlanHint: string,
    message: string
  ) {
    super(message);
    this.name = "EntitlementDeniedError";
  }
}

export interface EffectiveEntitlement {
  plan: SubscriptionPlanRecord;
  subscriptionStatus: string;
  remainingDays: number;
  maxIgAccounts: number;
  monthlyAiLimit: number;
  monthlyAiUsed: number;
  bonusAiCredits: number;
  dailyAutomationLimit: number;
  dailyAutomationUsed: number;
  maxTeamMembers: number;
  teamMembersUsed: number;
  analyticsTier: "basic" | "advanced";
  advancedAutomation: boolean;
  contentScheduling: boolean;
  supportPriority: "standard" | "priority";
}

export class EntitlementService {
  constructor(private readonly store: DataStore) {}

  async getEffectiveEntitlement(
    userId: string,
    now = new Date()
  ): Promise<EffectiveEntitlement> {
    const freePlan = (await this.store.getPlan("free"))!;
    const subs = await this.store.listSubscriptionsByUser(userId);
    const activeSub = subs.find(
      (s) => (s.status === "active" || s.status === "trial") && s.expiresAt.getTime() > now.getTime()
    );

    const effectivePlan = activeSub
      ? (await this.store.getPlan(activeSub.planCode)) ?? freePlan
      : freePlan;

    const remainingDays = activeSub
      ? Math.max(0, Math.ceil((activeSub.expiresAt.getTime() - now.getTime()) / 86_400_000))
      : 0;

    const monthKey = now.toISOString().slice(0, 7);
    const dayKey = now.toISOString().slice(0, 10);

    const user = await this.store.getUserById(userId);
    const bonusAiCredits = user?.bonusAiCredits ?? 0;

    return {
      plan: effectivePlan,
      subscriptionStatus: activeSub ? activeSub.status : "free",
      remainingDays,
      maxIgAccounts: effectivePlan.maxIgAccounts,
      monthlyAiLimit: effectivePlan.monthlyAiLimit + bonusAiCredits,
      monthlyAiUsed: await this.store.getMonthlyAiUsage(userId, monthKey),
      bonusAiCredits,
      dailyAutomationLimit: effectivePlan.dailyAutomationLimit,
      dailyAutomationUsed: await this.store.getDailyAutomationCount(userId, dayKey),
      maxTeamMembers: effectivePlan.maxTeamMembers,
      teamMembersUsed: await this.store.getTeamMemberCount(userId),
      analyticsTier: effectivePlan.analyticsTier,
      advancedAutomation: effectivePlan.advancedAutomation,
      contentScheduling: effectivePlan.contentScheduling,
      supportPriority: effectivePlan.supportPriority,
    };
  }

  async assertCanAddInstagramAccount(userId: string, now = new Date()): Promise<void> {
    const ent = await this.getEffectiveEntitlement(userId, now);
    const current = await this.store.getConnectedIgCount(userId);
    if (current >= ent.maxIgAccounts) {
      throw new EntitlementDeniedError(
        "max_ig_accounts",
        ent.plan.code,
        ent.plan.code === "free" ? "pro_monthly" : "business_monthly",
        `Instagram account limit reached (${current}/${ent.maxIgAccounts}) on ${ent.plan.nameEn} plan.`
      );
    }
  }

  async assertAndConsumeAiUsage(userId: string, now = new Date()): Promise<number> {
    const ent = await this.getEffectiveEntitlement(userId, now);
    if (ent.monthlyAiUsed >= ent.monthlyAiLimit) {
      throw new EntitlementDeniedError(
        "monthly_ai_usage",
        ent.plan.code,
        ent.plan.code === "free" ? "pro_monthly" : "business_monthly",
        `Monthly AI limit reached (${ent.monthlyAiUsed}/${ent.monthlyAiLimit}).`
      );
    }
    const monthKey = now.toISOString().slice(0, 7);
    return this.store.incrementMonthlyAiUsage(userId, monthKey, 1);
  }

  async assertAndConsumeDailyAutomation(userId: string, now = new Date()): Promise<number> {
    const ent = await this.getEffectiveEntitlement(userId, now);
    if (ent.dailyAutomationUsed >= ent.dailyAutomationLimit) {
      throw new EntitlementDeniedError(
        "daily_automation_limit",
        ent.plan.code,
        ent.plan.code === "free" ? "pro_monthly" : "business_monthly",
        `Daily automation limit reached (${ent.dailyAutomationUsed}/${ent.dailyAutomationLimit}).`
      );
    }
    const dayKey = now.toISOString().slice(0, 10);
    return this.store.incrementDailyAutomationCount(userId, dayKey, 1);
  }

  async assertCanAddTeamMember(userId: string, now = new Date()): Promise<void> {
    const ent = await this.getEffectiveEntitlement(userId, now);
    if (ent.teamMembersUsed >= ent.maxTeamMembers) {
      throw new EntitlementDeniedError(
        "max_team_members",
        ent.plan.code,
        "business_monthly",
        `Team member limit reached (${ent.teamMembersUsed}/${ent.maxTeamMembers}). Upgrade to Business.`
      );
    }
  }

  async assertFeatureAccess(
    userId: string,
    feature: "advanced_automation" | "content_scheduling" | "advanced_analytics",
    now = new Date()
  ): Promise<void> {
    const ent = await this.getEffectiveEntitlement(userId, now);
    if (feature === "advanced_automation" && !ent.advancedAutomation) {
      throw new EntitlementDeniedError(
        feature,
        ent.plan.code,
        "pro_monthly",
        "Advanced automation requires Pro or Business subscription."
      );
    }
    if (feature === "content_scheduling" && !ent.contentScheduling) {
      throw new EntitlementDeniedError(
        feature,
        ent.plan.code,
        "pro_monthly",
        "Content scheduling requires Pro or Business subscription."
      );
    }
    if (feature === "advanced_analytics" && ent.analyticsTier !== "advanced") {
      throw new EntitlementDeniedError(
        feature,
        ent.plan.code,
        "pro_monthly",
        "Advanced analytics requires Pro or Business subscription."
      );
    }
  }
}
