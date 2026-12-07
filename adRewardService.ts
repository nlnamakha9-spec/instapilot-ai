import crypto from "node:crypto";
import { AppConfig } from "../../config/env";
import { AdRewardGrantRecord } from "../../models/types";
import { DataStore } from "../../store/dataStore";
import { EntitlementService } from "../entitlements/entitlementService";

export class AdRewardError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = "AdRewardError";
  }
}

export interface AdRewardChallengeResult {
  challengeNonce: string;
  creditsPerView: number;
  expiresAt: string;
  dailyUsed: number;
  dailyLimit: number;
  cooldownRemainingSeconds: number;
}

export interface AdRewardClaimResult {
  creditsGranted: number;
  totalBonusAiCredits: number;
  monthlyAiLimit: number;
  monthlyAiUsed: number;
  dailyUsed: number;
  dailyLimit: number;
}

export class AdRewardService {
  constructor(
    private readonly store: DataStore,
    private readonly config: AppConfig,
    private readonly entitlementService: EntitlementService
  ) {}

  private creditsPerView(): number {
    return this.config.admobRewardCreditsPerView && this.config.admobRewardCreditsPerView > 0
      ? this.config.admobRewardCreditsPerView
      : 15;
  }

  private dailyLimit(): number {
    return this.config.admobRewardDailyLimit && this.config.admobRewardDailyLimit > 0
      ? this.config.admobRewardDailyLimit
      : 5;
  }

  private cooldownMs(): number {
    const sec = this.config.admobRewardCooldownSeconds ?? 60;
    return Math.max(5, sec) * 1000;
  }

  async issueChallenge(
    userId: string,
    adUnitId: string,
    now = new Date()
  ): Promise<AdRewardChallengeResult> {
    const dayPrefix = now.toISOString().slice(0, 10);
    const grants = await this.store.listAdRewardGrantsByUser(userId);
    const todayClaimed = grants.filter(
      (g) => g.status === "claimed" && (g.claimedAt ?? g.createdAt).toISOString().startsWith(dayPrefix)
    );

    const limit = this.dailyLimit();
    if (todayClaimed.length >= limit) {
      throw new AdRewardError(
        429,
        "DAILY_REWARD_LIMIT_REACHED",
        `Daily rewarded ad bonus limit (${limit}/${limit}) reached. Try again tomorrow.`
      );
    }

    const latestClaimed = todayClaimed[0];
    if (latestClaimed?.claimedAt) {
      const elapsed = now.getTime() - latestClaimed.claimedAt.getTime();
      if (elapsed < this.cooldownMs()) {
        const remainingSec = Math.ceil((this.cooldownMs() - elapsed) / 1000);
        throw new AdRewardError(
          429,
          "REWARD_COOLDOWN_ACTIVE",
          `Please wait ${remainingSec} seconds before watching another rewarded ad.`
        );
      }
    }

    const credits = this.creditsPerView();
    const expiresAt = new Date(now.getTime() + 15 * 60_000);
    const grant: AdRewardGrantRecord = await this.store.saveAdRewardGrant({
      id: crypto.randomUUID(),
      userId,
      challengeNonce: crypto.randomBytes(24).toString("hex"),
      adUnitId: adUnitId.slice(0, 160),
      rewardType: "ai_credits",
      creditsGranted: credits,
      status: "pending",
      ssvVerified: false,
      expiresAt,
      createdAt: now,
    });

    return {
      challengeNonce: grant.challengeNonce,
      creditsPerView: credits,
      expiresAt: expiresAt.toISOString(),
      dailyUsed: todayClaimed.length,
      dailyLimit: limit,
      cooldownRemainingSeconds: 0,
    };
  }

