import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { AppConfig } from "../src/config/env";
import { UserRecord } from "../src/models/types";
import { AdminAuthorizationError, AdminService } from "../src/modules/admin/adminService";
import { AnalyticsService } from "../src/modules/analytics/analyticsService";
import { MyketApiClient, MyketReceiptInput } from "../src/modules/billing/myketVerifier";
import { DiscountService } from "../src/modules/discounts/discountService";
import { EntitlementDeniedError, EntitlementService } from "../src/modules/entitlements/entitlementService";
import { NotificationService } from "../src/modules/notifications/notificationService";
import { ReferralService } from "../src/modules/referrals/referralService";
import {
  DuplicateTransactionError,
  PaymentVerificationError,
  SubscriptionService,
} from "../src/modules/subscriptions/subscriptionService";
import { InMemoryDataStore } from "../src/store/dataStore";

class StubMyketClient implements MyketApiClient {
  public nextValid = true;
  async verifyWithMyketServer(input: MyketReceiptInput) {
    if (!this.nextValid) {
      return { valid: false, purchaseState: 1, reason: "Myket API rejected purchase token." };
    }
    return { valid: true, purchaseState: 0, consumptionState: 0, developerPayload: input.orderId };
  }
}

const testConfig: AppConfig = {
  nodeEnv: "test",
  port: 4000,
  appMode: "production",
  databaseUrl: "",
  encryptionKeyHex: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  primaryAdminEmail: "mrsintpgoen@gmail.com",
  myketPackageName: "com.aistudio.instapilot.kpvxqr",
  myketClientId: "cid",
  myketClientSecret: "csec",
  myketRefreshToken: "rtok",
  myketRsaPublicKey: "",
  myketSandboxMode: false,
  rateLimitWindowMs: 60000,
  rateLimitMaxRequests: 100,
  firebaseProjectId: "demo-no-project",
};

