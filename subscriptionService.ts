import crypto from "node:crypto";
import { AppConfig } from "../../config/env";
import { PaymentRecord, PlanCode, SubscriptionRecord } from "../../models/types";
import { DataStore } from "../../store/dataStore";
import { encryptSensitive, sha256Hex } from "../../utils/crypto";
import { BazaarApiClient } from "../billing/cafebazaarVerifier";
import { MyketApiClient, MyketReceiptInput } from "../billing/myketVerifier";
import { DiscountService } from "../discounts/discountService";
import { NotificationService } from "../notifications/notificationService";
import { ReferralService } from "../referrals/referralService";

const PLAN_TIER_RANK: Record<PlanCode, number> = {
  free: 0,
  pro_monthly: 1,
  pro_quarterly: 2,
  pro_six_months: 3,
  pro_yearly: 4,
  business_monthly: 5,
  business_yearly: 6,
};

export class DuplicateTransactionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DuplicateTransactionError";
  }
}

export class PaymentVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentVerificationError";
  }
}

export type StoreProvider = "myket" | "cafebazaar";

export class SubscriptionService {
  constructor(
    private readonly store: DataStore,
    private readonly config: AppConfig,
    private readonly myketVerifier: MyketApiClient,
    private readonly discountService: DiscountService,
    private readonly referralService: ReferralService,
    private readonly notificationService: NotificationService,
    private readonly bazaarVerifier?: BazaarApiClient
  ) {}

  async startThreeDayTrial(
    userId: string,
    targetPlan: PlanCode = "pro_monthly",
    now = new Date()
  ): Promise<SubscriptionRecord> {
    const user = await this.store.getUserById(userId);
    if (!user || user.status !== "active") {
      throw new Error("Active user account required.");
    }
    if (user.trialUsed) {
      throw new Error("Three-day free trial has already been used for this account.");
    }
    if (targetPlan === "free") {
      throw new Error("Free plan does not require a trial.");
    }

    const plan = await this.store.getPlan(targetPlan);
    if (!plan || !plan.isActive) {
      throw new Error("Target plan is unavailable.");
    }
    const trialDays = plan.trialDays > 0 ? plan.trialDays : 3;

    await this.store.saveUser({ ...user, trialUsed: true });

    const sub = await this.store.saveSubscription({
      id: crypto.randomUUID(),
      userId,
      planCode: targetPlan,
      status: "trial",
      billingSource: "trial",
      startAt: now,
      expiresAt: new Date(now.getTime() + trialDays * 86_400_000),
      autoRenew: false,
      createdAt: now,
      updatedAt: now,
    });

    await this.notificationService.sendNotification({
      userId,
      type: "subscription_activated",
      titleEn: "3-Day Free Trial Activated",
      titleFa: "دوره آزمایشی ۳ روزه فعال شد",
      bodyEn: `Your ${trialDays}-day free trial for ${plan.nameEn} is now active.`,
      bodyFa: `دوره آزمایشی ${trialDays} روزه پلن ${plan.nameFa} برای شما فعال شد.`,
    });

    return sub;
  }

  /**
   * Verifies Myket or CafeBazaar receipt server-side, guards against duplicate tokens/orders,
   * applies validated discount codes, activates/upgrades/renews subscription,
   * and triggers referral reward on first qualified purchase.
   */
  async verifyMyketPurchaseAndActivate(input: {
    userId: string;
    planCode: PlanCode;
    receipt: MyketReceiptInput;
    discountCode?: string;
    autoRenew?: boolean;
    now?: Date;
  }): Promise<{ payment: PaymentRecord; subscription: SubscriptionRecord }> {
    return this.verifyStorePurchaseAndActivate({
      ...input,
      storeProvider: "myket",
    });
  }

