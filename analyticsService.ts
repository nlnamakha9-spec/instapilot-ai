import { PlanCode } from "../../models/types";
import { DataStore } from "../../store/dataStore";

export interface RevenueBucket {
  label: string;
  amountToman: number;
  transactions: number;
}

export interface RevenueAnalyticsReport {
  totalRevenueToman: number;
  dailyRevenue: RevenueBucket[];
  weeklyRevenue: RevenueBucket[];
  monthlyRevenue: RevenueBucket[];
  annualRevenue: RevenueBucket[];
  activeSubscribers: number;
  trialSubscribers: number;
  expiredSubscribers: number;
  totalUsers: number;
  newRegistrationsLast30Days: number;
  conversionRatePercent: number;
  failedPaymentsCount: number;
  refundedPaymentsCount: number;
  refundedAmountToman: number;
  mostPopularPlan: PlanCode | "none";
}

export class AnalyticsService {
  constructor(private readonly store: DataStore) {}

  async generateRevenueReport(now = new Date()): Promise<RevenueAnalyticsReport> {
    const [users, subs, payments] = await Promise.all([
      this.store.listUsers(),
      this.store.listAllSubscriptions(),
      this.store.listAllPayments(),
    ]);

    const verifiedPayments = payments.filter((p) => p.status === "verified");
    const failedPayments = payments.filter((p) => p.status === "failed");
    const refundedPayments = payments.filter((p) => p.status === "refunded");

    const totalRevenueToman = verifiedPayments.reduce((sum, p) => sum + p.finalAmountToman, 0);
    const refundedAmountToman = refundedPayments.reduce((sum, p) => sum + p.finalAmountToman, 0);

    const activeSubs = subs.filter(
      (s) => s.status === "active" && s.planCode !== "free" && s.expiresAt.getTime() > now.getTime()
    );
    const trialSubs = subs.filter(
      (s) => s.status === "trial" && s.expiresAt.getTime() > now.getTime()
    );
    const expiredSubs = subs.filter((s) => s.status === "expired");

    const thirtyDaysAgo = now.getTime() - 30 * 86_400_000;
    const newRegistrationsLast30Days = users.filter(
      (u) => u.createdAt.getTime() >= thirtyDaysAgo
    ).length;

    const paidUserIds = new Set(verifiedPayments.map((p) => p.userId));
    const conversionRatePercent =
      users.length > 0 ? Number(((paidUserIds.size / users.length) * 100).toFixed(2)) : 0;

    // Group verified payments by day / week / month / year
    const dailyMap = new Map<string, RevenueBucket>();
    const weeklyMap = new Map<string, RevenueBucket>();
    const monthlyMap = new Map<string, RevenueBucket>();
    const annualMap = new Map<string, RevenueBucket>();
    const planCount = new Map<PlanCode, number>();

    for (const p of verifiedPayments) {
      const dayKey = p.createdAt.toISOString().slice(0, 10);
      const monthKey = p.createdAt.toISOString().slice(0, 7);
      const yearKey = p.createdAt.toISOString().slice(0, 4);
      const weekNum = Math.ceil(p.createdAt.getUTCDate() / 7);
      const weekKey = `${monthKey}-W${weekNum}`;

      for (const [map, key] of [
        [dailyMap, dayKey],
        [weeklyMap, weekKey],
        [monthlyMap, monthKey],
        [annualMap, yearKey],
      ] as Array<[Map<string, RevenueBucket>, string]>) {
        const prev = map.get(key) ?? { label: key, amountToman: 0, transactions: 0 };
        prev.amountToman += p.finalAmountToman;
        prev.transactions += 1;
        map.set(key, prev);
      }

      planCount.set(p.planCode, (planCount.get(p.planCode) ?? 0) + 1);
    }

    let mostPopularPlan: PlanCode | "none" = "none";
    let topCount = 0;
    for (const [code, count] of planCount.entries()) {
      if (count > topCount) {
        topCount = count;
        mostPopularPlan = code;
      }
    }

    return {
      totalRevenueToman,
      dailyRevenue: Array.from(dailyMap.values()),
      weeklyRevenue: Array.from(weeklyMap.values()),
      monthlyRevenue: Array.from(monthlyMap.values()),
      annualRevenue: Array.from(annualMap.values()),
      activeSubscribers: activeSubs.length,
      trialSubscribers: trialSubs.length,
      expiredSubscribers: expiredSubs.length,
      totalUsers: users.length,
      newRegistrationsLast30Days,
      conversionRatePercent,
      failedPaymentsCount: failedPayments.length,
      refundedPaymentsCount: refundedPayments.length,
      refundedAmountToman,
      mostPopularPlan,
    };
  }
}
