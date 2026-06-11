import { Injectable } from '@nestjs/common';

/**
 * Minimal structural client so raw clients, transaction clients and the
 * tenant-scoped client can all evaluate the restriction.
 */
interface DomainQueryClient {
  organizationDomain: {
    findMany(args: {
      where: { organizationId: string };
      orderBy: { domain: 'asc' };
    }): Promise<{ domain: string }[]>;
  };
}

/**
 * T082 — domain-restriction evaluation (FR-024/FR-025): zero configured
 * domains = unrestricted; otherwise the invitee address's domain must match
 * one configured entry exactly (case-insensitive; subdomains are separate
 * entries). Applies to MEMBER invitations/acceptances only — never guests (C5).
 */
@Injectable()
export class DomainRestrictionService {
  async allowedDomains(
    client: DomainQueryClient,
    organizationId: string,
  ): Promise<string[]> {
    const rows = await client.organizationDomain.findMany({
      where: { organizationId },
      orderBy: { domain: 'asc' },
    });
    return rows.map((row) => row.domain);
  }

  /** Case-insensitive exact-label match (FR-025). */
  isAllowed(email: string, domains: readonly string[]): boolean {
    if (domains.length === 0) return true;
    const at = email.lastIndexOf('@');
    if (at < 0) return false;
    const domain = email.slice(at + 1).toLowerCase();
    return domains.includes(domain);
  }

  async isEmailAllowed(
    client: DomainQueryClient,
    organizationId: string,
    email: string,
  ): Promise<{ allowed: boolean; domains: string[] }> {
    const domains = await this.allowedDomains(client, organizationId);
    return { allowed: this.isAllowed(email, domains), domains };
  }
}
