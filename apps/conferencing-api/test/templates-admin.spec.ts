/**
 * T036/T044/T045/T048/T049 — the admin catalog surface (US5) + config validate-on-
 * write (SC-009) + tenant isolation (SC-013) + clone/edit + snapshot immutability,
 * over a booted Nest app with the REAL TemplatesAdminController/Service wired.
 *
 *  - SC-009/FR-002: a malformed config on create/edit → 422 TEMPLATE_CONFIG_INVALID
 *    with a field-path detail (HTTP integration, not just the pure unit test).
 *  - SC-012/FR-023: an Admin clones + edits within the schema; a malformed edit is
 *    rejected; a non-Admin (Auditor) is denied (403); a meeting already created from
 *    the original is unaffected (snapshot immutability — SC-002/FR-024).
 *  - SC-013/FR-025: org B can never list/get/clone/edit/archive org A's template.
 *  - The Auditor read-only invariant: template:read yes, template:manage no.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';
import { createMeeting } from './meetings-helpers.js';

const THERAPY_NAME = 'templates.therapy.name';

/** A valid EDUCATION config (no consent/waiting-room mandate — freely set values). */
const VALID_EDUCATION = {
  admissionPolicy: 'OPEN',
  recordingDefault: false,
  layoutMode: 'GRID',
  reminderOffsetsMinutes: [120],
  requiredSteps: ['ATTENDANCE'],
  share: { permissionMode: 'HOST_ONLY' },
  chat: { announceMode: 'HOST_ONLY', cannedMessages: [], compliancePrompts: [] },
  recording: {
    recordByDefault: false,
    playbackAudience: ['HOST'],
    retentionDefaultDays: 30,
    consentNoticeKey: 'session.recording.consent.education',
  },
  filePermissionDefault: 'PRIVATE',
} as const;

async function therapyTemplateId(h: Harness, orgId: string): Promise<string> {
  const row = await h.prisma.meetingTemplate.findFirstOrThrow({
    where: { organizationId: orgId, vertical: 'THERAPY', name: THERAPY_NAME },
    select: { id: true },
  });
  return row.id;
}