  async verifyStorePurchaseAndActivate(input: {
    userId: string;
    planCode: PlanCode;
    storeProvider: StoreProvider;
    receipt: MyketReceiptInput;
    discountCode?: string;
    autoRenew?: boolean;
    now?: Date;
  }): Promise<{ payment: PaymentRecord; subscription: SubscriptionRecord }> {
    const now = input.now ?? new Date();
    const user = await this.store.getUserById(input.userId);
    if (!user || user.status !== "active") {
      throw new Error("User account is suspended or missing.");
    }

    const plan = await this.store.getPlan(input.planCode);
    if (!plan || !plan.isActive || plan.code === "free") {
      throw new Error("Paid subscription plan not found or inactive.");
    }
    const expectedSku =
      input.storeProvider === "cafebazaar" ? plan.bazaarSku || plan.myketSku : plan.myketSku;
    if (expectedSku !== input.receipt.sku && plan.myketSku !== input.receipt.sku) {
      throw new PaymentVerificationError("Receipt SKU does not match selected subscription plan.");
    }

    const tokenHash = sha256Hex(`${input.storeProvider}:${input.receipt.purchaseToken}`);
    const existingByToken = await this.store.findPaymentByTokenHash(tokenHash);
    if (existingByToken) {
      throw new DuplicateTransactionError("Duplicate purchase token detected.");
    }
    const legacyTokenHash = sha256Hex(input.receipt.purchaseToken);
    if (input.storeProvider === "myket") {
      const legacyExisting = await this.store.findPaymentByTokenHash(legacyTokenHash);
      if (legacyExisting) {
        throw new DuplicateTransactionError("Duplicate purchase token detected.");
      }
    }
    const existingByOrder = await this.store.findPaymentByOrderId(input.receipt.orderId);
    if (existingByOrder) {
      throw new DuplicateTransactionError("Duplicate orderId detected.");
    }

    let discountAmountToman = 0;
    let finalAmountToman = plan.priceToman;
    let appliedDiscountId: string | undefined;
    let evaluatedDiscountObj: Awaited<ReturnType<DiscountService["evaluateCode"]>> | null = null;

    if (input.discountCode?.trim()) {
      evaluatedDiscountObj = await this.discountService.evaluateCode(
        input.discountCode,
        input.userId,
        plan.priceToman,
        now
      );
      discountAmountToman = evaluatedDiscountObj.discountAmountToman;
      finalAmountToman = evaluatedDiscountObj.finalAmountToman;
      appliedDiscountId = evaluatedDiscountObj.discount.id;
    }

    const encryptedReceipt = encryptSensitive(
      JSON.stringify({
        storeProvider: input.storeProvider,
        sku: input.receipt.sku,
        orderId: input.receipt.orderId,
        purchaseTime: input.receipt.purchaseTime,
      }),
      this.config.encryptionKeyHex
    );

    const verification =
      input.storeProvider === "cafebazaar"
        ? this.bazaarVerifier
          ? await this.bazaarVerifier.verifyWithBazaarServer(input.receipt)
          : { valid: false, reason: "CafeBazaar verifier is not configured on backend." }
        : await this.myketVerifier.verifyWithMyketServer(input.receipt);

    const storeLabelEn = input.storeProvider === "cafebazaar" ? "CafeBazaar" : "Myket";
    const storeLabelFa = input.storeProvider === "cafebazaar" ? "کافه‌بازار" : "مایکت";

    if (!verification.valid) {
      const failedPayment = await this.store.savePayment({
        id: crypto.randomUUID(),
        userId: input.userId,
        planCode: plan.code,
        provider: input.storeProvider,
        sku: input.receipt.sku,
        orderId: input.receipt.orderId,
        purchaseTokenHash: tokenHash,
        originalAmountToman: plan.priceToman,
        discountAmountToman,
        finalAmountToman,
        discountCodeId: appliedDiscountId,
        status: "failed",
        environment: input.receipt.environment,
        receiptPayloadEncrypted: encryptedReceipt,
        errorReason: verification.reason || "Server-side verification failed",
        createdAt: now,
      });

      await this.notificationService.sendNotification({
        userId: input.userId,
        type: "payment_failed",
        titleEn: "Payment Verification Failed",
        titleFa: "تأیید پرداخت ناموفق بود",
        bodyEn: failedPayment.errorReason || `${storeLabelEn} receipt could not be verified.`,
        bodyFa: `رسید پرداخت ${storeLabelFa} توسط سرور تأیید نشد.`,
      });

      throw new PaymentVerificationError(failedPayment.errorReason || "Payment verification failed");
    }

    // Expire or replace current active/trial subscriptions on upgrade/renewal
    const currentSubs = await this.store.listSubscriptionsByUser(input.userId);
    const activeSub = currentSubs.find(
      (s) => (s.status === "active" || s.status === "trial") && s.expiresAt.getTime() > now.getTime()
    );

    let startAt = now;
    let durationMs = plan.durationDays * 86_400_000;
    if (activeSub) {
      if (activeSub.planCode === plan.code && activeSub.status === "active") {
        // Renewal: extend from existing expiration date
        startAt = activeSub.startAt;
        durationMs =
          activeSub.expiresAt.getTime() - now.getTime() + plan.durationDays * 86_400_000;
      }
      await this.store.saveSubscription({
        ...activeSub,
        status: "expired",
        expiresAt: now,
      });
    }

    const paymentId = crypto.randomUUID();
    const subscription = await this.store.saveSubscription({
      id: crypto.randomUUID(),
      userId: input.userId,
      planCode: plan.code,
      status: "active",
      billingSource: input.storeProvider,
      startAt,
      expiresAt: new Date(now.getTime() + durationMs),
      autoRenew: input.autoRenew ?? false,
      paymentId,
      createdAt: now,
      updatedAt: now,
    });

    const payment = await this.store.savePayment({
      id: paymentId,
      userId: input.userId,
      subscriptionId: subscription.id,
      planCode: plan.code,
      provider: input.storeProvider,
      sku: input.receipt.sku,
      orderId: input.receipt.orderId,
      purchaseTokenHash: tokenHash,
      originalAmountToman: plan.priceToman,
      discountAmountToman,
      finalAmountToman,
      discountCodeId: appliedDiscountId,
      status: "verified",
      environment: input.receipt.environment,
      receiptPayloadEncrypted: encryptedReceipt,
      verifiedAt: now,
      createdAt: now,
    });

    if (evaluatedDiscountObj) {
      await this.discountService.markRedeemed(
        evaluatedDiscountObj.discount,
        input.userId,
        payment.id,
        discountAmountToman
      );
    }

    const rewardResult = await this.referralService.grantRewardOnQualifiedPurchase(input.userId, 7);
    if (rewardResult && rewardResult.status === "rewarded") {
      await this.notificationService.sendNotification({
        userId: rewardResult.referrerUserId,
        type: "referral_reward",
        titleEn: "Referral Reward Credited",
        titleFa: "پاداش دعوت دوستان واریز شد",
        bodyEn: `You earned +${rewardResult.rewardDays} bonus days from a referred subscription.`,
        bodyFa: `${rewardResult.rewardDays} روز اعتبار هدیه بابت خرید کاربر معرفی‌شده دریافت کردید.`,
      });
    }

    await this.notificationService.sendNotification({
      userId: input.userId,
      type: "payment_success",
      titleEn: "Payment Verified & Plan Activated",
      titleFa: "پرداخت تأیید و اشتراک فعال شد",
      bodyEn: `${plan.nameEn} via ${storeLabelEn} is active until ${subscription.expiresAt.toISOString().slice(0, 10)}.`,
      bodyFa: `اشتراک ${plan.nameFa} (${storeLabelFa}) با موفقیت فعال شد.`,
    });

    return { payment, subscription };
  }