describe("InstaPilot AI Commercial Backend Suite", () => {
  let store: InMemoryDataStore;
  let myket: StubMyketClient;
  let entitlementService: EntitlementService;
  let discountService: DiscountService;
  let referralService: ReferralService;
  let notificationService: NotificationService;
  let subscriptionService: SubscriptionService;
  let adminService: AdminService;
  let analyticsService: AnalyticsService;

  let alice: UserRecord;
  let bob: UserRecord;
  let primaryAdmin: UserRecord;

  beforeEach(async () => {
    store = new InMemoryDataStore();
    myket = new StubMyketClient();
    entitlementService = new EntitlementService(store);
    discountService = new DiscountService(store);
    referralService = new ReferralService(store);
    notificationService = new NotificationService(store);
    subscriptionService = new SubscriptionService(
      store,
      testConfig,
      myket,
      discountService,
      referralService,
      notificationService
    );
    adminService = new AdminService(
      store,
      testConfig.primaryAdminEmail,
      subscriptionService,
      notificationService
    );
    analyticsService = new AnalyticsService(store);

    alice = await store.saveUser({
      id: "user_alice",
      firebaseUid: "uid_alice",
      email: "alice@example.com",
      displayName: "Alice",
      role: "user",
      status: "active",
      referralCode: "ALICE-100",
      preferredLocale: "en",
      trialUsed: false,
      referralBonusDays: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    bob = await store.saveUser({
      id: "user_bob",
      firebaseUid: "uid_bob",
      email: "bob@example.com",
      displayName: "Bob",
      role: "user",
      status: "active",
      referralCode: "BOB-200",
      preferredLocale: "fa",
      trialUsed: false,
      referralBonusDays: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    primaryAdmin = await store.saveUser({
      id: "user_admin",
      firebaseUid: "uid_admin",
      email: "mrsintpgoen@gmail.com",
      displayName: "Primary Admin",
      role: "admin",
      status: "active",
      referralCode: "ADMIN-001",
      preferredLocale: "en",
      trialUsed: false,
      referralBonusDays: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  it("1. Payment verification & Subscription activation", async () => {
    myket.nextValid = false;
    await assert.rejects(
      () =>
        subscriptionService.verifyMyketPurchaseAndActivate({
          userId: alice.id,
          planCode: "pro_monthly",
          receipt: {
            sku: "instapilot_pro_monthly",
            orderId: "ord_fail_1",
            purchaseToken: "tok_fail_1",
            purchaseTime: Date.now(),
            environment: "production",
          },
        }),
      PaymentVerificationError
    );

    // Failed payment must NOT grant Pro access
    let ent = await entitlementService.getEffectiveEntitlement(alice.id);
    assert.equal(ent.plan.code, "free");

    myket.nextValid = true;
    const { payment, subscription } = await subscriptionService.verifyMyketPurchaseAndActivate({
      userId: alice.id,
      planCode: "pro_monthly",
      receipt: {
        sku: "instapilot_pro_monthly",
        orderId: "ord_ok_1",
        purchaseToken: "tok_ok_1",
        purchaseTime: Date.now(),
        environment: "production",
      },
    });
    assert.equal(payment.status, "verified");
    assert.equal(payment.finalAmountToman, 299000);
    assert.equal(subscription.status, "active");

    ent = await entitlementService.getEffectiveEntitlement(alice.id);
    assert.equal(ent.plan.code, "pro_monthly");
    assert.equal(ent.maxIgAccounts, 3);
  });

  it("2. Duplicate transaction protection", async () => {
    await subscriptionService.verifyMyketPurchaseAndActivate({
      userId: alice.id,
      planCode: "pro_monthly",
      receipt: {
        sku: "instapilot_pro_monthly",
        orderId: "ord_dup_1",
        purchaseToken: "tok_dup_1",
        purchaseTime: Date.now(),
        environment: "production",
      },
    });

    await assert.rejects(
      () =>
        subscriptionService.verifyMyketPurchaseAndActivate({
          userId: bob.id,
          planCode: "pro_monthly",
          receipt: {
            sku: "instapilot_pro_monthly",
            orderId: "ord_dup_2",
            purchaseToken: "tok_dup_1",
            purchaseTime: Date.now(),
            environment: "production",
          },
        }),
      DuplicateTransactionError
    );
  });

  it("3. Subscription expiration & reminder sweep", async () => {
    const start = new Date("2026-01-01T00:00:00Z");
    await subscriptionService.startThreeDayTrial(alice.id, "pro_monthly", start);

    // 2 days later -> still active, reminder sent
    const day2 = new Date("2026-01-03T00:00:00Z");
    const sweep1 = await subscriptionService.processExpirationsAndReminders(day2);
    assert.equal(sweep1.remindedCount, 1);
    assert.equal(sweep1.expiredCount, 0);

    // 4 days later -> expired, falls back to free entitlements
    const day4 = new Date("2026-01-05T00:00:00Z");
    const sweep2 = await subscriptionService.processExpirationsAndReminders(day4);
    assert.equal(sweep2.expiredCount, 1);

    const ent = await entitlementService.getEffectiveEntitlement(alice.id, day4);
    assert.equal(ent.plan.code, "free");
  });

  it("4. Plan upgrades and downgrades", async () => {
    await subscriptionService.verifyMyketPurchaseAndActivate({
      userId: alice.id,
      planCode: "pro_monthly",
      receipt: {
        sku: "instapilot_pro_monthly",
        orderId: "ord_upg_1",
        purchaseToken: "tok_upg_1",
        purchaseTime: Date.now(),
        environment: "production",
      },
    });

    const up = await subscriptionService.changePlan({
      userId: alice.id,
      targetPlanCode: "business_monthly",
      billingSource: "myket",
    });
    assert.equal(up.action, "upgraded");
    assert.equal((await entitlementService.getEffectiveEntitlement(alice.id)).maxIgAccounts, 10);

    const down = await subscriptionService.changePlan({
      userId: alice.id,
      targetPlanCode: "free",
      billingSource: "free",
    });
    assert.equal(down.action, "downgraded");
    assert.equal((await entitlementService.getEffectiveEntitlement(alice.id)).maxIgAccounts, 1);
  });

  it("5. Feature restrictions enforcement", async () => {
    await store.setConnectedIgCount(alice.id, 1);
    await assert.rejects(
      () => entitlementService.assertCanAddInstagramAccount(alice.id),
      EntitlementDeniedError
    );
    await assert.rejects(
      () => entitlementService.assertFeatureAccess(alice.id, "content_scheduling"),
      EntitlementDeniedError
    );
    await assert.rejects(
      () => entitlementService.assertCanAddTeamMember(alice.id),
      EntitlementDeniedError
    );
  });

  it("6. Administrator permissions RBAC", async () => {
    await assert.rejects(
      () => adminService.suspendUser(alice, bob.id, "Unauthorized attempt"),
      AdminAuthorizationError
    );

    const updatedPlan = await adminService.updatePlanConfig(primaryAdmin, "pro_quarterly", {
      priceToman: 749000,
    });
    assert.equal(updatedPlan.priceToman, 749000);

    const logs = await store.listAuditLogs();
    assert.equal(logs[0].action, "UPDATE_PLAN_CONFIG");
  });

  it("7. Referral rewards & anti-abuse", async () => {
    await assert.rejects(
      () => referralService.registerReferral(alice.id, alice.referralCode),
      /Self-referral/
    );

    await referralService.registerReferral(bob.id, alice.referralCode);
    await subscriptionService.verifyMyketPurchaseAndActivate({
      userId: bob.id,
      planCode: "pro_monthly",
      receipt: {
        sku: "instapilot_pro_monthly",
        orderId: "ord_ref_1",
        purchaseToken: "tok_ref_1",
        purchaseTime: Date.now(),
        environment: "production",
      },
    });

    const refreshedAlice = (await store.getUserById(alice.id))!;
    assert.equal(refreshedAlice.referralBonusDays, 7);

    // Duplicate reward must NOT double-credit
    await referralService.grantRewardOnQualifiedPurchase(bob.id, 7);
    assert.equal((await store.getUserById(alice.id))!.referralBonusDays, 7);
  });

  it("8. Discount codes (percentage, fixed, one-time, expiration)", async () => {
    await discountService.createCode({
      code: "INSTA20",
      discountType: "percentage",
      discountValue: 20,
      maxUses: 5,
      oneTimePerUser: true,
      campaignName: "Launch Campaign",
      expiresAt: new Date(Date.now() + 86_400_000),
    });

    const { payment } = await subscriptionService.verifyMyketPurchaseAndActivate({
      userId: alice.id,
      planCode: "pro_monthly",
      discountCode: "INSTA20",
      receipt: {
        sku: "instapilot_pro_monthly",
        orderId: "ord_disc_1",
        purchaseToken: "tok_disc_1",
        purchaseTime: Date.now(),
        environment: "production",
      },
    });
    assert.equal(payment.discountAmountToman, 59800);
    assert.equal(payment.finalAmountToman, 239200);

    // One-time reuse by same user must fail
    await assert.rejects(
      () => discountService.evaluateCode("INSTA20", alice.id, 299000),
      /already been redeemed/
    );

    // Real analytics reflects actual payment
    const report = await analyticsService.generateRevenueReport();
    assert.equal(report.totalRevenueToman, 239200);
    assert.equal(report.mostPopularPlan, "pro_monthly");
  });
});
