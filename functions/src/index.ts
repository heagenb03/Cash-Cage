import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions';
import * as admin from 'firebase-admin';
import { defineBoolean } from 'firebase-functions/params';
import { appCheckGate } from './appCheckGate';
import { deleteAccount, deleteAuthUserTolerant, removeDeletionMarker, writeDeletionMarker } from './accountDeletion';
import { deleteSharedGamesForOwner } from './sharedGamesCleanup';
import {
  isFirestoreNotFound,
  isWebhookTestEvent,
  lookupProEntitlementDetailed,
  syncTiers,
  webhookPreflight,
} from './entitlement';
import type { Tier, TierWriteOutcome } from './entitlement';

admin.initializeApp();

const enforceDeleteUserData = defineBoolean('APPCHECK_ENFORCE_DELETE_USER_DATA', { default: false });

// ---------------------------------------------------------------------------
// deleteUserData — called by the client when a user deletes their account.
// Performs (in order, via deleteAccount in accountDeletion.ts):
//   0. Write the /deletedUsers/{uid} marker; firestore.rules then refuses
//      client creates/updates for this uid. Removed again if any later step
//      fails, so a failed deletion leaves the account usable.
//   1. Cancel the RevenueCat subscription (delete subscriber record)
//   2. Delete the user's /sharedGames documents (top-level; the recursiveDelete
//      below does not reach them)
//   3. Recursively delete all Firestore data under /users/{uid}
//   4. Delete the Firebase Auth user
// ---------------------------------------------------------------------------
// The secret MUST be declared here or firebase-functions v2 never mounts it
// into process.env and cancelRevenueCatSubscriber silently skips (bug-355).
export const deleteUserData = onCall({ secrets: ['REVENUECAT_SECRET_API_KEY'] }, async (request) => {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Must be signed in.');
  }

  appCheckGate({ fn: 'deleteUserData', app: request.app, data: request.data, enforce: enforceDeleteUserData.value(), log: logger.info });

  const uid = request.auth.uid;
  const db = admin.firestore();

  try {
    await deleteAccount({
      writeMarker: () =>
        writeDeletionMarker(db, uid, new Date(), () => admin.firestore.FieldValue.serverTimestamp()),
      // 1. Cancel RevenueCat subscription — delete the subscriber record so the
      //    user is not billed after account deletion (GDPR Article 17 compliance).
      cancelRevenueCat: () => cancelRevenueCatSubscriber(uid),
      // 2. Delete this user's /sharedGames documents. That collection is TOP
      //    LEVEL, so the recursiveDelete below never reaches it — an account
      //    deletion would otherwise leave player names, amounts and payment
      //    handles readable by anyone holding the URL. Same GDPR Article 17
      //    obligation the RevenueCat cancellation above cites.
      //
      //    BEFORE admin.auth().deleteUser and inside this try, so a failure
      //    surfaces as the HttpsError below rather than silently leaving data
      //    behind after the auth record is already gone.
      deleteShares: async () => {
        const deletedShares = await deleteSharedGamesForOwner(db, uid);
        if (deletedShares > 0) {
          logger.info(`deleteUserData: deleted ${deletedShares} shared game(s) for ${uid}`);
        }
      },
      // 3. Recursively delete Firestore documents under /users/{uid}
      deleteUserTree: () => db.recursiveDelete(db.doc(`users/${uid}`)),
      // 4. Delete the Firebase Auth user
      deleteAuthUser: () => deleteAuthUserTolerant(() => admin.auth().deleteUser(uid)),
      removeMarker: () => removeDeletionMarker(db, uid),
      logError: (msg, err) => logger.error(msg, err),
    });
  } catch (error) {
    logger.error(`Failed to fully delete user ${uid}`, error);
    throw new HttpsError('internal', 'Account deletion failed. Please contact support.');
  }

  return { success: true };
});

