import crypto from "node:crypto";
import { DiscountCodeRecord, DiscountType } from "../../models/types";
import { DataStore } from "../../store/dataStore";

export interface DiscountEvaluation {
  discount: DiscountCodeRecord;
  discountAmountToman: number;
  finalAmountToman: number;
}

export class DiscountService {
  constructor(private readonly store: DataStore) {}

  async createCode(input: {
    code: string;
    discountType: DiscountType;
    discountValue: number;
    maxUses: number;
    oneTimePerUser: boolean;
    campaignName: string;
    expiresAt: Date;
  }): Promise<DiscountCodeRecord> {
    const normalized = input.code.trim().toUpperCase();
    if (normalized.length < 3 || normalized.length > 40) {
      throw new Error("Discount code must be between 3 and 40 characters.");
    }
    if (input.discountType === "percentage" && (input.discountValue < 1 || input.discountValue > 100)) {
      throw new Error("Percentage discount must be between 1 and 100.");
    }
    if (input.discountValue <= 0) {
      throw new Error("Discount value must be positive.");
    }

    return this.store.saveDiscount({
      id: crypto.randomUUID(),
      code: normalized,
      discountType: input.discountType,
      discountValue: input.discountValue,
      maxUses: input.maxUses,
      currentUses: 0,
      oneTimePerUser: input.oneTimePerUser,
      campaignName: input.campaignName,
      expiresAt: input.expiresAt,
      isActive: true,
      createdAt: new Date(),
    });
  }

  async evaluateCode(
    rawCode: string,
    userId: string,
    originalPriceToman: number,
    now = new Date()
  ): Promise<DiscountEvaluation> {
    const code = await this.store.getDiscountByCode(rawCode);
    if (!code || !code.isActive) {
      throw new Error("Discount code is invalid or inactive.");
    }
    if (code.expiresAt.getTime() <= now.getTime()) {
      throw new Error("Discount code has expired.");
    }
    if (code.currentUses >= code.maxUses) {
      throw new Error("Discount code usage limit has been reached.");
    }
    if (code.oneTimePerUser) {
      const alreadyUsed = await this.store.hasUserRedeemedDiscount(code.id, userId);
      if (alreadyUsed) {
        throw new Error("Discount code has already been redeemed by this user.");
      }
    }

    const discountAmountToman =
      code.discountType === "percentage"
        ? Math.floor((originalPriceToman * code.discountValue) / 100)
        : Math.min(originalPriceToman, code.discountValue);

    const finalAmountToman = Math.max(0, originalPriceToman - discountAmountToman);

    return {
      discount: code,
      discountAmountToman,
      finalAmountToman,
    };
  }

  async markRedeemed(
    discount: DiscountCodeRecord,
    userId: string,
    paymentId: string,
    discountToman: number
  ): Promise<void> {
    await this.store.recordDiscountRedemption(discount.id, userId, paymentId, discountToman);
    await this.store.saveDiscount({
      ...discount,
      currentUses: discount.currentUses + 1,
    });
  }
}
