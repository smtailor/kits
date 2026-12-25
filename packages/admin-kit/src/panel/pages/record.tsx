import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api';
import { ActionDialog, ConfirmDialog, RESTORE_ACTION, type ActionTarget } from '../components/actions';
import { FieldInput, FieldValue, changedValues, draftValues, fieldDefaults, formPayload, groupBySection, initialForm, type FormState } from '../components/fields';
import { ActiveJobs } from '../components/jobs';
import { Badge, Button, ErrorBox, Icon, Spinner } from '../components/ui';
import { RecordView } from '../components/views';
import { useLoad, usePanel } from '../context';
import { Link, navigate, useLocation } from '../router';
import type { ActionMeta, Detail, Field, ResourceMeta } from '../types';
import { AuditList } from './audit';

/**
 * Podpowiedzi na żywo pod polami (zasób z `hints`): po otwarciu formularza i chwilę po każdej zmianie.
 * Poprzednie zostają do czasu nowych, spóźniona odpowiedź jest pomijana, a błąd niczego nie blokuje.
 */
function useFormHints(resource: ResourceMeta, fields: Field[], form: FormState, id: string | null, active = true): Record<string, string> {
  const { api } = usePanel();
  const apiRef = useRef(api);
  apiRef.current = api;
  const [hints, setHints] = useState<Record<string, string>>({});
  const asked = useRef(false);
  const draft = active && resource.hints ? JSON.stringify(draftValues(fields, form)) : null;
  useEffect(() => {
    if (draft === null) {
      asked.current = false;
      setHints({});
      return undefined;
    }
    let stale = false;
    const timer = setTimeout(
      () => {
        apiRef.current.hints(resource.name, JSON.parse(draft) as Record<string, unknown>, id ?? undefined).then(
          (result) => {
            if (!stale) setHints(result?.hints ?? {});
          },
          () => undefined,
        );
      },
      asked.current ? 400 : 0,
    );
    asked.current = true;
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [resource.name, id, draft]);
  return hints;
}

function FormFields({
  fields,
  form,
  setForm,
  errors,
  hints = {},
  detail,
}: {
  fields: Field[];
  form: FormState;
  setForm: (updater: (f: FormState) => FormState) => void;
  errors: Record<string, string>;
  hints?: Record<string, string>;
  detail?: Detail;
}) {
  return (
    <>
      {groupBySection(fields, { ...(detail?.item.values ?? {}), ...form }).map((group, gi) => (
        <fieldset key={group.section ?? `g${gi}`} className="form-section">
          {group.section ? <legend>{group.section}</legend> : null}
          <div className="form-grid">
            {group.fields.map((field, index) =>
              field.readOnly || (detail && field.createOnly) ? (
                detail ? (
                  <div key={field.key} className="field field-static">
                    <span className="field-label">{field.label}</span>
                    <div className="static-value">
                      <FieldValue field={field} value={detail.item.values[field.key]} refs={detail.refs} />
                    </div>
                  </div>
                ) : null
              ) : (
                <div key={field.key} className={['textarea', 'json', 'tags', 'list'].includes(field.type) ? 'span-2' : ''}>
                  <FieldInput
                    field={field}
                    value={form[field.key]}
                    onChange={(value) => setForm((f) => ({ ...f, [field.key]: value }))}
                    error={errors[field.key]}
                    hint={hints[field.key]}
                    errors={errors}
                    autoFocus={gi === 0 && index === 0}
                    refs={detail?.refs}
                  />
                </div>
              ),
            )}
          </div>
        </fieldset>
      ))}
    </>
  );
}

export function CreatePage({ resource }: { resource: ResourceMeta }) {
  const { api, notify } = usePanel();
  const { params } = useLocation();
  const fields = resource.fields.filter((f) => !f.readOnly);
  // Wartości startowe z adresu (`?pole=id`) — tylko pola wyboru rekordu, np. z zakładki „Oferty” części.
  // Start: wartości startowe pól (z `defaults` zasobu), a pola-odnośniki także z adresu.
  const [form, setForm] = useState<FormState>(() =>
    initialForm(fields, { ...fieldDefaults(fields), ...Object.fromEntries(fields.filter((f) => f.type === 'ref' && params.get(f.key)).map((f) => [f.key, params.get(f.key)])) }),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const hints = useFormHints(resource, fields, form, null);
  const base = `/r/${resource.name}`;

  if (!resource.can.create) return <ErrorBox error={new Error('Nie możesz dodawać rekordów w tej zakładce.')} />;

  return (
    <div className="page page-narrow">
      <nav className="breadcrumbs" aria-label="Ścieżka">
        <Link to={base}>{resource.label.many}</Link> <span aria-hidden>›</span> <span>Nowy</span>
      </nav>
      <header className="page-header">
        <h1>Dodaj: {resource.label.one.toLowerCase()}</h1>
      </header>
      <form
        className="card"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErrors({});
          setMessage(null);
          try {
            const created = await api.create(resource.name, formPayload(fields, form));
            notify(`Dodano: ${created.item.title}`);
            navigate(`${base}/${encodeURIComponent(created.item.id)}`, { replace: true });
          } catch (err) {
            if (err instanceof ApiError) {
              setErrors(err.fields ?? {});
              setMessage(err.message);
            } else setMessage('Nie udało się zapisać.');
            setBusy(false);
          }
        }}
      >
        <FormFields fields={fields} form={form} setForm={setForm} errors={errors} hints={hints} />
        {message ? (
          <p className="form-message" role="alert">
            {message}
          </p>
        ) : null}
        <div className="form-actions">
          <Button onClick={() => navigate(base)}>Anuluj</Button>
          <Button type="submit" variant="primary" busy={busy}>
            Zapisz
          </Button>
        </div>
      </form>
    </div>
  );
}

