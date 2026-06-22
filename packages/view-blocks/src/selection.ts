/**
 * Cross-block selection (PRD §22 "inter-block selection"): one SelectionModel shared by every view
 * block, so selecting a node in the Kanban highlights the same row in the Table and the same bar in
 * the Timeline. Immutable (each op returns a new model) — drops straight into React/Zustand state.
 */
export class SelectionModel {
  private readonly set: ReadonlySet<string>;

  constructor(ids: Iterable<string> = []) {
    this.set = new Set(ids);
  }

  has(id: string): boolean {
    return this.set.has(id);
  }

  get size(): number {
    return this.set.size;
  }

  ids(): string[] {
    return [...this.set];
  }

  with(id: string): SelectionModel {
    if (this.set.has(id)) return this;
    return new SelectionModel([...this.set, id]);
  }

  without(id: string): SelectionModel {
    if (!this.set.has(id)) return this;
    return new SelectionModel([...this.set].filter((x) => x !== id));
  }

  toggle(id: string): SelectionModel {
    return this.set.has(id) ? this.without(id) : this.with(id);
  }

  withMany(ids: Iterable<string>): SelectionModel {
    return new SelectionModel([...this.set, ...ids]);
  }

  cleared(): SelectionModel {
    return this.set.size === 0 ? this : new SelectionModel();
  }

  /** Restrict the selection to ids that still exist — selection never references deleted nodes. */
  prune(existing: Iterable<string>): SelectionModel {
    const keep = new Set(existing);
    const next = [...this.set].filter((id) => keep.has(id));
    return next.length === this.set.size ? this : new SelectionModel(next);
  }
}
