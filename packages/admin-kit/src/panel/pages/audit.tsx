import { useState } from 'react';
import { useLoad, usePanel } from '../context';
import { displayText, formatDateTime, relativeTime } from '../format';
import { Link, navigate, useLocation, withParams } from '../router';
import type { AuditEntry, Manifest } from '../types';
import { Button, Empty, ErrorBox, Spinner } from '../components/ui';

const OPS: Record<string, string> = {
  create: 'Dodanie',
  update: 'Edycja',
  trash: 'Przeniesienie do kosza',
  delete: 'Usunięcie',
  restore: 'Przywrócenie z kosza',
  login: 'Logowanie',
  password: 'Zmiana hasła',
  settings: 'Zmiana ustawień',
};

function opLabel(entry: AuditEntry, manifest: Manifest): string {
  if (entry.op.startsWith('action:')) {
    const name = entry.op.slice(7);
    const action = manifest.resources.find((r) => r.name === entry.resource)?.actions.find((a) => a.name === name);
    return action ? action.label : `Akcja ${name}`;
  }
  return OPS[entry.op] ?? entry.op;
}

function where(entry: AuditEntry, manifest: Manifest) {
  if (entry.resource === '_settings') return <Link to="/settings">Ustawienia: {entry.recordTitle}</Link>;
  if (entry.resource === '_auth') return <span>Konto panelu: {entry.recordTitle}</span>;
  const resource = manifest.resources.find((r) => r.name === entry.resource);
  if (!resource) return <span>{entry.recordTitle ?? entry.resource}</span>;
  if (!entry.recordId) return <Link to={`/r/${resource.name}`}>{resource.label.many}</Link>;
  return (
    <span>
      {resource.label.one}:{' '}
      {entry.op === 'delete' ? <span>{entry.recordTitle}</span> : <Link to={`/r/${resource.name}/${encodeURIComponent(entry.recordId)}`}>{entry.recordTitle || entry.recordId}</Link>}
    </span>
  );
}

function ChangeValue({ entry, field, value, manifest }: { entry: AuditEntry; field: string; value: unknown; manifest: Manifest }) {
  const meta = manifest.resources.find((r) => r.name === entry.resource)?.fields.find((f) => f.key === field);
  const text = displayText(meta, value);
  return text ? <span>{text}</span> : <span className="muted">puste</span>;
}

export function AuditItem({ entry, compact, showWhere = true }: { entry: AuditEntry; compact?: boolean; showWhere?: boolean }) {
  const { manifest } = usePanel();
  const [open, setOpen] = useState(!compact);
  const hasDetails = entry.changes.length > 0 || Boolean(entry.message);
  return (
    <li className="audit-item">
      <div className="audit-line">
        <span className="audit-op">{opLabel(entry, manifest)}</span>
        {showWhere ? <span className="audit-where">{where(entry, manifest)}</span> : null}
        <span className="audit-meta">
          {entry.actor.name}{entry.actor.via === 'smtailor' ? ' (SMTailor)' : ''} · <time dateTime={entry.at} title={formatDateTime(entry.at)}>{relativeTime(entry.at)}</time>
        </span>
        {compact && hasDetails ? (
          <button type="button" className="link-button" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? 'Zwiń' : 'Szczegóły'}
          </button>
        ) : null}
      </div>
      {open && hasDetails ? (
        <div className="audit-details">
          {entry.changes.length ? (
            <table className="changes">
              <tbody>
                {entry.changes.map((c) => (
                  <tr key={c.field}>
                    <th scope="row">{c.label}</th>
                    <td className="before">
                      <ChangeValue entry={entry} field={c.field} value={c.before} manifest={manifest} />
                    </td>
                    <td aria-hidden>→</td>
                    <td className="after">
                      <ChangeValue entry={entry} field={c.field} value={c.after} manifest={manifest} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {entry.message ? <p className="audit-message">{entry.message}</p> : null}
        </div>
      ) : null}
    </li>
  );
}

export function AuditList({ query, compact, showWhere = true }: { query: string; compact?: boolean; showWhere?: boolean }) {
  const { api } = usePanel();
  const state = useLoad(() => api.audit(query), [query]);
  if (state.loading && !state.data) return <Spinner />;
  if (state.error) return <ErrorBox error={state.error} onRetry={state.reload} />;
  if (!state.data?.items.length) return <Empty title="Brak wpisów w dzienniku" />;
  return (
    <ul className="audit-list">
      {state.data.items.map((entry) => (
        <AuditItem key={entry.id} entry={entry} compact={compact} showWhere={showWhere} />
      ))}
    </ul>
  );
}

export function AuditPage() {
  const { api, manifest } = usePanel();
  const { params } = useLocation();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const resource = params.get('resource') ?? '';
  const query = withParams(new URLSearchParams(), { page: String(page), pageSize: '50', resource: resource || null });
  const state = useLoad(() => api.audit(query), [query]);
  const pages = state.data ? Math.max(1, Math.ceil(state.data.total / state.data.pageSize)) : 1;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Dziennik zmian</h1>
          <p className="muted">Kto, kiedy i co zmienił w panelu.</p>
        </div>
        <label className="inline-field">
          <span>Zakładka</span>
          <select value={resource} onChange={(e) => navigate(`/audit${withParams(params, { resource: e.target.value || null, page: null })}`, { replace: true })}>
            <option value="">Wszystkie</option>
            {manifest.resources.map((r) => (
              <option key={r.name} value={r.name}>
                {r.label.many}
              </option>
            ))}
            <option value="_settings">Ustawienia</option>
            <option value="_auth">Logowania</option>
          </select>
        </label>
      </header>
      {state.loading && !state.data ? <Spinner /> : null}
      {state.error ? <ErrorBox error={state.error} onRetry={state.reload} /> : null}
      {state.data && !state.data.items.length ? <Empty title="Brak wpisów" /> : null}
      {state.data?.items.length ? (
        <>
          <ul className="audit-list">
            {state.data.items.map((entry) => (
              <AuditItem key={entry.id} entry={entry} compact />
            ))}
          </ul>
          <nav className="pagination" aria-label="Strony">
            <Button disabled={page <= 1} onClick={() => navigate(`/audit${withParams(params, { page: String(page - 1) })}`)}>
              Nowsze
            </Button>
            <span>
              Strona {page} z {pages}
            </span>
            <Button disabled={page >= pages} onClick={() => navigate(`/audit${withParams(params, { page: String(page + 1) })}`)}>
              Starsze
            </Button>
          </nav>
        </>
      ) : null}
    </div>
  );
}
