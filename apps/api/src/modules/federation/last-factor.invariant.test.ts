import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { PolicyService, type Principal } from '../auth/application/policy.service';
import { FederationService } from './application/federation.service';
import { MfaService } from './application/mfa.service';
import { LastFactorError } from './domain/errors';
import type {
  FederationRepository,
  LinkRow,
  MfaEnrollmentRecord,
  MfaRepository,
} from './domain/ports';

const CLOCK = { now: () => new Date('2026-06-20T12:00:00Z') };
const ID = { uuid: () => randomUUID() };
const actor: Principal = { accountId: 'a1', tenantId: 't1', role: 'learner' };

/**
 * INV-3 LAST-FACTOR (040 FR-007, SC-008): a member can NEVER remove their last remaining way to sign in —
 * neither the last federated link (when they have no password and no other factor) nor their only second
 * factor. There is always at least one sign-in method left.
 */
describe('INV: LAST-FACTOR', () => {
  const fakeFedRepo = (links: LinkRow[], hasPassword: boolean): FederationRepository =>
    ({
      listLinks: async () => links,
      findLinkById: async (_t: string, id: string) => links.find((l) => l.id === id) ?? null,
      deleteLink: async () => true,
      accountHasPassword: async () => hasPassword,
    }) as unknown as FederationRepository;

  const link = (id: string): LinkRow => ({
    id,
    accountId: 'a1',
    providerId: 'p',
    externalSubject: 's',
    providerDisplayName: 'P',
    linkedAt: new Date(),
  });

  const fedService = (repo: FederationRepository) =>
    new FederationService(
      repo,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      ID,
      CLOCK,
      {} as never,
      new PolicyService(),
      {} as never,
    );

  it('unlinking the only federated link with no password and no MFA is refused', async () => {
    const svc = fedService(fakeFedRepo([link('l1')], false));
    await expect(svc.unlinkIdentity(actor, 'l1', false, false)).rejects.toBeInstanceOf(
      LastFactorError,
    );
  });

  it('unlinking is allowed when a password remains', async () => {
    const svc = fedService(fakeFedRepo([link('l1')], true));
    await expect(svc.unlinkIdentity(actor, 'l1', true, false)).resolves.toBeUndefined();
  });

  it('unlinking is allowed when MFA remains as a factor', async () => {
    const svc = fedService(fakeFedRepo([link('l1')], false));
    await expect(svc.unlinkIdentity(actor, 'l1', false, true)).resolves.toBeUndefined();
  });

  it('unlinking is allowed when another link remains', async () => {
    const svc = fedService(fakeFedRepo([link('l1'), link('l2')], false));
    await expect(svc.unlinkIdentity(actor, 'l1', false, false)).resolves.toBeUndefined();
  });

  it('removing MFA when it is the only sign-in method (no password, no links) is refused', async () => {
    const enrollment: MfaEnrollmentRecord = {
      id: 'e1',
      secretCiphertext: Buffer.from('seed'),
      confirmedAt: new Date(),
    };
    const mfaRepo = {
      findEnrollment: async () => enrollment,
      removeEnrollment: async () => undefined,
    } as unknown as MfaRepository;
    const fedRepo = { listLinks: async () => [] } as unknown as FederationRepository;
    const mfa = new MfaService(mfaRepo, fedRepo, {} as never, {} as never, {} as never, ID, CLOCK);
    await expect(mfa.remove(actor, false)).rejects.toBeInstanceOf(LastFactorError);
    await expect(mfa.remove(actor, true)).resolves.toBeUndefined(); // password present → allowed
  });
});