// ---------------------------------------------------------------------------
// revenuecatWebhook — receives RevenueCat subscription events and updates
// the Firestore user document's tier field.
//
// Security:
//   1. Verifies the Authorization header matches the shared webhook secret
//      configured in the RevenueCat dashboard → Project → Webhooks.
//   2. Double-checks with the RevenueCat REST API before writing tier: "pro"
//      to prevent forged webhook attacks.
//
// Required Firebase secrets (set via Firebase Secret Manager or CLI):
//   REVENUECAT_WEBHOOK_AUTH_KEY   — shared secret from RC dashboard
//   REVENUECAT_SECRET_API_KEY     — V1 secret key for server-to-server calls
// ---------------------------------------------------------------------------
export const revenuecatWebhook = onRequest(
  { secrets: ['REVENUECAT_WEBHOOK_AUTH_KEY', 'REVENUECAT_SECRET_API_KEY'] },
  async (req, res) => {
    // Only accept POST requests
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    // 1. Verify Authorization header
    const pre = webhookPreflight(
      req.headers['authorization'],
      process.env.REVENUECAT_WEBHOOK_AUTH_KEY,
      req.body,
    );
    if (!pre.ok) {
      // The raw app_user_id is attacker-chosen text, so a rejected id is never logged.
      if (pre.warn) logger.warn(pre.warn, { status: pre.status });
      res.status(pre.status).json(pre.body);
      return;
    }
    const { ids, eventType } = pre;
    const uidList = ids.join(',');
    logger.info(`revenuecatWebhook: event=${eventType} uid=${uidList}`);

    if (isWebhookTestEvent(eventType)) {
      logger.info('revenuecatWebhook: TEST event acknowledged, no write');
      res.status(200).json({ success: true, test: true });
      return;
    }

    // 3. Write tier to Firestore — only the Cloud Function can do this
    //    (enforced by Firestore security rules that block client tier writes)
    const writeTier = async (uid: string, tier: Tier): Promise<TierWriteOutcome> => {
      try {
        await admin.firestore().doc(`users/${uid}`).update({
          tier,
          tierUpdatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      } catch (err) {
        if (isFirestoreNotFound(err)) {
          // Never create the user doc here; a 200 stops RevenueCat retrying a doc that is not coming.
          logger.warn(`revenuecatWebhook: no user doc for uid=${uid}, event=${eventType}; not writing`);
          return 'no-user-doc';
        }
        throw err;
      }
      logger.info(`revenuecatWebhook: set tier=${tier} for uid=${uid}`);
      return 'written';
    };

    try {
      // 2. Double-check with the RevenueCat REST API (defense in depth)
      const rcSecretKey = process.env.REVENUECAT_SECRET_API_KEY;
      let outcomes: TierWriteOutcome[];

      if (rcSecretKey) {
        // A TRANSFER names both accounts; each one's tier comes from its own lookup.
        const synced = await syncTiers(
          ids,
          (uid) => lookupProEntitlementDetailed(uid, rcSecretKey, new Date()),
          writeTier,
        );
        if (!synced.ok) {
          // Never write a tier from a failed lookup; RevenueCat retries a 5xx.
          // The Error goes in its own argument: the logger copies only own enumerable
          // props, so inside the object it serializes as `{}`.
          logger.warn(
            'revenuecatWebhook: RC lookup failed, not writing tier',
            ...(synced.lookup.error ? [synced.lookup.error] : []),
            { status: 500, rcStatus: synced.lookup.status },
          );
          res.status(500).json({ error: 'Entitlement lookup failed' });
          return;
        }
        outcomes = synced.results.map((r) => r.outcome);
      } else if (eventType === 'TRANSFER') {
        // Without the lookup there is no way to know which side holds Pro; write nothing.
        logger.warn('revenuecatWebhook: TRANSFER without RC secret, not writing');
        res.status(200).json({ success: true, skipped: 'no-secret' });
        return;
      } else {
        // Secret not configured — determine from event type as a fallback
        const proEvents = [
          'INITIAL_PURCHASE',
          'RENEWAL',
          'PRODUCT_CHANGE',
          'BILLING_ISSUE_RESOLVED',
          'UNCANCELLATION',
          'NON_RENEWING_PURCHASE',
        ];
        outcomes = [await writeTier(ids[0], proEvents.includes(eventType) ? 'pro' : 'free')];
      }

      if (outcomes.length === 1 && outcomes[0] === 'no-user-doc') {
        res.status(200).json({ success: true, skipped: 'no-user-doc' });
        return;
      }
      res.status(200).json({ success: true });
    } catch (error) {
      logger.error(`revenuecatWebhook: failed to process event for uid=${uidList}`, error);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
);

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Cancel (delete) the RevenueCat subscriber record for the given Firebase UID.
 * This stops future billing after account deletion.
 *
 * NOTE: This deletes the subscriber record. Active App Store / Play Store
 * subscriptions managed by the platform are not forcefully refunded — the user
 * should cancel via the platform if they want a refund for an unused period.
 */
async function cancelRevenueCatSubscriber(uid: string): Promise<void> {
  const rcSecretKey = process.env.REVENUECAT_SECRET_API_KEY;

  if (!rcSecretKey) {
    logger.warn('cancelRevenueCatSubscriber: REVENUECAT_SECRET_API_KEY not configured — skipping RC cancellation');
    return;
  }

  try {
    const response = await fetch(
      `https://api.revenuecat.com/v1/subscribers/${uid}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${rcSecretKey}` },
      }
    );

    if (!response.ok && response.status !== 404) {
      // 404 = subscriber not found (user never purchased) — not an error
      logger.warn(`cancelRevenueCatSubscriber: RC returned ${response.status} for uid=${uid}`);
    }
  } catch (error) {
    // Log but do not throw — missing RC cleanup should not block account deletion
    logger.warn(`cancelRevenueCatSubscriber: failed for uid=${uid}`, error);
  }
}

export { submitReport } from './submitReport';
