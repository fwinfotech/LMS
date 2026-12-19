/**
 * Demo content for a local Femto LMS (`pnpm demo`). Idempotent: an account or course that already exists
 * is reused, so re-running only fills in what is missing.
 *
 * Everything goes through the running API (http://localhost:3000 by default) so the domain rules apply —
 * publish is refused while content is missing, enrolment checks eligibility, and so on. The one exception
 * is bootstrapping the accounts: a fresh org has no admin who could promote anyone, so the script sets the
 * instructor and admin roles directly in the database, as an operator would on day one.
 *
 * LOCAL DEMO ONLY. The accounts share one well-known password (DEMO_PASSWORD below, also in README.md).
 */
import { disconnectAll, getClient } from '@repo/database';
import { DEMO_TENANT_ID } from '@repo/database/testing';

const API = process.env.DEMO_API_URL ?? 'http://localhost:3000';
export const DEMO_PASSWORD = 'femtodemo2026';

type Json = Record<string, unknown>;

async function call<T = Json>(
  method: string,
  path: string,
  opts: { token?: string; body?: unknown; okStatuses?: number[] } = {},
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${API}/v1${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-org-id': DEMO_TENANT_ID,
      'idempotency-key': crypto.randomUUID(),
      ...(opts.token !== undefined ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
  const text = await res.text();
  const parsed = (text === '' ? {} : JSON.parse(text)) as { data?: unknown; meta?: unknown };
  // Successful responses use the API's { data, meta } envelope.
  const data = ('data' in parsed && 'meta' in parsed ? parsed.data : parsed) as T;
  const ok = res.ok || (opts.okStatuses ?? []).includes(res.status);
  if (!ok) throw new Error(`${method} ${path} -> ${res.status}: ${text.slice(0, 400)}`);
  return { status: res.status, data };
}

interface Person {
  email: string;
  name: string;
  role: 'org_admin' | 'instructor' | 'learner';
}

const PEOPLE: Person[] = [
  { email: 'admin@demo.femto.test', name: 'Anita Rao', role: 'org_admin' },
  { email: 'instructor@demo.femto.test', name: 'Vikram Shah', role: 'instructor' },
  { email: 'learner@demo.femto.test', name: 'Priya Nair', role: 'learner' },
  { email: 'learner2@demo.femto.test', name: 'Arjun Mehta', role: 'learner' },
];

interface CourseSpec {
  title: string;
  description: string;
  sections: { title: string; lessons: { title: string; minutes: number; text: string }[] }[];
}

const COURSES: CourseSpec[] = [
  {
    title: 'React Fundamentals',
    description: 'Components, state and effects — the parts of React you use every day.',
    sections: [
      {
        title: 'Getting started',
        lessons: [
          {
            title: 'What React is for',
            minutes: 8,
            text: 'React builds user interfaces out of small, composable components.',
          },
          {
            title: 'Your first component',
            minutes: 12,
            text: 'A component is a function that returns markup.',
          },
        ],
      },
      {
        title: 'State and effects',
        lessons: [
          {
            title: 'useState',
            minutes: 15,
            text: 'State is data that changes over time and re-renders the component.',
          },
          {
            title: 'useEffect',
            minutes: 15,
            text: 'Effects synchronise a component with something outside React.',
          },
        ],
      },
    ],
  },
  {
    title: 'Python for Machine Learning',
    description: 'NumPy, pandas and a first model, from a blank notebook.',
    sections: [
      {
        title: 'Foundations',
        lessons: [
          {
            title: 'Arrays with NumPy',
            minutes: 14,
            text: 'NumPy arrays are fast, typed, n-dimensional containers.',
          },
          {
            title: 'Tables with pandas',
            minutes: 16,
            text: 'A DataFrame is a table with labelled rows and columns.',
          },
          {
            title: 'Your first model',
            minutes: 20,
            text: 'Fit a linear regression and read its coefficients.',
          },
        ],
      },
    ],
  },
  {
    title: 'UX Design Fundamentals',
    description: 'Research, flows and usability heuristics for people who build products.',
    sections: [
      {
        title: 'Thinking like a designer',
        lessons: [
          {
            title: 'Who is this for?',
            minutes: 10,
            text: 'Start every design with the person and the job they are doing.',
          },
          {
            title: 'Ten usability heuristics',
            minutes: 18,
            text: 'Visibility of system status comes first for a reason.',
          },
          {
            title: 'Flows before screens',
            minutes: 12,
            text: 'Sketch the path through the product before any one screen.',
          },
        ],
      },
    ],
  },
];

async function ensureAccount(p: Person): Promise<void> {
  const db = getClient('primary');
  const existing = await db.account.findFirst({
    where: { tenantId: DEMO_TENANT_ID, email: p.email },
  });
  if (existing === null) {
    await call('POST', '/auth/register', { body: { email: p.email, password: DEMO_PASSWORD } });
  }
  const account = await db.account.findFirstOrThrow({
    where: { tenantId: DEMO_TENANT_ID, email: p.email },
  });
  // Bootstrap only: no admin exists yet to grant roles through the API, and the demo sends no real
  // verification email, so the demo accounts are marked verified and active directly.
  if (account.role !== p.role || !account.emailVerified || account.status !== 'active') {
    await db.account.update({
      where: { id: account.id },
      data: { role: p.role, emailVerified: true, status: 'active' },
    });
  }
  await db.userProfile.upsert({
    where: { accountId: account.id },
    update: { displayName: p.name },
    create: { tenantId: DEMO_TENANT_ID, accountId: account.id, displayName: p.name },
  });
}

async function login(email: string): Promise<string> {
  const { data } = await call<{ accessToken: string }>('POST', '/auth/login', {
    body: { email, password: DEMO_PASSWORD },
  });
  return data.accessToken;
}

interface CourseView {
  id: string;
  title: string;
  lifecycleState?: string;
}

async function ensureCourse(token: string, spec: CourseSpec): Promise<string> {
  const { data: list } = await call<{ items: CourseView[] }>('GET', '/courses?limit=100', {
    token,
  });
  const found = list.items.find((c) => c.title === spec.title);
  if (found?.lifecycleState === 'published') return found.id;

  const courseId =
    found?.id ??
    (
      await call<CourseView>('POST', '/courses', {
        token,
        body: { title: spec.title, description: spec.description },
      })
    ).data.id;

  const { data: withSections } = await call<{ sections: { id: string; title: string }[] }>(
    'PUT',
    `/courses/${courseId}/sections`,
    { token, body: { sections: spec.sections.map((s) => ({ title: s.title })) } },
  );

  for (const [i, section] of spec.sections.entries()) {
    const sectionId = withSections.sections[i]!.id;
    for (const lesson of section.lessons) {
      const { data: created } = await call<{ id: string }>(
        'POST',
        `/courses/${courseId}/sections/${sectionId}/lessons`,
        { token, body: { title: lesson.title, durationMinutes: lesson.minutes } },
      );
      await call('PUT', `/courses/${courseId}/lessons/${created.id}/blocks`, {
        token,
        body: { blocks: [{ kind: 'text', text: lesson.text }] },
      });
      await call('POST', `/courses/${courseId}/lessons/${created.id}/publish`, { token });
    }
  }
  await call('POST', `/courses/${courseId}/publish`, { token });
  return courseId;
}

async function enrolAndProgress(
  token: string,
  courseId: string,
  completeCount: number,
): Promise<void> {
  await call('POST', `/courses/${courseId}/enroll`, { token, body: {}, okStatuses: [409] });
  const { data: curriculum } = await call<{ sections: { lessons: { id: string }[] }[] }>(
    'GET',
    `/courses/${courseId}/learn`,
    { token },
  );
  const lessons = curriculum.sections.flatMap((s) => s.lessons);
  for (const lesson of lessons.slice(0, completeCount)) {
    await call('POST', `/courses/${courseId}/lessons/${lesson.id}/complete`, {
      token,
      body: {},
      okStatuses: [409],
    });
  }
}

async function main(): Promise<void> {
  for (const p of PEOPLE) await ensureAccount(p);

  const instructor = await login('instructor@demo.femto.test');
  const ids: string[] = [];
  for (const spec of COURSES) ids.push(await ensureCourse(instructor, spec));

  const priya = await login('learner@demo.femto.test');
  await enrolAndProgress(priya, ids[0]!, 4); // React: complete -> certificate
  await enrolAndProgress(priya, ids[1]!, 2);
  await enrolAndProgress(priya, ids[2]!, 1);
  const arjun = await login('learner2@demo.femto.test');
  await enrolAndProgress(arjun, ids[0]!, 1);

  process.stdout.write(
    `Demo ready: ${PEOPLE.length} accounts, ${COURSES.length} published courses. Password: ${DEMO_PASSWORD}\n`,
  );
}

main()
  .catch((err: unknown) => {
    process.stderr.write(`Demo seed failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(() => disconnectAll());
