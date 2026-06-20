import { getClient } from '@repo/database';

/**
 * 033 — the contact-channel send tick + reminder ticks (Art. VII). Self-contained worker orchestration
 * (mirrors the api `RunSendTick`/`FireDueReminders` use cases, which carry the authoritative unit tests).
 * The default notifier is a logging/no-op delivery until a vendor is provisioned (research D2): a claimed
 * `queued` contact attempt with a deliverable address is marked `sent`; consent / suppression / address
 * gates record a terminal `suppressed` attempt and nothing leaves the system.
 */

type DbClient = ReturnType<typeof getClient>;

const REPLAY_NONE = null;

/** Claim queued contact attempts (FOR UPDATE SKIP LOCKED) and run each through the default notifier. */
export const runSendTick = async (
  db: DbClient = getClient('primary'),
  max = 50,
): Promise<{ processed: number }> => {
  const limit = Math.min(Math.max(max, 1), 500);
  const claimed = await db.$queryRawUnsafe<Array<{ id: string }>>(
    `SELECT id FROM "delivery_attempt"
       WHERE status = 'queued' AND channel <> 'in_app'
       ORDER BY updated_at
       LIMIT ${limit}
       FOR UPDATE SKIP LOCKED`,
  );
  if (claimed.length === 0) return { processed: 0 };

  let processed = 0;
  for (const { id } of claimed) {
    const attempt = await db.deliveryAttempt.findUnique({ where: { id } });
    if (attempt === null) continue;
    await sendOne(db, attempt);
    processed += 1;
  }
  return { processed };
};

const sendOne = async (
  db: DbClient,
  attempt: {
    id: string;
    tenantId: string;
    recipientId: string;
    channel: string;
    attempts: number;
  },
): Promise<void> => {
  const suppress = (reason: string): Promise<unknown> =>
    db.deliveryAttempt.update({
      where: { id: attempt.id },
      data: { status: 'suppressed', reason },
    });

  // Resolve the deliverable address (email = verified account email; push token owned by 032 → none yet).
  const acct = await db.account.findFirst({
    where: { id: attempt.recipientId, tenantId: attempt.tenantId },
    select: { email: true, emailVerified: true },
  });
  const address = attempt.channel === 'email' ? (acct?.emailVerified ? acct.email : null) : null;
  if (address === null || address === undefined || address === '') {
    await suppress('no_address');
    return;
  }

  // Consent gate (contact_details). Absent grant → suppressed(no_consent); nothing leaves the system.
  if (!(await consentGranted(db, attempt.tenantId, attempt.recipientId))) {
    await suppress('no_consent');
    return;
  }

  // Suppression list.
  const suppressed = await db.suppressionEntry.findUnique({
    where: {
      tenantId_channel_address: {
        tenantId: attempt.tenantId,
        channel: attempt.channel,
        address,
      },
    },
  });
  if (suppressed !== null) {
    await suppress('suppressed_address');
    return;
  }

  // Default logging notifier: "deliver" by marking sent with a synthetic provider id (no PII logged).
  await db.deliveryAttempt.update({
    where: { id: attempt.id },
    data: {
      status: 'sent',
      address,
      providerMessageId: `log-${attempt.channel}-${attempt.recipientId}`,
      attempts: attempt.attempts + 1,
      lastError: REPLAY_NONE,
    },
  });
};

/**
 * Minimal consent check mirroring 009's `isGranted(tenant, subject, 'contact_details')` semantics: the
 * latest record for the purpose must be a grant, and the subject must not be crypto-shredded. The
 * authoritative gate lives in the api ConsentService; this worker-side check reads the same ledger table.
 */
const consentGranted = async (
  db: DbClient,
  tenantId: string,
  subjectId: string,
): Promise<boolean> => {
  const shredded = await db.cryptoShredKey.findFirst({
    where: { tenantId, subjectId, destroyedAt: { not: null } },
    select: { id: true },
  });
  if (shredded !== null) return false;
  const latest = await db.consentRecord.findFirst({
    where: { tenantId, subjectId, purpose: 'contact_details' },
    orderBy: { createdAt: 'desc' },
    select: { granted: true },
  });
  return latest?.granted === true;
};
