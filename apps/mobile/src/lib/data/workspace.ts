import { myDay, type MyDaySections, type ViewNode } from '@repo/view-blocks';

/**
 * Workspace (NovaFlow "My Day") data layer (slice 214). The unified API exposes NO workspace endpoints
 * and the NovaFlow runtime needs its own base-url/auth (identity unification — a needs-human item), so a
 * LIVE NovaFlow connection is BLOCKED. This ships the tested mapping pipeline that the real source will
 * feed: raw task records → view-blocks `ViewNode[]` → the shared `myDay` bucketing. Until the NovaFlow
 * client is wired, the screen uses the clearly-labelled sample source below.
 */
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

/** Maps raw NovaFlow task records to view-blocks ViewNodes (defensive; never throws). */
export function toViewNodes(raw: unknown): ViewNode[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).map((r, i): ViewNode => {
    const due =
      typeof r['due'] === 'string'
        ? r['due']
        : typeof r['dueAt'] === 'string'
          ? r['dueAt']
          : undefined;
    const properties: Record<string, unknown> = { title: str(r['title']) || str(r['name']) };
    if (due !== undefined) properties['due'] = due;
    return { id: str(r['id']) || `task-${i}`, type: 'task', properties };
  });
}

/** Bucket tasks by due date via the shared selector (same logic novaflow-web/mobile use). */
export function bucketMyDay(tasks: ViewNode[], now: number): MyDaySections {
  return myDay(tasks, now);
}

const DAY_MS = 86_400_000;

/** Labelled sample workspace tasks — placeholder until the live NovaFlow source is wired. */
export function sampleWorkspaceTasks(now: number): unknown[] {
  return [
    { id: 't1', title: 'Submit Q2 grade report', due: new Date(now - DAY_MS).toISOString() },
    { id: 't2', title: 'Review cohort feedback', due: new Date(now).toISOString() },
    { id: 't3', title: 'Plan the next module', due: new Date(now + 3 * DAY_MS).toISOString() },
    { id: 't4', title: 'Refactor the quiz engine (backlog)' },
  ];
}