  /**
   * Handles upgrade or downgrade transition rules.
   * - Upgrade: immediate switch when verified/paid or admin-assisted.
   * - Downgrade: schedules downgrade or switches immediately if free/admin.
   */
  async changePlan(input: {
    userId: string;
    targetPlanCode: PlanCode;
    billingSource: "myket" | "cafebazaar" | "admin" | "free";
    now?: Date;
  }): Promise<{ action: "upgraded" | "downgraded" | "unchanged"; subscription: SubscriptionRecord }> {
    const now = input.now ?? new Date();
    const targetPlan = await this.store.getPlan(input.targetPlanCode);
    if (!targetPlan) throw new Error("Target plan does not exist.");

    if (targetPlan.code !== "free" && input.billingSource === "free") {
      throw new Error("Paid plans cannot be activated with free billingSource.");
    }

    const subs = await this.store.listSubscriptionsByUser(input.userId);
    const active = subs.find(
      (s) => (s.status === "active" || s.status === "trial") && s.expiresAt.getTime() > now.getTime()
    );

    const currentRank = active ? PLAN_TIER_RANK[active.planCode] : 0;
    const targetRank = PLAN_TIER_RANK[targetPlan.code];
    const action =
      targetRank > currentRank ? "upgraded" : targetRank < currentRank ? "downgraded" : "unchanged";

    if (active) {
      await this.store.saveSubscription({
        ...active,
        status: targetPlan.code === "free" ? "cancelled" : "expired",
        expiresAt: now,
        cancellationReason: `Plan changed to ${targetPlan.code}`,
      });
    }

    const newSub = await this.store.saveSubscription({
      id: crypto.randomUUID(),
      userId: input.userId,
      planCode: targetPlan.code,
      status: "active",
      billingSource: input.billingSource,
      startAt: now,
      expiresAt: new Date(now.getTime() + targetPlan.durationDays * 86_400_000),
      autoRenew: false,
      createdAt: now,
      updatedAt: now,
    });

    return { action, subscription: newSub };
  }

