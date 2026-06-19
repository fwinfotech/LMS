import { Badge, Button, Card, PageHeader } from '@repo/ui-web';
import { type ReactNode, useState } from 'react';

import {
  useAssessmentSubmissions,
  useCatalog,
  useCourseAssessments,
  useGradeSubmission,
} from '../lib/api-hooks';

const selectStyle = {
  padding: '9px 12px',
  borderRadius: 11,
  border: '1px solid var(--border)',
  background: 'var(--surface)',
  color: 'var(--text)',
  fontSize: 13,
  fontFamily: 'var(--font-body)',
  minWidth: 200,
} as const;

const statusTone = (s: string): 'success' | 'warn' | 'primary' =>
  s === 'graded' ? 'success' : s === 'submitted' ? 'warn' : 'primary';

/** Teacher grading console (041) — course → assessment → submissions queue with auto/manual grade. */
export const Teach = (): ReactNode => {
  const { data: catalog } = useCatalog('');
  const [courseId, setCourseId] = useState('');
  const [assessmentId, setAssessmentId] = useState('');
  const { data: assessments } = useCourseAssessments(courseId);
  const subs = useAssessmentSubmissions(assessmentId);
  const grade = useGradeSubmission(assessmentId);
  const [scores, setScores] = useState<Record<string, string>>({});

  const courses = catalog?.items ?? [];

  return (
    <div>
      <PageHeader eyebrow="Teach" title="Grading" />

      <Card>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            value={courseId}
            onChange={(e) => {
              setCourseId(e.target.value);
              setAssessmentId('');
            }}
            style={selectStyle}
            aria-label="Course"
          >
            <option value="">Select a course…</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          <select
            value={assessmentId}
            onChange={(e) => setAssessmentId(e.target.value)}
            style={selectStyle}
            aria-label="Assessment"
            disabled={courseId === ''}
          >
            <option value="">Select an assessment…</option>
            {(assessments ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
          </select>
        </div>
      </Card>

      {assessmentId !== '' ? (
        <div style={{ marginTop: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <span style={{ fontSize: 14, fontWeight: 800 }}>Grading queue</span>
            {subs.data ? (
              <Badge tone="warn">
                {subs.data.filter((s) => s.status !== 'graded').length} pending
              </Badge>
            ) : null}
          </div>
          {subs.isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}
          {!subs.isLoading && (subs.data ?? []).length === 0 ? (
            <Card>
              <p style={{ margin: 0, color: 'var(--muted)' }}>
                No submissions yet for this assessment.
              </p>
            </Card>
          ) : null}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {(subs.data ?? []).map((s) => (
              <div
                key={s.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                  background: 'var(--surface)',
                  border: '1px solid var(--border)',
                  borderRadius: 14,
                  padding: 14,
                  boxShadow: 'var(--shadow)',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, fontFamily: 'var(--font-mono)' }}>
                    {s.id.slice(0, 8)} · attempt {s.attemptNumber}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--faint)' }}>
                    {new Date(s.submittedAt).toLocaleString()}
                    {s.score !== null
                      ? ` · ${s.score}${s.maxScore !== null ? `/${s.maxScore}` : ''}`
                      : ''}
                  </div>
                </div>
                <Badge tone={statusTone(s.status)}>{s.status}</Badge>
                <Button
                  variant="secondary"
                  loading={grade.auto.isPending}
                  onClick={() => grade.auto.mutate(s.id)}
                >
                  Auto-grade
                </Button>
                <input
                  type="number"
                  min={0}
                  placeholder="Score"
                  value={scores[s.id] ?? ''}
                  onChange={(e) => setScores((p) => ({ ...p, [s.id]: e.target.value }))}
                  style={{ ...selectStyle, minWidth: 90, width: 90 }}
                  aria-label="Manual score"
                />
                <Button
                  loading={grade.manual.isPending}
                  disabled={(scores[s.id] ?? '') === ''}
                  onClick={() =>
                    grade.manual.mutate({ submissionId: s.id, score: Number(scores[s.id]) })
                  }
                >
                  Grade
                </Button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};
