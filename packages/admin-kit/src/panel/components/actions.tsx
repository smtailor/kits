import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api';
import { usePanel } from '../context';
import { plural } from '../format';
import type { ActionMeta, ActionOutput, Job, ResourceMeta } from '../types';
import { FieldInput, fieldDefaults, formPayload, initialForm, isFieldVisible, type FormState } from './fields';
import { JobProgress } from './jobs';
import { Button, Dialog, Icon } from './ui';

export const RESTORE_ACTION: ActionMeta = {
  name: 'restore',
  label: 'Przywróć z kosza',
  input: [],
  confirm: null,
  bulk: false,
  global: false,
  danger: false,
};

export type ActionTarget = { kind: 'record'; id: string } | { kind: 'bulk'; ids: string[] } | { kind: 'global' };

/** Czy akcję trzeba potwierdzić albo uzupełnić przed wykonaniem. */
export function needsDialog(action: ActionMeta, target: ActionTarget): boolean {
  return action.input.length > 0 || Boolean(action.confirm) || action.danger || target.kind === 'bulk';
}

/** Wykonanie akcji: okno z formularzem i potwierdzeniem, a potem wynik (w tym wartość jednorazowa). */
export function ActionDialog({
  resource,
  action,
  target,
  initial,
  onClose,
  onDone,
}: {
  resource: ResourceMeta;
  action: ActionMeta;
  target: ActionTarget;
  /** Wartości startowe pól akcji (np. część, do której dodajemy ofertę). */
  initial?: Record<string, unknown>;
  onClose: () => void;
  onDone: (output: ActionOutput) => void;
}) {
  const { api, notify } = usePanel();
  const [form, setForm] = useState<FormState>(() => initialForm(action.input, { ...fieldDefaults(action.input), ...initial }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionOutput | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [jobFinished, setJobFinished] = useState(false);
  const skipForm = !needsDialog(action, target);
  const started = useRef(false);

  const run = async () => {
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const input = formPayload(action.input, form);
      const output =
        target.kind === 'record'
          ? await api.recordAction(resource.name, target.id, action.name, input)
          : await api.collectionAction(resource.name, action.name, input, target.kind === 'bulk' ? target.ids : undefined);
      onDone(output);
      if (output.job) {
        setJob(output.job);
      } else if (output.secret || output.failed?.length) {
        setResult(output);
      } else {
        notify(output.message ?? 'Gotowe.');
        onClose();
      }
    } catch (error) {
      if (error instanceof ApiError && error.fields && Object.keys(error.fields).length && action.input.length) {
        setErrors(error.fields);
        setMessage(error.message);
      } else if (skipForm) {
        notify(error instanceof Error ? error.message : 'Nie udało się.', 'error');
        onClose();
      } else {
        setMessage(error instanceof Error ? error.message : 'Nie udało się.');
      }
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    // Akcja bez formularza i bez potwierdzenia rusza od razu (ref chroni przed podwójnym wywołaniem).
    if (skipForm && !started.current) {
      started.current = true;
      void run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (job) {
    return (
      <Dialog
        title={action.label}
        onClose={onClose}
        footer={
          <Button variant="primary" onClick={onClose}>
            Zamknij
          </Button>
        }
      >
        <JobProgress
          initial={job}
          onFinish={(finished) => {
            setJobFinished(true);
            notify(finished.message || 'Gotowe.', finished.status === 'done' ? 'success' : 'error');
            onDone({});
          }}
        />
        {jobFinished ? null : <p className="muted small">Możesz zamknąć to okno — zadanie działa dalej, a postęp widać na liście.</p>}
      </Dialog>
    );
  }

  if (skipForm && !result) return null;

  if (result) return <ResultDialog output={result} onClose={onClose} />;

  const count = target.kind === 'bulk' ? target.ids.length : 0;
  return (
    <Dialog
      title={action.label}
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Anuluj
          </Button>
          <Button variant={action.danger ? 'danger' : 'primary'} busy={busy} form="action-form" type="submit">
            {target.kind === 'bulk' ? `${action.label} (${count})` : action.label}
          </Button>
        </>
      }
    >
      <form
        id="action-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        {action.description ? <p className="muted">{action.description}</p> : null}
        {target.kind === 'bulk' ? (
          <p>
            Akcja zostanie wykonana dla {count} {plural(count, 'zaznaczonego rekordu', 'zaznaczonych rekordów', 'zaznaczonych rekordów')}.
          </p>
        ) : null}
        {action.confirm ? <p className="confirm-text">{action.confirm}</p> : action.danger && !action.input.length ? <p className="confirm-text">Na pewno?</p> : null}
        {action.input.filter((field) => isFieldVisible(field, form)).map((field, index) => (
          <FieldInput
            key={field.key}
            field={field}
            value={form[field.key]}
            onChange={(value) => setForm((f) => ({ ...f, [field.key]: value }))}
            error={errors[field.key]}
            autoFocus={index === 0}
          />
        ))}
        {message ? (
          <p className="form-message" role="alert">
            {message}
          </p>
        ) : null}
      </form>
    </Dialog>
  );
}

function ResultDialog({ output, onClose }: { output: ActionOutput; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!output.secret) return;
    try {
      await navigator.clipboard.writeText(output.secret.value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Dialog
      title={output.message ?? 'Gotowe'}
      onClose={onClose}
      footer={
        <Button variant="primary" onClick={onClose}>
          {output.secret ? 'Zapisałem, zamknij' : 'Zamknij'}
        </Button>
      }
    >
      {output.secret ? (
        <div className="secret">
          <p className="field-label">{output.secret.label}</p>
          <div className="secret-row">
            <code className="secret-value" data-testid="secret-value">
              {output.secret.value}
            </code>
            <Button onClick={copy}>
              <Icon name="copy" /> {copied ? 'Skopiowano' : 'Kopiuj'}
            </Button>
          </div>
          <p className="muted">Ta wartość jest pokazywana tylko raz. Przekaż ją bezpiecznie i nie zapisuj w miejscach dostępnych dla innych.</p>
        </div>
      ) : null}
      {output.failed?.length ? (
        <div>
          <p>Nie udało się dla:</p>
          <ul className="failed-list">
            {output.failed.map((f) => (
              <li key={f.id}>
                <code>{f.id}</code>: {f.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Dialog>
  );
}

export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: {
  title: string;
  text: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      title={title}
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Anuluj
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            busy={busy}
            autoFocus
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm();
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Nie udało się.');
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p>{text}</p>
      {error ? (
        <p className="form-message" role="alert">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}
