import type {
  CatalogCourse,
  CatalogPage,
  CourseCurriculum,
  CourseProgressView,
  CourseSummary,
  CurriculumLesson,
  CurriculumSection,
  EnrollmentSummary,
  LessonBlock,
  LessonReason,
  ProgramCredential,
  ProgramProgressView,
} from './types';

/**
 * Pure, defensive mappers from the `{ data, meta }` envelope (untyped by the contract) to the view
 * models. Every mapper tolerates a null/garbage/missing body and returns a safe default — a malformed
 * response can never throw into a screen (see mappers.invariant.test.ts).
 */

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Unwrap the `{ data }` envelope when present, else return the body itself. */
function unwrap(body: unknown): unknown {
  if (isRecord(body) && 'data' in body) return body['data'];
  return body;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function intOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function strListFrom(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export function mapEnrollments(body: unknown): EnrollmentSummary[] {
  const data = unwrap(body);
  if (!Array.isArray(data)) return [];
  return data
    .filter(isRecord)
    .map((r) => ({
      id: str(r['id']),
      courseId: str(r['courseId']),
      status: str(r['status'], 'active'),
      enrolledAt: str(r['enrolledAt']),
    }))
    .filter((e) => e.id.length > 0 && e.courseId.length > 0);
}

function mapReason(v: unknown): LessonReason {
  return v === 'locked' || v === 'not_released' ? v : 'available';
}

function mapBlock(v: unknown): LessonBlock | null {
  if (!isRecord(v)) return null;
  return {
    id: str(v['id']),
    kind: str(v['kind']),
    text: typeof v['text'] === 'string' ? v['text'] : null,
    assetKey: typeof v['assetKey'] === 'string' ? v['assetKey'] : null,
    url: typeof v['url'] === 'string' ? v['url'] : null,
    position: intOr(v['position'], 0),
  };
}

function mapLesson(v: unknown): CurriculumLesson | null {
  if (!isRecord(v)) return null;
  const id = str(v['id']);
  if (id.length === 0) return null;
  const blocks = Array.isArray(v['blocks'])
    ? v['blocks'].map(mapBlock).filter((b): b is LessonBlock => b !== null)
    : [];
  return {
    id,
    position: intOr(v['position'], 0),
    title: str(v['title']),
    durationMinutes: numOrNull(v['durationMinutes']),
    available: v['available'] === true,
    reason: mapReason(v['reason']),
    blocks,
  };
}

function mapSection(v: unknown): CurriculumSection | null {
  if (!isRecord(v)) return null;
  const lessons = Array.isArray(v['lessons'])
    ? v['lessons'].map(mapLesson).filter((l): l is CurriculumLesson => l !== null)
    : [];
  return {
    sectionId: str(v['sectionId']),
    title: str(v['title']),
    position: intOr(v['position'], 0),
    lessons,
  };
}

export function mapCurriculum(body: unknown): CourseCurriculum {
  const data = unwrap(body);
  if (!isRecord(data)) return { courseId: '', sections: [] };
  const sections = Array.isArray(data['sections'])
    ? data['sections'].map(mapSection).filter((s): s is CurriculumSection => s !== null)
    : [];
  return { courseId: str(data['courseId']), sections };
}

export function mapProgress(body: unknown): CourseProgressView {
  const data = unwrap(body);
  if (!isRecord(data)) return { completed: 0, total: 0, percentage: 0, completedLessonIds: [] };
  const total = intOr(data['total'], 0);
  const completed = intOr(data['completed'], 0);
  const rawPct = data['percentage'];
  const percentage =
    typeof rawPct === 'number' && Number.isFinite(rawPct)
      ? Math.min(100, Math.max(0, Math.round(rawPct)))
      : total <= 0
        ? 0
        : Math.min(100, Math.round((completed / total) * 100));
  return {
    completed,
    total,
    percentage,
    completedLessonIds: strListFrom(data['completedLessonIds']),
  };
}

export function mapCourse(body: unknown): CourseSummary {
  const data = unwrap(body);
  if (!isRecord(data)) {
    return { id: '', title: '', description: '', accessRequirement: 'free', lifecycleState: '' };
  }
  return {
    id: str(data['id']),
    title: str(data['title']),
    description: str(data['description']),
    accessRequirement: str(data['accessRequirement'], 'free'),
    lifecycleState: str(data['lifecycleState']),
  };
}

/**
 * The effective progress shown in the course player: server-recorded completions UNION the completions
 * still queued offline (032), so a learner sees their progress the instant they finish a lesson — before
 * the queue replays. De-duped, so a queued completion the server already has is not double-counted.
 */
export function mergeProgress(
  server: CourseProgressView,
  queuedLessonIds: readonly string[],
  totalLessons: number,
): { doneIds: Set<string>; percentage: number } {
  const doneIds = new Set<string>([...server.completedLessonIds, ...queuedLessonIds]);
  const total = totalLessons > 0 ? totalLessons : server.total;
  const percentage = total <= 0 ? 0 : Math.min(100, Math.round((doneIds.size / total) * 100));
  return { doneIds, percentage };
}

function mapCatalogCourse(v: unknown): CatalogCourse | null {
  if (!isRecord(v)) return null;
  const id = str(v['id']);
  if (id.length === 0) return null;
  return {
    id,
    slug: str(v['slug']),
    title: str(v['title']),
    description: str(v['description']),
    level: typeof v['level'] === 'string' ? v['level'] : null,
    ratingAvg: numOrNull(v['ratingAvg']),
    ratingCount: intOr(v['ratingCount'], 0),
  };
}

export function mapCatalogPage(body: unknown): CatalogPage {
  const data = unwrap(body);
  if (!isRecord(data)) return { items: [], total: 0, page: 1, limit: 0 };
  const items = Array.isArray(data['items'])
    ? data['items'].map(mapCatalogCourse).filter((x): x is CatalogCourse => x !== null)
    : [];
  return {
    items,
    total: intOr(data['total'], items.length),
    page: intOr(data['page'], 1),
    limit: intOr(data['limit'], items.length),
  };
}

/** Trim + collapse whitespace for a catalog search query (so " " is treated as empty). */
export function normalizeQuery(q: string): string {
  return q.trim().replace(/\s+/g, ' ');
}

/**
 * Client-side catalog filter (case-insensitive match on title/description). Used until the API exposes
 * its catalog query params in the OpenAPI contract. An empty query returns the list unchanged.
 */
export function filterCatalog(items: readonly CatalogCourse[], query: string): CatalogCourse[] {
  const q = normalizeQuery(query).toLowerCase();
  if (q.length === 0) return [...items];
  return items.filter(
    (c) => c.title.toLowerCase().includes(q) || c.description.toLowerCase().includes(q),
  );
}

export function mapProgramCredentials(body: unknown): ProgramCredential[] {
  const data = unwrap(body);
  if (!Array.isArray(data)) return [];
  return data
    .filter(isRecord)
    .map((r) => ({
      id: str(r['id']),
      programId: str(r['programId']),
      serial: str(r['serial']),
      issuedAt: str(r['issuedAt']),
    }))
    .filter((c) => c.id.length > 0);
}

export function mapProgramProgress(body: unknown): ProgramProgressView {
  const data = unwrap(body);
  if (!isRecord(data)) {
    return {
      percentage: 0,
      completedRequired: 0,
      totalRequired: 0,
      nextCourseId: null,
      earnedCompetencyIds: [],
    };
  }
  const totalRequired = intOr(data['totalRequired'], 0);
  const completedRequired = intOr(data['completedRequired'], 0);
  const rawPct = data['percentage'];
  const percentage =
    typeof rawPct === 'number' && Number.isFinite(rawPct)
      ? Math.min(100, Math.max(0, Math.round(rawPct)))
      : totalRequired <= 0
        ? 0
        : Math.min(100, Math.round((completedRequired / totalRequired) * 100));
  return {
    percentage,
    completedRequired,
    totalRequired,
    nextCourseId: typeof data['nextCourseId'] === 'string' ? data['nextCourseId'] : null,
    earnedCompetencyIds: strListFrom(data['earnedCompetencyIds']),
  };
}

/** All lessons in a curriculum, flattened across sections in (section, lesson) order. */
export function flattenLessons(curriculum: CourseCurriculum): CurriculumLesson[] {
  return [...curriculum.sections]
    .sort((a, b) => a.position - b.position)
    .flatMap((s) => [...s.lessons].sort((a, b) => a.position - b.position));
}

/**
 * Pick the course to surface in the "Continue learning" hero: the most recently enrolled course that is
 * in progress (0 < % < 100), else the most recently enrolled course, else null.
 */
export function selectContinueLearning(
  enrollments: EnrollmentSummary[],
  progressByCourse: Record<string, CourseProgressView | undefined>,
): EnrollmentSummary | null {
  const mostRecent = (list: EnrollmentSummary[]): EnrollmentSummary | null =>
    list.length === 0
      ? null
      : ([...list].sort((a, b) => b.enrolledAt.localeCompare(a.enrolledAt))[0] ?? null);

  const inProgress = enrollments.filter((e) => {
    const p = progressByCourse[e.courseId];
    return p !== undefined && p.percentage > 0 && p.percentage < 100;
  });
  return inProgress.length > 0 ? mostRecent(inProgress) : mostRecent(enrollments);
}