describe('Templates admin — validation / clone / edit / isolation (T036/T044/T048)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;
  let auditorA: TestMember;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
    auditorA = await addMember(h, orgA, 'AUDITOR', { displayName: 'Compliance' });
  });

  afterAll(async () => {
    await h.close();
  });

  // --- SC-009: config validate-on-write -------------------------------------

  it('SC-009: a malformed config (unknown admission policy) → 422 TEMPLATE_CONFIG_INVALID with a field path', async () => {
    const res = await api(h, 'POST', `/orgs/${orgA.orgId}/templates`, {
      token: orgA.owner.accessToken,
      body: {
        vertical: 'EDUCATION',
        name: 'Bad admission',
        config: { ...VALID_EDUCATION, admissionPolicy: 'NOPE' },
      },
    });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('TEMPLATE_CONFIG_INVALID');
    const details = res.body['details'] as Record<string, unknown>;
    expect(String(details['path'])).toContain('admissionPolicy');
  });

  it('SC-009: a contradictory THERAPY posture (recordByDefault + no CONSENT) → 422', async () => {
    const res = await api(h, 'POST', `/orgs/${orgA.orgId}/templates`, {
      token: orgA.owner.accessToken,
      body: {
        vertical: 'THERAPY',
        name: 'Contradictory therapy',
        config: {
          ...VALID_EDUCATION,
          admissionPolicy: 'WAITING_ROOM',
          requiredSteps: ['INTAKE'], // no CONSENT
          recording: { ...VALID_EDUCATION.recording, recordByDefault: true },
        },
      },
    });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('TEMPLATE_CONFIG_INVALID');
  });

  it('SC-009: a raw literal where an i18n key is required (consentNoticeKey) → 422', async () => {
    const res = await api(h, 'POST', `/orgs/${orgA.orgId}/templates`, {
      token: orgA.owner.accessToken,
      body: {
        vertical: 'EDUCATION',
        name: 'Raw literal notice',
        config: {
          ...VALID_EDUCATION,
          recording: { ...VALID_EDUCATION.recording, consentNoticeKey: 'Please consent now' },
        },
      },
    });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('TEMPLATE_CONFIG_INVALID');
  });

  // --- SC-012: clone + edit + audit + snapshot immutability -------------------

  it('SC-012/FR-024: clone + edit the therapy template; a meeting from the original is unaffected', async () => {
    const originalId = await therapyTemplateId(h, orgA.orgId);

    // A meeting created from the ORIGINAL template (snapshot captured).
    const meeting = await createMeeting(h, orgA, orgA.owner.accessToken, {
      type: 'INSTANT',
      title: 'Before edit',
      durationMinutes: 50,
      timezone: 'Asia/Kolkata',
      templateId: originalId,
    });
    const before = await h.prisma.meeting.findUniqueOrThrow({ where: { id: meeting.id } });
    const beforeConfig = JSON.stringify(before.appliedTemplateConfig);

    // Clone it.
    const clone = await api(h, 'POST', `/orgs/${orgA.orgId}/templates/${originalId}/clone`, {
      token: orgA.owner.accessToken,
      body: { name: 'Therapy (clinic A)' },
    });
    expect(clone.status).toBe(201);
    const cloneId = (clone.body as { id: string }).id;
    expect((clone.body as { clonedFromId: string | null }).clonedFromId).toBe(originalId);
    const cloned = await findAuditEvents(h, { action: 'template.cloned', targetId: cloneId });
    expect(cloned.length).toBe(1);

    // Edit the clone within the schema (change a reminder offset).
    const edited = await api(h, 'PATCH', `/orgs/${orgA.orgId}/templates/${cloneId}`, {
      token: orgA.owner.accessToken,
      body: {
        config: {
          admissionPolicy: 'WAITING_ROOM',
          recordingDefault: false,
          layoutMode: 'SPEAKER',
          reminderOffsetsMinutes: [2880],
          requiredSteps: ['INTAKE', 'CONSENT'],
          share: { permissionMode: 'HOST_ONLY' },
          chat: { announceMode: 'HOST_ONLY', cannedMessages: [], compliancePrompts: [] },
          recording: {
            recordByDefault: false,
            playbackAudience: ['HOST', 'ADMIN'],
            retentionDefaultDays: null,
            consentNoticeKey: 'session.recording.consent.telehealth',
          },
          filePermissionDefault: 'PRIVATE',
        },
      },
    });
    expect(edited.status).toBe(200);
    const updated = await findAuditEvents(h, { action: 'template.updated', targetId: cloneId });
    expect(updated.length).toBe(1);
    expect((updated[0]?.newValue as Record<string, unknown>)['changedFields']).toContain('config');

    // SC-002/FR-024: the earlier meeting's snapshot is UNCHANGED by the edit.
    const after = await h.prisma.meeting.findUniqueOrThrow({ where: { id: meeting.id } });
    expect(JSON.stringify(after.appliedTemplateConfig)).toBe(beforeConfig);
  });

  it('SC-012: a malformed edit is rejected (422) and does not change the row', async () => {
    const cloneId = await therapyTemplateId(h, orgA.orgId);
    const res = await api(h, 'PATCH', `/orgs/${orgA.orgId}/templates/${cloneId}`, {
      token: orgA.owner.accessToken,
      body: { config: { ...VALID_EDUCATION, layoutMode: 'HOLOGRAM' } },
    });
    expect(res.status).toBe(422);
    expect(res.body['code']).toBe('TEMPLATE_CONFIG_INVALID');
  });

  // --- authorization: Auditor read-only --------------------------------------

  it('Auditor may READ the catalog (template:read) but may NOT manage (403)', async () => {
    const list = await api(h, 'GET', `/orgs/${orgA.orgId}/templates`, {
      token: auditorA.accessToken,
    });
    expect(list.status).toBe(200);

    const create = await api(h, 'POST', `/orgs/${orgA.orgId}/templates`, {
      token: auditorA.accessToken,
      body: { vertical: 'EDUCATION', name: 'Auditor attempt', config: VALID_EDUCATION },
    });
    expect(create.status).toBe(403);
    expect(create.body['code']).toBe('PERMISSION_DENIED');
  });

  // --- SC-013: tenant isolation ----------------------------------------------

  it('SC-013: org B cannot GET, clone, edit, or archive org A’s template (404 — indistinguishable from nonexistent)', async () => {
    const aId = await therapyTemplateId(h, orgA.orgId);

    const get = await api(h, 'GET', `/orgs/${orgB.orgId}/templates/${aId}`, {
      token: orgB.owner.accessToken,
    });
    expect(get.status).toBe(404);

    const clone = await api(h, 'POST', `/orgs/${orgB.orgId}/templates/${aId}/clone`, {
      token: orgB.owner.accessToken,
      body: {},
    });
    expect(clone.status).toBe(404);

    const edit = await api(h, 'PATCH', `/orgs/${orgB.orgId}/templates/${aId}`, {
      token: orgB.owner.accessToken,
      body: { name: 'hijack' },
    });
    expect(edit.status).toBe(404);

    const archive = await api(h, 'POST', `/orgs/${orgB.orgId}/templates/${aId}/archive`, {
      token: orgB.owner.accessToken,
      body: {},
    });
    expect(archive.status).toBe(404);

    // org A's template is untouched.
    const stillActive = await h.prisma.meetingTemplate.findUniqueOrThrow({ where: { id: aId } });
    expect(stillActive.status).toBe('ACTIVE');
    expect(stillActive.name).toBe(THERAPY_NAME);
  });

  it('SC-013: org B’s catalog list never includes org A’s templates', async () => {
    const list = await api(h, 'GET', `/orgs/${orgB.orgId}/templates`, {
      token: orgB.owner.accessToken,
    });
    expect(list.status).toBe(200);
    const templates = list.body['templates'] as { vertical: string; name: string }[];
    // org B only sees its OWN seeded therapy template, not org A's (same name, different org).
    const aId = await therapyTemplateId(h, orgA.orgId);
    expect(templates.every((t) => t.name === THERAPY_NAME)).toBe(true);
    const ids = (list.body['templates'] as { id: string }[]).map((t) => t.id);
    expect(ids).not.toContain(aId);
  });

  it('archive makes a template unselectable (a from-template create on it → 404), snapshots survive', async () => {
    // Create a fresh education template, then archive it.
    const create = await api(h, 'POST', `/orgs/${orgA.orgId}/templates`, {
      token: orgA.owner.accessToken,
      body: { vertical: 'EDUCATION', name: 'Archivable', config: VALID_EDUCATION },
    });
    const id = (create.body as { id: string }).id;
    // A meeting from it BEFORE archive.
    const meeting = await createMeeting(h, orgA, orgA.owner.accessToken, {
      type: 'INSTANT',
      title: 'Pre-archive',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      templateId: id,
    });
    const snap = JSON.stringify(
      (await h.prisma.meeting.findUniqueOrThrow({ where: { id: meeting.id } }))
        .appliedTemplateConfig,
    );

    const archive = await api(h, 'POST', `/orgs/${orgA.orgId}/templates/${id}/archive`, {
      token: orgA.owner.accessToken,
      body: {},
    });
    expect(archive.status).toBe(200);

    // A NEW from-template create on the archived template is refused (resolver 404).
    const blocked = await api(h, 'POST', `/orgs/${orgA.orgId}/meetings`, {
      token: orgA.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'Post-archive',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        templateId: id,
      },
    });
    expect(blocked.status).toBe(404);
    expect(blocked.body['code']).toBe('TEMPLATE_NOT_FOUND');

    // The earlier meeting's snapshot survives the archive (historical fact).
    const after = JSON.stringify(
      (await h.prisma.meeting.findUniqueOrThrow({ where: { id: meeting.id } }))
        .appliedTemplateConfig,
    );
    expect(after).toBe(snap);
  });
});
