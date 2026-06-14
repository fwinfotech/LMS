import type { NodeRef, PolicyService, Principal } from './policy';

/**
 * A share/guest scope: the explicit set of node ids visible through a public share or guest
 * portal (PRD §6.3, §9.3). Built via {@link ShareScope.forShare} so a share can NEVER contain
 * a node the sharer cannot read — it cannot leak what the sharer can't see.
 */
export class ShareScope {
  private readonly ids: Set<string>;

  constructor(ids: Iterable<string>) {
    this.ids = new Set(ids);
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }

  get size(): number {
    return this.ids.size;
  }

  filterVisible<T extends { id: string }>(items: readonly T[]): T[] {
    return items.filter((item) => this.ids.has(item.id));
  }

  static forShare(sharer: Principal, policy: PolicyService, nodes: readonly NodeRef[]): ShareScope {
    return new ShareScope(nodes.filter((n) => policy.canReadNode(sharer, n)).map((n) => n.id));
  }
}