  async cancelSubscription(
    userId: string,
    subscriptionId: string,
    reason?: string,
    now = new Date()
  ): Promise<SubscriptionRecord> {
    const subs = await this.store.listSubscriptionsByUser(userId);
    const target = subs.find((s) => s.id === subscriptionId);
    if (!target) throw new Error("Subscription not found.");
    if (target.status !== "active" && target.status !== "trial") {
      throw new Error("Only active or trial subscriptions can be cancelled.");
    }

    return this.store.saveSubscription({
      ...target,
      status: "cancelled",
      autoRenew: false,
      cancelledAt: now,
      cancellationReason: reason || "User requested cancellation",
    });
  }

  /**
   * Sweep job: automatically marks expired subscriptions and sends 3-day expiration reminders.
   */
  async processExpirationsAndReminders(now = new Date()): Promise<{
    expiredCount: number;
    remindedCount: number;
  }> {
    const allSubs = await this.store.listAllSubscriptions();
    let expiredCount = 0;
    let remindedCount = 0;

    for (const sub of allSubs) {
      if (sub.status !== "active" && sub.status !== "trial") continue;

      const remainingMs = sub.expiresAt.getTime() - now.getTime();
      if (remainingMs <= 0) {
        await this.store.saveSubscription({
          ...sub,
          status: "expired",
          autoRenew: false,
        });
        expiredCount++;
        await this.notificationService.sendNotification({
          userId: sub.userId,
          type: "subscription_expired",
          titleEn: "Subscription Expired",
          titleFa: "اشتراک شما منقضی شد",
          bodyEn: "Your InstaPilot AI subscription has expired. Renew to keep Pro automation running.",
          bodyFa: "اشتراک اینستاپایلوت شما منقضی شد. برای ادامه اتوماسیون تمدید کنید.",
        });
      } else if (remainingMs <= 3 * 86_400_000) {
        remindedCount++;
        const daysLeft = Math.ceil(remainingMs / 86_400_000);
        await this.notificationService.sendNotification({
          userId: sub.userId,
          type: "expiration_warning",
          titleEn: `Subscription Expiring in ${daysLeft} Day(s)`,
          titleFa: `هشدار انقضای اشتراک (${daysLeft} روز باقی‌مانده)`,
          bodyEn: "Renew now to avoid interruption to your Instagram DM and comment automation.",
          bodyFa: "برای جلوگیری از توقف اتوماسیون اینستاگرام، اشتراک خود را تمدید کنید.",
        });
      }
    }

    return { expiredCount, remindedCount };
  }

