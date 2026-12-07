import { AppConfig } from "../../config/env";
import { verifyRsaSha1Signature } from "../../utils/crypto";

export interface MyketReceiptInput {
  sku: string;
  orderId: string;
  purchaseToken: string;
  purchaseTime: number;
  signedPayload?: string;
  signature?: string;
  environment: "production" | "demo_sandbox";
}

export interface MyketVerificationResult {
  valid: boolean;
  consumptionState?: number;
  purchaseState?: number;
  developerPayload?: string;
  reason?: string;
}

export interface MyketApiClient {
  verifyWithMyketServer(input: MyketReceiptInput): Promise<MyketVerificationResult>;
}

/**
 * Official Myket Developer API v2 verifier.
 * Production mode requires valid Myket OAuth credentials and calls Myket's REST API:
 *   GET https://developer.myket.ir/api/applications/{packageName}/purchases/products/{sku}/tokens/{purchaseToken}
 */
export class OfficialMyketVerifier implements MyketApiClient {
  constructor(private readonly config: AppConfig) {}

  async verifyWithMyketServer(input: MyketReceiptInput): Promise<MyketVerificationResult> {
    if (!input.purchaseToken || !input.sku || !input.orderId) {
      return { valid: false, reason: "Missing sku, orderId, or purchaseToken." };
    }

    // Optional RSA signature check when client passes IAB signed payload
    if (this.config.myketRsaPublicKey && input.signedPayload && input.signature) {
      const rsaOk = verifyRsaSha1Signature(
        input.signedPayload,
        input.signature,
        this.config.myketRsaPublicKey
      );
      if (!rsaOk) {
        return { valid: false, reason: "Invalid Myket RSA signature." };
      }
    }

    // Never grant production entitlements using demo/sandbox receipts
    if (input.environment === "demo_sandbox") {
      if (!this.config.myketSandboxMode) {
        return {
          valid: false,
          reason: "Sandbox receipts are rejected in production mode.",
        };
      }
      return {
        valid: true,
        purchaseState: 0,
        consumptionState: 0,
        developerPayload: "myket_sandbox_verified",
      };
    }

    if (!this.config.myketClientId || !this.config.myketClientSecret || !this.config.myketRefreshToken) {
      return {
        valid: false,
        reason: "Myket server credentials are not configured on backend.",
      };
    }

    // Exchange refresh token for Myket access token
    const tokenRes = await fetch("https://developer.myket.ir/api/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: this.config.myketClientId,
        client_secret: this.config.myketClientSecret,
        refresh_token: this.config.myketRefreshToken,
      }),
    });

    if (!tokenRes.ok) {
      return { valid: false, reason: `Myket OAuth exchange failed (${tokenRes.status}).` };
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      return { valid: false, reason: "Myket access_token missing in OAuth response." };
    }

    const verifyUrl = `https://developer.myket.ir/api/applications/${encodeURIComponent(
      this.config.myketPackageName
    )}/purchases/products/${encodeURIComponent(input.sku)}/tokens/${encodeURIComponent(
      input.purchaseToken
    )}`;

    const verifyRes = await fetch(verifyUrl, {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });

    if (!verifyRes.ok) {
      return { valid: false, reason: `Myket receipt verification rejected (${verifyRes.status}).` };
    }

    const data = (await verifyRes.json()) as {
      purchaseState?: number;
      consumptionState?: number;
      developerPayload?: string;
    };

    // Myket purchaseState == 0 means Purchased (1 = Canceled, 2 = Refunded)
    if (data.purchaseState !== 0) {
      return {
        valid: false,
        purchaseState: data.purchaseState,
        reason: `Myket purchaseState is not purchased (${data.purchaseState}).`,
      };
    }

    return {
      valid: true,
      purchaseState: data.purchaseState,
      consumptionState: data.consumptionState,
      developerPayload: data.developerPayload,
    };
  }
}
