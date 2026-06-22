import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

export interface Task {
  id: string;
  duration: number;
}

export interface Precedence {
  predecessor: string;
  successor: string;
}

export interface TaskSchedule {
  es: number;
  ef: number;
  ls: number;
  lf: number;
  slack: number;
}

export interface CpmResult {
  duration: number;
  critical: string[];
  schedule: Record<string, TaskSchedule>;
}

/**
 * Compute the critical path of a task network using the Critical Path Method.
 *
 * Performs a topological sort over the precedence DAG (Kahn's algorithm),
 * then a forward pass (earliest start/finish) and a backward pass
 * (latest start/finish) to derive slack and the critical path.
 *
 * @throws ValidationFailedError when the precedence graph contains a cycle.
 */
export function criticalPath(
  tasks: readonly Task[],
  precedences: readonly Precedence[],
): CpmResult {
  // Index tasks by id. Last write wins for duplicate ids.
  const taskById = new Map<string, Task>();
  for (const task of tasks) {
    taskById.set(task.id, task);
  }

  // Build adjacency (predecessor -> successors) and in-degree map.
  // Only consider precedences whose endpoints are both known tasks.
  const successors = new Map<string, string[]>();
  const predecessors = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const id of taskById.keys()) {
    successors.set(id, []);
    predecessors.set(id, []);
    inDegree.set(id, 0);
  }

  for (const edge of precedences) {
    if (!taskById.has(edge.predecessor) || !taskById.has(edge.successor)) {
      // Ignore precedences that reference unknown task ids.
      continue;
    }
    const succList = successors.get(edge.predecessor);
    const predList = predecessors.get(edge.successor);
    if (succList === undefined || predList === undefined) {
      continue;
    }
    succList.push(edge.successor);
    predList.push(edge.predecessor);
    const current = inDegree.get(edge.successor);
    inDegree.set(edge.successor, (current ?? 0) + 1);
  }

  // Kahn's algorithm for topological ordering.
  const queue: string[] = [];
  for (const [id, degree] of inDegree) {
    if (degree === 0) {
      queue.push(id);
    }
  }

  const topo: string[] = [];
  let head = 0;
  while (head < queue.length) {
    const id = queue[head]!;
    head += 1;
    topo.push(id);
    const succList = successors.get(id) ?? [];
    for (const succ of succList) {
      const current = inDegree.get(succ);
      const next = (current ?? 0) - 1;
      inDegree.set(succ, next);
      if (next === 0) {
        queue.push(succ);
      }
    }
  }

  if (topo.length !== taskById.size) {
    throw new ValidationFailedError(
      'Precedence graph contains a cycle; cannot compute critical path.',
    );
  }

  // Forward pass: earliest start (ES) and earliest finish (EF), in topo order.
  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  let projectDuration = 0;

  for (const id of topo) {
    const task = taskById.get(id)!;
    const predList = predecessors.get(id) ?? [];
    let earliestStart = 0;
    for (const pred of predList) {
      const predFinish = ef.get(pred) ?? 0;
      if (predFinish > earliestStart) {
        earliestStart = predFinish;
      }
    }
    const earliestFinish = earliestStart + task.duration;
    es.set(id, earliestStart);
    ef.set(id, earliestFinish);
    if (earliestFinish > projectDuration) {
      projectDuration = earliestFinish;
    }
  }

  // Backward pass: latest finish (LF) and latest start (LS), in reverse topo order.
  const ls = new Map<string, number>();
  const lf = new Map<string, number>();

  for (let i = topo.length - 1; i >= 0; i -= 1) {
    const id = topo[i]!;
    const task = taskById.get(id)!;
    const succList = successors.get(id) ?? [];
    let latestFinish: number;
    if (succList.length === 0) {
      latestFinish = projectDuration;
    } else {
      latestFinish = Number.POSITIVE_INFINITY;
      for (const succ of succList) {
        const succStart = ls.get(succ) ?? projectDuration;
        if (succStart < latestFinish) {
          latestFinish = succStart;
        }
      }
    }
    const latestStart = latestFinish - task.duration;
    lf.set(id, latestFinish);
    ls.set(id, latestStart);
  }

  // Assemble schedule and critical path (slack === 0), preserving topo order.
  const schedule: Record<string, TaskSchedule> = {};
  const critical: string[] = [];

  for (const id of topo) {
    const earliestStart = es.get(id) ?? 0;
    const earliestFinish = ef.get(id) ?? 0;
    const latestStart = ls.get(id) ?? 0;
    const latestFinish = lf.get(id) ?? 0;
    const slack = latestStart - earliestStart;
    schedule[id] = {
      es: earliestStart,
      ef: earliestFinish,
      ls: latestStart,
      lf: latestFinish,
      slack,
    };
    if (slack === 0) {
      critical.push(id);
    }
  }

  return { duration: projectDuration, critical, schedule };
}

/**
 * Convert `depends_on` edges into precedences.
 *
 * `from depends_on to` means `to` must finish before `from` starts, so the
 * predecessor is `to` and the successor is `from`.
 */
export function fromDependsOn(
  edges: readonly { from: string; to: string }[],
): Precedence[] {
  return edges.map((edge) => ({ predecessor: edge.to, successor: edge.from }));
}

export interface SlipImpact {
  baselineDuration: number;
  newDuration: number;
  movedMilestone: boolean;
}

/**
 * Measure the impact of changing a single task's duration on the overall
 * project finish date.
 *
 * @returns the baseline duration, the recomputed duration with the slip
 *   applied, and whether the project milestone moved.
 */
export function slipImpact(
  tasks: readonly Task[],
  precedences: readonly Precedence[],
  taskId: string,
  newDuration: number,
): SlipImpact {
  const baselineDuration = criticalPath(tasks, precedences).duration;
  const adjustedTasks = tasks.map((task) =>
    task.id === taskId ? { ...task, duration: newDuration } : task,
  );
  const newProjectDuration = criticalPath(adjustedTasks, precedences).duration;
  return {
    baselineDuration,
    newDuration: newProjectDuration,
    movedMilestone: newProjectDuration !== baselineDuration,
  };
}
