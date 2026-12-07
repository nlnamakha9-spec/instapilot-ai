import { NextFunction, Request, Response } from "express";
import * as admin from "firebase-admin";
import { AppConfig } from "../config/env";
import { UserRecord } from "../models/types";
import { ReferralService } from "../modules/referrals/referralService";
import { DataStore } from "../store/dataStore";

export interface AuthenticatedRequest extends Request {
  authUser?: UserRecord;
}

export function createAuthMiddleware(
  store: DataStore,
  config: AppConfig,
  referralService: ReferralService
) {
  return async function authenticate(
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader?.startsWith("Bearer ")) {
        res.status(401).json({ error: "Missing Bearer authorization token." });
        return;
      }

      const idToken = authHeader.slice("Bearer ".length).trim();
      if (admin.apps.length === 0) {
        res.status(503).json({ error: "Firebase Admin SDK is not initialized on backend." });
        return;
      }

      const decoded = await admin.auth().verifyIdToken(idToken, true);
      if (!decoded.email || decoded.email_verified !== true) {
        res.status(403).json({ error: "Verified Google account email is required." });
        return;
      }

      let user = await store.getUserByFirebaseUid(decoded.uid);
      if (!user) {
        const isPrimaryAdmin = decoded.email.toLowerCase() === config.primaryAdminEmail;
        user = await store.saveUser({
          id: "",
          firebaseUid: decoded.uid,
          email: decoded.email.toLowerCase(),
          displayName: decoded.name || decoded.email.split("@")[0],
          role: isPrimaryAdmin ? "admin" : "user",
          status: "active",
          referralCode: referralService.generateUniqueCode(decoded.name || decoded.uid),
          preferredLocale: "fa",
          trialUsed: false,
          referralBonusDays: 0,
          bonusAiCredits: 0,
          childDirectedAds: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }

      if (user.status === "suspended" || user.status === "deleted") {
        res.status(403).json({ error: `Account is ${user.status}.` });
        return;
      }

      req.authUser = user;
      next();
    } catch {
      res.status(401).json({ error: "Invalid or expired Firebase ID token." });
    }
  };
}

export function requirePrimaryAdmin(config: AppConfig) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const user = req.authUser;
    if (
      !user ||
      user.role !== "admin" ||
      user.email.toLowerCase() !== config.primaryAdminEmail.toLowerCase()
    ) {
      res.status(403).json({ error: "Forbidden: primary administrator access only." });
      return;
    }
    next();
  };
}
