import { Inject, Injectable } from '@nestjs/common';
import { ForbiddenError, NotFoundError } from '@repo/shared-kernel';

import { AuthService } from '../../auth/application/auth.service';
import type { Principal } from '../../auth/application/policy.service';
import { PolicyService } from '../../auth/application/policy.service';
import { isRole } from '../../auth/domain/role';
import type { MemberQueryRepository, MemberRow } from '../domain/ports';
import { MEMBER_QUERY_REPOSITORY } from '../users.tokens';
import type { MembersPageView, MemberView } from './dto';

const toView = (m: MemberRow): MemberView => ({
  accountId: m.accountId,
  email: m.email,
  role: m.role,
  status: m.status,
  displayName: m.displayName,
  createdAt: m.createdAt.toISOString(),
});

/** Admin people-management (FR-011/012). Read model + role/status changes delegated to 008's AuthService. */
@Injectable()
export class MembersService {
  constructor(
    @Inject(MEMBER_QUERY_REPOSITORY) private readonly members: MemberQueryRepository,
    private readonly policy: PolicyService,
    private readonly auth: AuthService,
  ) {}

  async list(
    actor: Principal,
    opts: { q?: string; status?: string; page: number; limit: number },
  ): Promise<MembersPageView> {
    this.assertAdmin(actor);
    const { items, total } = await this.members.list(actor.tenantId, opts);
    return { items: items.map(toView), total, page: opts.page, limit: opts.limit };
  }

  async get(actor: Principal, accountId: string): Promise<MemberView> {
    this.assertAdmin(actor);
    const member = await this.members.findByAccountId(actor.tenantId, accountId);
    if (!member) throw new NotFoundError('Member not found');
    return toView(member);
  }

  async changeRole(actor: Principal, accountId: string, role: string): Promise<void> {
    if (!isRole(role)) throw new ForbiddenError('Unknown role');
    await this.auth.assignRole(actor, accountId, role); // 008: policy + session revoke + audit
  }

  async setStatus(actor: Principal, accountId: string, active: boolean): Promise<void> {
    await this.auth.setMemberStatus(actor, accountId, active); // 008: policy + session revoke + audit
  }

  private assertAdmin(actor: Principal): void {
    if (!this.policy.canManageMembers(actor, actor.tenantId)) {
      throw new ForbiddenError('Not allowed to manage members');
    }
  }
}
