import { Button, PageHeader } from '@repo/ui-web';
import { type ReactNode, useState } from 'react';
import { useParams } from 'react-router-dom';

import { type AnswerEntry, useAssessmentTake, useSubmitAssessment } from '../lib/api-hooks';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

/** Learner assessment / quiz (039) — wired to GET /v1/assessments/:id/take + POST submissions. */
export const Assessment = (): ReactNode => {
  const { assessmentId = '' } = useParams();
  const { data, isLoading, isError } = useAssessmentTake(assessmentId);
  const submit = useSubmitAssessment(assessmentId);
  const [answers, setAnswers] = useState<Record<string, (number | string)[]>>({});
  const [current, setCurrent] = useState(0);

  if (isLoading) return <p style={{ color: 'var(--muted)' }}>Loading…</p>;
  if (isError || data === undefined) return <p role="alert">Couldn’t load this assessment.</p>;

  const questions = data.questions;
  const total = questions.length;
  const q = questions[current];
  const answeredCount = Object.values(answers).filter((a) => a.length > 0).length;
  const setAnswer = (qid: string, response: (number | string)[]): void =>
    setAnswers((prev) => ({ ...prev, [qid]: response }));

  if (submit.isSuccess) {
    return (
      <div>
        <PageHeader eyebrow="Assessment" title={data.title} />
        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 16,
            padding: 24,
            boxShadow: 'var(--shadow)',
          }}
        >
          <div style={{ fontSize: 16, fontWeight: 800, color: 'var(--success)' }}>Submitted ✓</div>
          <p style={{ color: 'var(--muted)', marginTop: 8 }}>
            Your responses were recorded{submit.data?.status ? ` (${submit.data.status})` : ''}.
            Results appear once grading completes.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader eyebrow="Assessment" title={data.title} />
      <div
        style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.7fr) minmax(0,1fr)', gap: 16 }}
      >
        {/* Question card */}
        <div
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 16,
            padding: 20,
            boxShadow: 'var(--shadow)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--primary)' }}>
              Question {current + 1} of {total}
            </span>
            <div style={{ flex: 1 }} />
            {data.timeLimitMinutes ? (
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: 'var(--warn)',
                  background: 'var(--warn-weak)',
                  padding: '5px 11px',
                  borderRadius: 99,
                  fontFamily: 'var(--font-mono)',
                }}
              >
                {data.timeLimitMinutes}:00
              </span>
            ) : null}
          </div>
          <div
            style={{
              height: 6,
              borderRadius: 99,
              background: 'var(--inset)',
              overflow: 'hidden',
              marginBottom: 18,
            }}
          >
            <div
              style={{
                height: '100%',
                width: `${total ? ((current + 1) / total) * 100 : 0}%`,
                background: 'var(--primary)',
                borderRadius: 99,
              }}
            />
          </div>

          {q ? (
            <>
              <div style={{ fontSize: 17, fontWeight: 700, lineHeight: 1.45, marginBottom: 16 }}>
                {q.prompt}
              </div>
              {q.options.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {q.options.map((opt, i) => {
                    const selected = (answers[q.id] ?? []).includes(i);
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setAnswer(q.id, [i])}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: '12px 14px',
                          borderRadius: 12,
                          textAlign: 'left',
                          cursor: 'pointer',
                          background: selected ? 'var(--primary-weak)' : 'var(--surface)',
                          border: `1px solid ${selected ? 'var(--primary)' : 'var(--border)'}`,
                          color: 'var(--text)',
                        }}
                      >
                        <span
                          style={{
                            width: 26,
                            height: 26,
                            borderRadius: 8,
                            display: 'grid',
                            placeItems: 'center',
                            fontWeight: 700,
                            fontSize: 12,
                            background: selected ? 'var(--primary)' : 'var(--inset)',
                            color: selected ? 'var(--on-primary)' : 'var(--muted)',
                          }}
                        >
                          {LETTERS[i] ?? i + 1}
                        </span>
                        <span style={{ fontSize: 13.5, fontWeight: 600 }}>{opt}</span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <textarea
                  value={String((answers[q.id] ?? [''])[0] ?? '')}
                  onChange={(e) => setAnswer(q.id, [e.target.value])}
                  placeholder="Type your answer…"
                  rows={5}
                  style={{
                    width: '100%',
                    padding: 12,
                    borderRadius: 12,
                    border: '1px solid var(--border)',
                    background: 'var(--surface)',
                    color: 'var(--text)',
                    fontFamily: 'var(--font-body)',
                    fontSize: 13.5,
                    resize: 'vertical',
                  }}
                />
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 20 }}>
                <Button
                  variant="secondary"
                  disabled={current === 0}
                  onClick={() => setCurrent((c) => Math.max(0, c - 1))}
                >
                  Previous
                </Button>
                <div style={{ flex: 1 }} />
                {current < total - 1 ? (
                  <Button onClick={() => setCurrent((c) => Math.min(total - 1, c + 1))}>
                    Next
                  </Button>
                ) : null}
              </div>
            </>
          ) : (
            <p style={{ color: 'var(--muted)' }}>This assessment has no questions yet.</p>
          )}
        </div>

        {/* Navigator + submit */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 16,
              padding: 16,
              boxShadow: 'var(--shadow)',
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 800, marginBottom: 12 }}>
              Question navigator
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: 8 }}>
              {questions.map((qq, i) => {
                const answered = (answers[qq.id] ?? []).length > 0;
                const isCur = i === current;
                return (
                  <button
                    key={qq.id}
                    type="button"
                    onClick={() => setCurrent(i)}
                    style={{
                      aspectRatio: '1',
                      borderRadius: 9,
                      border: `1px solid ${isCur ? 'var(--primary)' : 'var(--border)'}`,
                      background: answered ? 'var(--primary)' : 'var(--surface-2)',
                      color: answered ? 'var(--on-primary)' : 'var(--muted)',
                      fontWeight: 700,
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    {i + 1}
                  </button>
                );
              })}
            </div>
          </div>
          <div
            style={{
              background: 'var(--primary-weak)',
              border: '1px solid color-mix(in srgb,var(--primary) 22%, transparent)',
              borderRadius: 16,
              padding: 16,
            }}
          >
            <div style={{ fontSize: 12.5, color: 'var(--muted)', marginBottom: 10 }}>
              {answeredCount} of {total} answered
            </div>
            {submit.isError ? (
              <p role="alert" style={{ fontSize: 12.5, color: 'var(--danger)', marginTop: 0 }}>
                {submit.error instanceof Error ? submit.error.message : 'Submission failed.'}
              </p>
            ) : null}
            <Button
              style={{ width: '100%' }}
              loading={submit.isPending}
              disabled={data.closed}
              onClick={() => {
                const payload: AnswerEntry[] = questions
                  .map((qq) => ({ questionId: qq.id, response: answers[qq.id] ?? [] }))
                  .filter((a) => a.response.length > 0);
                submit.mutate(payload);
              }}
            >
              {data.closed ? 'Closed' : 'Submit assessment'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
};
