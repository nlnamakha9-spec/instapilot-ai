import crypto from "node:crypto";
import { ReferralRecord } from "../../models/types";
import { DataStore } from "../../store/dataStore";

export class ReferralService {
  constructor(private readonly store: DataStore) {}

  generateUniqueCode(seed: string): string {
    const prefix = seed.replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase() || "INST";
    const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
    return `${prefix}-${suffix}`;
  }

  async registerReferral(referredUserId: string, referralCode: string): Promise<ReferralRecord> {
    const referrer = await this.store.getUserByReferralCode(referralCode);
    if (!referrer) {
      throw new Error("Referral code not found.");
    }
    if (referrer.id === referredUserId) {
      throw new Error("Self-referral is prohibited.");
    }
    if (referrer.status !== "active") {
      throw new Error("Referrer account is not active.");
    }

    const existing = await this.store.getReferralByReferredUser(referredUserId);
    if (existing) {
      throw new Error("Referral already registered for this user.");
    }

    const referredUser = await this.store.getUserById(referredUserId);
    if (!referredUser) {
      throw new Error("Referred user not found.");
    }
    await this.store.saveUser({
      ...referredUser,
      referredByUserId: referrer.id,
    });

    return this.store.saveReferral({
      id: crypto.randomUUID(),
      referrerUserId: referrer.id,
      referredUserId,
      referralCode: referrer.referralCode,
      status: "pending",
      rewardDays: 7,
      createdAt: new Date(),
    });
  }

  /**
   * Grants referral reward ONLY once per referred user after a verified paid purchase.
   */
  async grantRewardOnQualifiedPurchase(
    referredUserId: string,
    rewardDays = 7
  ): Promise<ReferralRecord | null> {
    const referral = await this.store.getReferralByReferredUser(referredUserId);
    if (!referral) return null;

    if (referral.status === "rewarded") {
      // Idempotent duplicate reward guard
      return referral;
    }
    if (referral.status === "rejected" || referral.referrerUserId === referral.referredUserId) {
      return null;
    }

    const referrer = await this.store.getUserById(referral.referrerUserId);
    if (!referrer || referrer.status !== "active") {
      return null;
    }

    await this.store.saveUser({
      ...referrer,
      referralBonusDays: referrer.referralBonusDays + rewardDays,
    });

    // Extend referrer's active paid/trial subscription if one exists
    const referrerSubs = await this.store.listSubscriptionsByUser(referrer.id);
    const activeSub = referrerSubs.find(
      (s) => (s.status === "active" || s.status === "trial") && s.expiresAt.getTime() > Date.now()
    );
    if (activeSub) {
      await this.store.saveSubscription({
        ...activeSub,
        expiresAt: new Date(activeSub.expiresAt.getTime() + rewardDays * 86_400_000),
      });
    }

    return this.store.saveReferral({
      ...referral,
      status: "rewarded",
      rewardDays,
      rewardedAt: new Date(),
    });
  }
}
