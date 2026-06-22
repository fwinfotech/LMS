import type { GraphNode } from '@repo/graph-core';

/** A board row projected from a node — id + title/status/assignee/estimate (049 FR-006). */
export interface BoardRow {
  id: string;
  title: string;
  status: string;
  assignee: string;
  estimate: string;
}

const str = (v: unknown): string => (v === undefined || v === null ? '' : String(v));

/** Project a task node to a board row. Shared by the analytics board route and the dashboard export. */
export function nodeToBoardRow(node: GraphNode): BoardRow {
  const p = node.properties ?? {};
  return {
    id: node.id,
    title: str(p['title']),
    status: str(p['status']),
    assignee: str(p['assignee']),
    estimate: str(p['estimate']),
  };
}
