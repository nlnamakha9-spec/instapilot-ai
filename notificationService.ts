import crypto from "node:crypto";
import * as admin from "firebase-admin";
import { NotificationPreferences, NotificationRecord, defaultNotificationPreferences } from "../../models/types";
import { DataStore } from "../../store/dataStore";

export type NotificationEventType =
  | "payment_success"
  | "payment_failed"
  | "subscription_activated"
  | "expiration_warning"
  | "subscription_expired"
  | "referral_reward"
  | "promo_announcement"
  | "security_alert"
  | "content_published"
  | "publish_reminder"
  | "publish_success"
  | "publish_error"
  | "account_status"
  | "system_notice";

function isCategoryEnabled(type: NotificationEventType, prefs: NotificationPreferences): boolean {
  switch (type) {
    case "publish_reminder":
      return prefs.publishReminder;
    case "content_published":
    case "publish_success":
      return prefs.publishSuccess;
    case "publish_error":
      return prefs.publishError;
    case "expiration_warning":
    case "subscription_expired":
    case "subscription_activated":
      return prefs.subscriptionExpiry;
    case "account_status":
      return prefs.accountStatus;
    case "security_alert":
      return prefs.securityAlert;
    case "promo_announcement":
    case "system_notice":
    case "referral_reward":
      return prefs.systemNotice;
    case "payment_success":
    case "payment_failed":
    default:
      return true;
  }
}

export class NotificationService {
  constructor(private readonly store: DataStore) {}

  async sendNotification(input: {
    userId: string;
    type: NotificationEventType;
    titleEn: string;
    titleFa: string;
    bodyEn: string;
    bodyFa: string;
  }): Promise<NotificationRecord> {
    const user = await this.store.getUserById(input.userId);
    const prefs = user?.notificationPrefs ?? defaultNotificationPreferences();
    const pushAllowed = isCategoryEnabled(input.type, prefs);

    let fcmMessageId: string | undefined;

    if (pushAllowed && user?.fcmToken && admin.apps.length > 0) {
      const isFa = user.preferredLocale === "fa" || user.preferredLocale === "ar";
      try {
        fcmMessageId = await admin.messaging().send({
          token: user.fcmToken,
          notification: {
            title: isFa ? input.titleFa : input.titleEn,
            body: isFa ? input.bodyFa : input.bodyEn,
          },
          data: {
            type: input.type,
            userId: input.userId,
          },
        });
      } catch {
        // Non-fatal if device FCM token is stale or unconfigured in test
      }
    }

    return this.store.saveNotification({
      id: crypto.randomUUID(),
      userId: input.userId,
      type: input.type,
      titleEn: input.titleEn,
      titleFa: input.titleFa,
      bodyEn: input.bodyEn,
      bodyFa: input.bodyFa,
      fcmMessageId,
      isRead: false,
      createdAt: new Date(),
    });
  }
}