  async claimChallenge(input: {
    userId: string;
    challengeNonce: string;
    ssvTransactionId?: string;
    now?: Date;
  }): Promise<AdRewardClaimResult> {
    const now = input.now ?? new Date();
    const existing = await this.store.getAdRewardGrantByNonce(input.challengeNonce);
    if (!existing || existing.userId !== input.userId) {
      throw new AdRewardError(404, "INVALID_REWARD_CHALLENGE", "Reward challenge not found.");
    }
    if (existing.status === "claimed") {
      throw new AdRewardError(409, "REWARD_ALREADY_CLAIMED", "This reward challenge has already been claimed.");
    }
    if (existing.status !== "pending" || existing.expiresAt.getTime() < now.getTime()) {
      throw new AdRewardError(410, "REWARD_CHALLENGE_EXPIRED", "Reward challenge has expired.");
    }

    if (this.config.admobSsvRequireSignature && !existing.ssvVerified) {
      throw new AdRewardError(
        403,
        "SSV_VERIFICATION_REQUIRED",
        "Waiting for Google AdMob SSV verification callback before granting credits."
      );
    }

    if (input.ssvTransactionId) {
      const txUsed = await this.store.findAdRewardGrantBySsvTx(input.ssvTransactionId);
      if (txUsed && txUsed.id !== existing.id) {
        throw new AdRewardError(409, "DUPLICATE_SSV_TRANSACTION", "Duplicate ad reward transaction ID.");
      }
    }

    const dayPrefix = now.toISOString().slice(0, 10);
    const grants = await this.store.listAdRewardGrantsByUser(input.userId);
    const todayClaimedCount = grants.filter(
      (g) => g.status === "claimed" && (g.claimedAt ?? g.createdAt).toISOString().startsWith(dayPrefix)
    ).length;
    const limit = this.dailyLimit();
    if (todayClaimedCount >= limit) {
      throw new AdRewardError(429, "DAILY_REWARD_LIMIT_REACHED", "Daily rewarded ad limit reached.");
    }

    const claimed = await this.store.saveAdRewardGrant({
      ...existing,
      status: "claimed",
      ssvTransactionId: input.ssvTransactionId || existing.ssvTransactionId,
      claimedAt: now,
    });

    const user = await this.store.getUserById(input.userId);
    if (!user) {
      throw new AdRewardError(404, "USER_NOT_FOUND", "User not found.");
    }
    const totalBonus = (user.bonusAiCredits ?? 0) + claimed.creditsGranted;
    await this.store.saveUser({
      ...user,
      bonusAiCredits: totalBonus,
    });

    await this.store.appendAuditLog({
      id: crypto.randomUUID(),
      actorUserId: user.id,
      actorEmail: user.email,
      action: "CLAIM_AD_REWARD_CREDITS",
      targetType: "ad_reward_grant",
      targetId: claimed.id,
      metadata: {
        creditsGranted: claimed.creditsGranted,
        totalBonusAiCredits: totalBonus,
        ssvVerified: claimed.ssvVerified,
      },
      createdAt: now,
    });

    const ent = await this.entitlementService.getEffectiveEntitlement(input.userId, now);
    return {
      creditsGranted: claimed.creditsGranted,
      totalBonusAiCredits: totalBonus,
      monthlyAiLimit: ent.monthlyAiLimit,
      monthlyAiUsed: ent.monthlyAiUsed,
      dailyUsed: todayClaimedCount + 1,
      dailyLimit: limit,
    };
  }

  /**
   * Handles Google AdMob Server-Side Verification (SSV) GET webhook callbacks.
   * Note: Full ECDSA P-256 signature verification against Google's gstatic key server
   * requires outbound HTTPS fetch to https://www.gstatic.com/admob/reward/verifier-keys.json
   * when ADMOB_SSV_REQUIRE_SIGNATURE=true in production.
   */
  async recordSsvCallback(params: {
    customData?: string;
    transactionId?: string;
    adUnit?: string;
    rewardAmount?: number;
  }): Promise<{ accepted: boolean; matchedNonce?: string }> {
    if (!params.customData || !params.transactionId) {
      return { accepted: false };
    }
    const grant = await this.store.getAdRewardGrantByNonce(params.customData);
    if (!grant) {
      return { accepted: false };
    }
    await this.store.saveAdRewardGrant({
      ...grant,
      ssvTransactionId: params.transactionId,
      ssvVerified: true,
    });
    return { accepted: true, matchedNonce: grant.challengeNonce };
  }
}
