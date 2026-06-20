import type { ApiResponse, Harness, TestOrg } from './helpers.js';
import { api } from './helpers.js';

/** Author a legal agreement (+ v1) via the admin plane. Returns the API response. */
export async function createLegalAgreement(
  h: Harness,
  org: TestOrg,
  token: string,
  options: {
    key?: string;
    agreementType?: 'TOS' | 'PRIVACY' | 'DPA' | 'OTHER';
    name?: string;
    description?: string;
    version?: number;
    effectiveFrom?: string;
    bodyByLocale?: Record<string, string>;
  } = {},
): Promise<ApiResponse> {
  const body: Record<string, unknown> = {
    key: options.key ?? 'dpa.standard',
    agreementType: options.agreementType ?? 'DPA',
    name: options.name ?? 'Data Processing Agreement',
    description: options.description ?? 'The standard DPA governing platform use.',
    version: {
      version: options.version ?? 1,
      // Default effective in the past so it is currently-effective immediately.
      effectiveFrom: options.effectiveFrom ?? '2026-01-01T00:00:00.000Z',
      bodyI18nKey: 'legal.dpa.body',
      bodyByLocale: options.bodyByLocale ?? { en: 'DPA body', hi: 'डीपीए मूल' },
    },
  };
  return api(h, 'POST', `/orgs/${org.orgId}/legal-agreements`, { token, body });
}

/** Publish a new version of an agreement via the admin plane. */
export async function publishLegalVersion(
  h: Harness,
  org: TestOrg,
  token: string,
  agreementId: string,
  options: { version: number; effectiveFrom: string; bodyByLocale?: Record<string, string> },
): Promise<ApiResponse> {
  return api(
    h,
    'POST',
    `/orgs/${org.orgId}/legal-agreements/${agreementId}/versions`,
    {
      token,
      body: {
        version: options.version,
        effectiveFrom: options.effectiveFrom,
        bodyI18nKey: `legal.dpa.body.v${options.version}`,
        bodyByLocale:
          options.bodyByLocale ?? { en: `v${options.version}`, hi: `संस्करण ${options.version}` },
      },
    },
  );
}

/** Record the org's acceptance of the agreement's currently-effective version. */
export async function acceptLegalAgreement(
  h: Harness,
  org: TestOrg,
  token: string,
  agreementId: string,
  options: { signerName?: string; signerTitle?: string } = {},
): Promise<ApiResponse> {
  const body: Record<string, unknown> = {};
  if (options.signerName !== undefined) body['signerName'] = options.signerName;
  if (options.signerTitle !== undefined) body['signerTitle'] = options.signerTitle;
  return api(
    h,
    'POST',
    `/orgs/${org.orgId}/legal-agreements/${agreementId}/accept`,
    { token, body },
  );
}
