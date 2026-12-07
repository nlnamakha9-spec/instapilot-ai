import { AppConfig } from "../../config/env";
import { verifyRsaSha1Signature } from "../../utils/crypto";

export interface BazaarReceiptInput {
  sku: string;
  orderId: string;
  purchaseToken: string;
  purchaseTime: number;
  signedPayload?: string;
  signature?: string;
  environment: "production" | "demo_sandbox";
}

export interface BazaarVerificationResult {
  valid: boolean;
  consumptionState?: number;
  purchaseState?: number;
  developerPayload?: string;
  reason?: string;
}

export interface BazaarApiClient {
  verifyWithBazaarServer(input: BazaarReceiptInput): Promise<BazaarVerificationResult>;
}

/**
 * Official CafeBazaar Developer API v2 verifier.
 * Production mode requires valid CafeBazaar OAuth2 credentials and verifies via:
 *   POST https://pardakht.cafebazaar.ir/devapi/v2/auth/token/
 *   GET  https://pardakht.cafebazaar.ir/devapi/v2/api/validate/{packageName}/inapp/{sku}/purchases/{purchaseToken}/
 */
export class OfficialCafeBazaarVerifier implements BazaarApiClient {
  constructor(private readonly config: AppConfig) {}

  async verifyWithBazaarServer(input: BazaarReceiptInput): Promise<BazaarVerificationResult> {
    if (!input.purchaseToken || !input.sku || !input.orderId) {
      return { valid: false, reason: "Missing sku, orderId, or purchaseToken." };
    }

    // Optional RSA-SHA1 signature verification when client supplies signed IAB payload
    if (this.config.bazaarRsaPublicKey && input.signedPayload && input.signature) {
      const rsaOk = verifyRsaSha1Signature(
        input.signedPayload,
        input.signature,
        this.config.bazaarRsaPublicKey
      );
      if (!rsaOk) {
        return { valid: false, reason: "Invalid CafeBazaar RSA signature." };
      }
    }

    // Never grant production entitlements using sandbox receipts unless explicitly enabled
    if (input.environment === "demo_sandbox") {
      if (!this.config.bazaarSandboxMode) {
        return {
          valid: false,
          reason: "CafeBazaar sandbox receipts are rejected in production mode.",
        };
      }
      return {
        valid: true,
        purchaseState: 0,
        consumptionState: 0,
        developerPayload: "bazaar_sandbox_verified",
      };
    }

    if (
      !this.config.bazaarClientId ||
      !this.config.bazaarClientSecret ||
      !this.config.bazaarRefreshToken
    ) {
      return {
        valid: false,
        reason: "CafeBazaar server credentials are not configured on backend.",
      };
    }

    const tokenRes = await fetch("https://pardakht.cafebazaar.ir/devapi/v2/auth/token/", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: this.config.bazaarClientId,
        client_secret: this.config.bazaarClientSecret,
        refresh_token: this.config.bazaarRefreshToken,
      }),
    });

    if (!tokenRes.ok) {
      return { valid: false, reason: `CafeBazaar OAuth exchange failed (${tokenRes.status}).` };
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      return { valid: false, reason: "CafeBazaar access_token missing in OAuth response." };
    }

    const verifyUrl = `https://pardakht.cafebazaar.ir/devapi/v2/api/validate/${encodeURIComponent(
      this.config.bazaarPackageName
    )}/inapp/${encodeURIComponent(input.sku)}/purchases/${encodeURIComponent(
      input.purchaseToken
    )}/`;

    const verifyRes = await fetch(verifyUrl, {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });

    if (!verifyRes.ok) {
      return {
        valid: false,
        reason: `CafeBazaar receipt verification rejected (${verifyRes.status}).`,
      };
    }

    const data = (await verifyRes.json()) as {
      purchaseState?: number;
      consumptionState?: number;
      developerPayload?: string;
    };

    // CafeBazaar purchaseState == 0 means Purchased (1 = Refunded/Cancelled)
    if (data.purchaseState !== 0) {
      return {
        valid: false,
        purchaseState: data.purchaseState,
        reason: `CafeBazaar purchaseState is not purchased (${data.purchaseState}).`,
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
