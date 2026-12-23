import { useEffect, useRef, useState } from 'react';
import { usePanel } from '../context';
import { relativeTime } from '../format';
import type { Job } from '../types';
import { Button } from './ui';

const POLL_MS = 1500;

export const JOB_STATUS_LABELS: Record<Job['status'], string> = {
  running: 'Trwa',
  done: 'Gotowe',
  failed: 'Nie udało się',
  cancelled: 'Przerwane',
  interrupted: 'Przerwane',
};

/** Śledzi zadanie do końca: odpytuje co 1,5 s i woła `onFinish` raz, gdy przestanie trwać. */
export function useJob(initial: Job, onFinish?: (job: Job) => void) {
  const { api } = usePanel();
  const [job, setJob] = useState(initial);
  const finished = useRef(initial.status !== 'running');
  const callback = useRef(onFinish);
  callback.current = onFinish;

  useEffect(() => {
    if (initial.status !== 'running') return;
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const { job: next } = await api.job(initial.id);
        if (!alive) return;
        setJob(next);
        if (next.status !== 'running') {
          if (!finished.current) {
            finished.current = true;
            callback.current?.(next);
          }
          return;
        }
      } catch {
        /* chwilowy błąd sieci: próbujemy dalej */
      }
      if (alive) timer = window.setTimeout(tick, POLL_MS);
    };
    timer = window.setTimeout(tick, POLL_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [api, initial.id, initial.status]);

  return { job, setJob };
}

/** Pasek postępu zadania z przyciskiem „Przerwij”. */
export function JobProgress({ initial, onFinish, compact }: { initial: Job; onFinish?: (job: Job) => void; compact?: boolean }) {
  const { api, notify } = usePanel();
  const { job, setJob } = useJob(initial, onFinish);
  const [stopping, setStopping] = useState(false);
  const percent = job.total ? Math.min(100, Math.round((job.done / job.total) * 100)) : null;
  const running = job.status === 'running';
  const tone = job.status === 'done' ? 'success' : job.status === 'running' ? 'brand' : 'danger';

  return (
    <div className={`job job-${tone}${compact ? ' job-compact' : ''}`} role="status" aria-live="polite">
      <div className="job-head">
        <strong>{job.label}</strong>
        {job.recordTitle ? <span className="muted"> · {job.recordTitle}</span> : null}
        <span className={`badge badge-${tone}`}>{JOB_STATUS_LABELS[job.status]}</span>
      </div>
      <div className="progress" aria-hidden>
        <div className={`progress-bar${percent === null && running ? ' progress-indeterminate' : ''}`} style={percent === null ? undefined : { width: `${percent}%` }} />
      </div>
      <div className="job-foot">
        <span className="muted small">
          {job.total ? `${job.done} z ${job.total}` : running ? 'W toku…' : ''}
          {job.message ? `${job.total || running ? ' · ' : ''}${job.message}` : ''}
          {!running && job.finishedAt ? ` · ${relativeTime(job.finishedAt)}` : ''}
        </span>
        {running && !job.cancelRequested ? (
          <Button
            variant="ghost"
            busy={stopping}
            onClick={async () => {
              setStopping(true);
              try {
                setJob((await api.cancelJob(job.id)).job);
              } catch (error) {
                notify(error instanceof Error ? error.message : 'Nie udało się przerwać.', 'error');
              } finally {
                setStopping(false);
              }
            }}
          >
            Przerwij
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Trwające zadania zasobu (np. wyszukiwanie uruchomione wcześniej albo przez kogoś innego). */
export function ActiveJobs({ resource, version, onFinish }: { resource: string; version?: number; onFinish?: () => void }) {
  const { api } = usePanel();
  const [jobs, setJobs] = useState<Job[]>([]);

  useEffect(() => {
    let alive = true;
    api.jobs(resource).then(
      (res) => alive && setJobs(res.items),
      () => alive && setJobs([]),
    );
    return () => {
      alive = false;
    };
  }, [api, resource, version]);

  if (!jobs.length) return null;
  return (
    <div className="jobs">
      {jobs.map((job) => (
        <JobProgress key={job.id} initial={job} compact onFinish={() => onFinish?.()} />
      ))}
    </div>
  );
}