export function RecordPage({ resource, id }: { resource: ResourceMeta; id: string }) {
  const { api, notify } = usePanel();
  const state = useLoad(() => api.get(resource.name, id), [resource.name, id]);
  const [tab, setTab] = useState<string>('data');
  const [viewVersion, setViewVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<FormState>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState<{ action: ActionMeta; target: ActionTarget } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  const hints = useFormHints(resource, resource.fields.filter((f) => !f.readOnly && !f.createOnly), form, id, editing);
  const base = `/r/${resource.name}`;

  if (state.loading && !state.data) return <Spinner />;
  if (state.error && !state.data) {
    return (
      <div className="page">
        <nav className="breadcrumbs" aria-label="Ścieżka">
          <Link to={base}>{resource.label.many}</Link>
        </nav>
        <ErrorBox error={state.error} onRetry={state.reload} />
      </div>
    );
  }
  const detail = state.data!;
  const editable = resource.fields.filter((f) => !f.readOnly && !f.createOnly);
  const actions = detail.actions
    .map((name) => (name === 'restore' ? RESTORE_ACTION : resource.actions.find((a) => a.name === name)))
    .filter((a): a is ActionMeta => Boolean(a));

  const startEdit = () => {
    setForm(initialForm(editable, detail.item.values));
    setErrors({});
    setMessage(null);
    setEditing(true);
    setTab('data');
  };

  const save = async () => {
    const changes = changedValues(editable, form, detail.item.values);
    if (!Object.keys(changes).length) {
      setEditing(false);
      return;
    }
    setBusy(true);
    setErrors({});
    setMessage(null);
    try {
      const updated = await api.update(resource.name, id, changes);
      state.replace(updated);
      setEditing(false);
      setHistoryVersion((v) => v + 1);
      notify('Zapisano zmiany.');
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fields ?? {});
        setMessage(err.message);
      } else setMessage('Nie udało się zapisać.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <nav className="breadcrumbs" aria-label="Ścieżka">
        <Link to={base + (detail.item.deleted ? '?view=trash' : '')}>{resource.label.many}</Link> <span aria-hidden>›</span> <span>{detail.item.title}</span>
      </nav>
      <header className="page-header">
        <div>
          <h1>
            {detail.item.title} {detail.item.deleted ? <Badge tone="danger">w koszu</Badge> : null}
          </h1>
          <p className="muted small">{resource.label.one}</p>
        </div>
        {!editing ? (
          <div className="header-actions">
            {actions.map((action) => (
              <Button key={action.name} variant={action.danger ? 'danger' : action.name === 'restore' ? 'primary' : 'secondary'} onClick={() => setRunning({ action, target: { kind: 'record', id } })}>
                {action.label}
              </Button>
            ))}
            {detail.can.update && editable.length ? (
              <Button variant="primary" onClick={startEdit}>
                Edytuj
              </Button>
            ) : null}
            {detail.can.delete ? (
              <Button variant="ghost" onClick={() => setDeleting(true)} aria-label={resource.trash ? 'Przenieś do kosza' : 'Usuń'} title={resource.trash ? 'Przenieś do kosza' : 'Usuń'}>
                <Icon name="trash" />
              </Button>
            ) : null}
          </div>
        ) : null}
      </header>

      <ActiveJobs resource={resource.name} version={viewVersion} onFinish={() => {
        state.reload();
        setViewVersion((v) => v + 1);
        setHistoryVersion((v) => v + 1);
      }} />

      <div className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'data'} onClick={() => setTab('data')}>
          Dane
        </button>
        {(resource.views ?? []).map((view) => (
          <button key={view.name} type="button" role="tab" aria-selected={tab === `view:${view.name}`} onClick={() => setTab(`view:${view.name}`)} disabled={editing}>
            {view.label}
          </button>
        ))}
        <button type="button" role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')} disabled={editing}>
          <Icon name="history" /> Historia zmian
        </button>
      </div>

      {tab === 'data' && editing ? (
        <form
          className="card"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <FormFields fields={resource.fields} form={form} setForm={setForm} errors={errors} hints={hints} detail={detail} />
          {message ? (
            <p className="form-message" role="alert">
              {message}
            </p>
          ) : null}
          <div className="form-actions">
            <Button onClick={() => setEditing(false)} disabled={busy}>
              Anuluj
            </Button>
            <Button type="submit" variant="primary" busy={busy}>
              Zapisz zmiany
            </Button>
          </div>
        </form>
      ) : null}

      {tab === 'data' && !editing ? (
        <div className="card">
          {groupBySection(resource.fields, detail.item.values).map((group, gi) => (
            <section key={group.section ?? `g${gi}`} className="detail-section">
              {group.section ? <h2 className="section-title">{group.section}</h2> : null}
              <dl className="detail-grid">
                {group.fields.map((field) => (
                  <div key={field.key} className={['textarea', 'json', 'tags', 'list'].includes(field.type) ? 'span-2' : ''}>
                    <dt>{field.label}</dt>
                    <dd>
                      <FieldValue field={field} value={detail.item.values[field.key]} refs={detail.refs} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      ) : null}

      {(resource.views ?? []).map((view) =>
        tab === `view:${view.name}` ? (
          <RecordView key={view.name} resource={resource} id={id} view={view} version={viewVersion} onChange={() => {
            state.reload();
            setHistoryVersion((v) => v + 1);
          }} />
        ) : null,
      )}

      {tab === 'history' ? (
        <div className="card">
          <AuditList key={historyVersion} query={`?resource=${encodeURIComponent(resource.name)}&recordId=${encodeURIComponent(id)}&pageSize=50`} showWhere={false} />
        </div>
      ) : null}

      {running ? (
        <ActionDialog
          resource={resource}
          action={running.action}
          target={running.target}
          onClose={() => {
            // Zadanie w tle trwa dalej: po zamknięciu okna jego pasek pokazuje się nad zakładkami.
            if (running.action.background) setViewVersion((v) => v + 1);
            setRunning(null);
          }}
          onDone={(output) => {
            if (output.job) return;
            if (output.item) state.replace(output.item);
            else state.reload();
            setHistoryVersion((v) => v + 1);
            setViewVersion((v) => v + 1);
          }}
        />
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title={resource.trash ? 'Przenieść do kosza?' : 'Usunąć na zawsze?'}
          text={
            resource.trash
              ? `„${detail.item.title}” trafi do kosza. Można go stamtąd przywrócić.`
              : `„${detail.item.title}” zostanie usunięty bez możliwości przywrócenia.`
          }
          confirmLabel={resource.trash ? 'Przenieś do kosza' : 'Usuń na zawsze'}
          danger
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await api.remove(resource.name, id);
            notify(resource.trash ? 'Przeniesiono do kosza.' : 'Usunięto.');
            navigate(base, { replace: true });
          }}
        />
      ) : null}
    </div>
  );
}