  async processRefund(paymentId: string, reason: string, now = new Date()): Promise<PaymentRecord> {
    const all = await this.store.listAllPayments();
    const payment = all.find((p) => p.id === paymentId);
    if (!payment) throw new Error("Payment not found.");
    if (payment.status !== "verified") {
      throw new Error("Only verified payments can be refunded.");
    }

    const updatedPayment = await this.store.savePayment({
      ...payment,
      status: "refunded",
      errorReason: reason,
      refundedAt: now,
    });

    if (payment.subscriptionId) {
      const subs = await this.store.listSubscriptionsByUser(payment.userId);
      const sub = subs.find((s) => s.id === payment.subscriptionId);
      if (sub) {
        await this.store.saveSubscription({
          ...sub,
          status: "revoked",
          expiresAt: now,
          cancellationReason: `Refunded: ${reason}`,
        });
      }
    }

    return updatedPayment;
  }

  async restoreMyketPurchases(input: {
    userId: string;
    receipts: MyketReceiptInput[];
    now?: Date;
  }): Promise<{
    restoredCount: number;
    activeSubscription: SubscriptionRecord | null;
    message: string;
  }> {
    return this.restoreStorePurchases({ ...input, storeProvider: "myket" });
  }

  async restoreStorePurchases(input: {
    userId: string;
    storeProvider?: StoreProvider;
    receipts: MyketReceiptInput[];
    now?: Date;
  }): Promise<{
    restoredCount: number;
    activeSubscription: SubscriptionRecord | null;
    message: string;
  }> {
    const now = input.now ?? new Date();
    const provider: StoreProvider = input.storeProvider ?? "myket";
    const user = await this.store.getUserById(input.userId);
    if (!user || user.status !== "active") {
      throw new Error("Active user account required.");
    }

    const plans = await this.store.listPlans();
    let restoredCount = 0;

    for (const receipt of input.receipts) {
      const plan = plans.find(
        (p) => (p.myketSku === receipt.sku || p.bazaarSku === receipt.sku) && p.code !== "free"
      );
      if (!plan) continue;

      const tokenHash = sha256Hex(`${provider}:${receipt.purchaseToken}`);
      const legacyTokenHash = sha256Hex(receipt.purchaseToken);
      const existingPayment =
        (await this.store.findPaymentByTokenHash(tokenHash)) ??
        (provider === "myket" ? await this.store.findPaymentByTokenHash(legacyTokenHash) : null);
      if (existingPayment) {
        if (existingPayment.userId !== input.userId) {
          throw new DuplicateTransactionError("Purchase receipt belongs to another account.");
        }
        if (existingPayment.status === "verified" && existingPayment.subscriptionId) {
          const subs = await this.store.listSubscriptionsByUser(input.userId);
          const sub = subs.find((s) => s.id === existingPayment.subscriptionId);
          if (sub && sub.expiresAt.getTime() > now.getTime() && sub.status !== "revoked") {
            if (sub.status === "cancelled") {
              await this.store.saveSubscription({ ...sub, status: "active" });
            }
            restoredCount++;
          }
        }
        continue;
      }

      try {
        await this.verifyStorePurchaseAndActivate({
          userId: input.userId,
          planCode: plan.code,
          storeProvider: provider,
          receipt,
          now,
        });
        restoredCount++;
      } catch {
        // Ignore individual invalid/expired receipts during batch restore
      }
    }

    const currentSubs = await this.store.listSubscriptionsByUser(input.userId);
    const activeSubscription =
      currentSubs.find(
        (s) => (s.status === "active" || s.status === "trial") && s.expiresAt.getTime() > now.getTime()
      ) ?? null;

    const storeName = provider === "cafebazaar" ? "CafeBazaar" : "Myket";
    return {
      restoredCount,
      activeSubscription,
      message:
        activeSubscription != null
          ? `Active ${activeSubscription.planCode} subscription synced.`
          : `No active paid subscriptions found for your ${storeName} purchases.`,
    };
  }
}
