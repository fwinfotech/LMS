/** Outbound HTTP transport for webhook delivery (028). Swapped for a real fetch client in production;
 *  a fake in tests keeps delivery logic network-free. */
export interface OutboundHttpPort {
  post(url: string, body: string, headers: Record<string, string>): Promise<{ status: number }>;
}

export const OUTBOUND_HTTP = Symbol('OUTBOUND_HTTP');

/** India-specific credential/identity verification (028) — DigiLocker / CRS death-cert style checks.
 *  Behind a port so the rest of the platform never couples to a specific government API. */
export interface CredentialVerifierPort {
  verify(input: {
    tenantId: string;
    kind: string; // e.g. digilocker_aadhaar | crs_death_certificate
    reference: string;
  }): Promise<{ verified: boolean; detail?: string }>;
}

export const CREDENTIAL_VERIFIER = Symbol('CREDENTIAL_VERIFIER');
