import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import {
  InvalidMfaCodeError,
  LastFactorError,
  MfaAlreadyEnrolledError,
  MfaNotActiveError,
  MfaNotPendingError,
} from '../domain/errors';
import type {
  FederationRepository,
  MfaEnrollmentRecord,
  MfaRepository,
  SecretBoxPort,
  TotpPort,
} from '../domain/ports';
import { RecoveryCodeSet } from '../domain/recovery-code-set';
import { MfaService } from './mfa.service';

const secretBox: SecretBoxPort = {
  seal: (p) => Buffer.from(`enc:${p}`),
  open: (c) => c.toString().slice(4),
};

// A trivial deterministic TOTP fake: the "valid" code is the literal '123456'.
const totp: TotpPort = {
  generateSecret: () => 'SEED',
  otpauthUri: () => 'otpauth://totp/Lumen:a?secret=SEED',
  qrSvg: async () => '<svg/>',
  verify: (_secret, code) => code === '123456',
};

class FakeMfaRepo implements MfaRepository {
  enrollment: (MfaEnrollmentRecord & { tenantId: string; accountId: string }) | null = null;
  codes: { hash: string; generationId: string; usedAt: Date | null }[] = [];
  events: string[] = [];

  async createPending(input: {
    id: string;
    tenantId: string;
    accountId: string;
    secretCiphertext: Buffer;
  }) {
    if (this.enrollment) return false;
    this.enrollment = {
      id: input.id,
      tenantId: input.tenantId,
      accountId: input.accountId,
      secretCiphertext: input.secretCiphertext,
      confirmedAt: null,
    };
    return true;
  }
  async findEnrollment(_t: string, _a: string) {
    return this.enrollment;
  }
  async confirm(_t: string, _a: string, now: Date, event: { name: string }) {
    if (this.enrollment) this.enrollment.confirmedAt = now;
    this.events.push(event.name);
  }
  async removeEnrollment(_t: string, _a: string, event: { name: string }) {
    this.enrollment = null;
    this.codes = [];
    this.events.push(event.name);
  }
  async replaceRecoveryCodes(input: {
    generationId: string;
    hashes: readonly string[];
    event: { name: string };
  }) {
    this.codes = input.hashes.map((hash) => ({
      hash,
      generationId: input.generationId,
      usedAt: null,
    }));
    this.events.push(input.event.name);
  }
  async remainingRecoveryCodes() {
    if (this.codes.length === 0) return 0;
    const latest = this.codes[this.codes.length - 1]!.generationId;
    return this.codes.filter((c) => c.generationId === latest && c.usedAt === null).length;
  }
  async claimRecoveryCode(
    _t: string,
    _a: string,
    codeHash: string,
    now: Date,
    event: { name: string },
  ) {
    const latest = this.codes.at(-1)?.generationId;
    const row = this.codes.find(
      (c) => c.hash === codeHash && c.usedAt === null && c.generationId === latest,
    );
    if (!row) return false;
    row.usedAt = now;
    this.events.push(event.name);
    return true;
  }
}

const federationRepo = (links: number): Pick<FederationRepository, 'listLinks'> => ({
  listLinks: async () =>
    Array.from({ length: links }, (_v, i) => ({
      id: `l${i}`,
      accountId: 'a1',
      providerId: 'p',
      externalSubject: 's',
      providerDisplayName: 'P',
      linkedAt: new Date(),
    })),
});

// A deterministic stand-in for the keyed hasher: normalize like the real adapter, then prefix-mark.
const hasher = { hash: (c: string) => `h:${RecoveryCodeSet.normalize(c)}` };
const ID = { uuid: () => randomUUID() };
const CLOCK = { now: () => new Date('2026-06-20T12:00:00Z') };
const actor: Principal = { accountId: 'a1', tenantId: 't1', role: 'learner' };

const make = (mfa: FakeMfaRepo, links = 0) =>
  new MfaService(
    mfa,
    federationRepo(links) as FederationRepository,
    totp,
    secretBox,
    hasher,
    ID,
    CLOCK,
  );

describe('MfaService (040 FR-008/009/010)', () => {
  let mfa: FakeMfaRepo;
  beforeEach(() => {
    mfa = new FakeMfaRepo();
  });

  it('enroll → confirm activates and issues a one-time recovery set', async () => {
    const svc = make(mfa);
    const { otpauthUri } = await svc.enroll(actor, 'a@b.io');
    expect(otpauthUri).toContain('otpauth://');
    expect(mfa.enrollment?.confirmedAt).toBeNull();
    const { recoveryCodes } = await svc.confirm(actor, '123456');
    expect(recoveryCodes).toHaveLength(10);
    expect(mfa.enrollment?.confirmedAt).not.toBeNull();
  });

  it('confirm with a wrong code is refused (INVALID_MFA_CODE)', async () => {
    const svc = make(mfa);
    await svc.enroll(actor, 'a@b.io');
    await expect(svc.confirm(actor, '000000')).rejects.toBeInstanceOf(InvalidMfaCodeError);
  });

  it('re-enroll while already active is 409 (MFA_ALREADY_ENROLLED)', async () => {
    const svc = make(mfa);
    await svc.enroll(actor, 'a@b.io');
    await svc.confirm(actor, '123456');
    await expect(svc.enroll(actor, 'a@b.io')).rejects.toBeInstanceOf(MfaAlreadyEnrolledError);
  });

  it('challenge accepts the TOTP code and a recovery code single-use', async () => {
    const svc = make(mfa);
    await svc.enroll(actor, 'a@b.io');
    const { recoveryCodes } = await svc.confirm(actor, '123456');
    // TOTP path
    await expect(svc.challenge(actor, '123456')).resolves.toBeUndefined();
    // recovery code path — single use
    const code = recoveryCodes[0]!;
    await expect(svc.challenge(actor, code)).resolves.toBeUndefined();
    expect(await svc.remainingRecoveryCodes(actor)).toBe(9);
    // reuse of the spent code fails
    await expect(svc.challenge(actor, code)).rejects.toBeInstanceOf(InvalidMfaCodeError);
  });

  it('regenerate invalidates the prior batch', async () => {
    const svc = make(mfa);
    await svc.enroll(actor, 'a@b.io');
    const first = (await svc.confirm(actor, '123456')).recoveryCodes;
    const second = (await svc.regenerateRecoveryCodes(actor)).recoveryCodes;
    expect(first).not.toEqual(second);
    // an old code no longer works
    await expect(svc.challenge(actor, first[0]!)).rejects.toBeInstanceOf(InvalidMfaCodeError);
    // a new code works
    await expect(svc.challenge(actor, second[0]!)).resolves.toBeUndefined();
  });

  it('regenerate without an active factor is 409 (MFA_NOT_ACTIVE)', async () => {
    const svc = make(mfa);
    await expect(svc.regenerateRecoveryCodes(actor)).rejects.toBeInstanceOf(MfaNotActiveError);
  });

  it('confirm with no pending enrollment is 409 (MFA_NOT_PENDING)', async () => {
    const svc = make(mfa);
    await expect(svc.confirm(actor, '123456')).rejects.toBeInstanceOf(MfaNotPendingError);
  });

  it('remove refuses when MFA is the last sign-in method (LAST_FACTOR)', async () => {
    const svc = make(mfa, 0); // no federated links
    await svc.enroll(actor, 'a@b.io');
    await svc.confirm(actor, '123456');
    await expect(svc.remove(actor, false)).rejects.toBeInstanceOf(LastFactorError); // no password
    await expect(svc.remove(actor, true)).resolves.toBeUndefined(); // password present
  });
});
