import { useEffect, useMemo, useState } from 'react';
import { ActionDialog, type ActionTarget } from '../components/actions';
import { FieldInput, FieldValue } from '../components/fields';
import { ActiveJobs } from '../components/jobs';
import { Badge, Button, Empty, ErrorBox, Icon, Spinner } from '../components/ui';
import { useLoad, usePanel } from '../context';
import { displayText, plural } from '../format';
import { Link, navigate, useLocation, withParams } from '../router';
import type { ActionMeta, Field, FilterMeta, ResourceMeta } from '../types';

function filterKeys(params: URLSearchParams): string[] {
  return [...params.keys()].filter((k) => k.startsWith('filter['));
}

function FilterControl({ filter, params, apply }: { filter: FilterMeta; params: URLSearchParams; apply: (changes: Record<string, string | null>) => void }) {
  const key = `filter[${filter.name}]`;
  const value = params.get(key) ?? '';

  if (filter.kind === 'named') {
    return (
      <label className="filter-check">
        <input type="checkbox" checked={value === '1'} onChange={(e) => apply({ [key]: e.target.checked ? '1' : null })} />
        {filter.label}
      </label>
    );
  }

  if (filter.type === 'number' || filter.type === 'date' || filter.type === 'datetime') {
    const inputType = filter.type === 'number' ? 'text' : 'date';
    const from = params.get(`${key}[gte]`) ?? '';
    const to = params.get(`${key}[lte]`) ?? '';
    return (
      <fieldset className="filter-range">
        <legend>{filter.label}</legend>
        <input aria-label={`${filter.label} od`} type={inputType} inputMode={filter.type === 'number' ? 'decimal' : undefined} placeholder="od" defaultValue={from} onBlur={(e) => e.target.value !== from && apply({ [`${key}[gte]`]: e.target.value || null })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
        <span aria-hidden>–</span>
        <input aria-label={`${filter.label} do`} type={inputType} inputMode={filter.type === 'number' ? 'decimal' : undefined} placeholder="do" defaultValue={to} onBlur={(e) => e.target.value !== to && apply({ [`${key}[lte]`]: e.target.value || null })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </fieldset>
    );
  }

  if (filter.type === 'select' || filter.type === 'toggle') {
    const options = filter.type === 'toggle' ? [{ value: 'true', label: 'Tak' }, { value: 'false', label: 'Nie' }] : filter.options ?? [];
    return (
      <label className="filter-select">
        <span>{filter.label}</span>
        <select value={value} onChange={(e) => apply({ [key]: e.target.value || null })}>
          <option value="">Wszystkie</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          <option value="__empty">(puste)</option>
        </select>
      </label>
    );
  }

  if (filter.type === 'ref' && filter.resource) {
    const field: Field = { key: filter.name, type: 'ref', label: filter.label, resource: filter.resource, required: false, readOnly: false, createOnly: false, sensitive: false };
    return (
      <div className="filter-ref">
        <FieldInput field={field} value={value} onChange={(v) => apply({ [key]: typeof v === 'string' && v ? v : null })} />
      </div>
    );
  }

  return (
    <label className="filter-select">
      <span>{filter.label}</span>
      <input type="text" defaultValue={value} placeholder="dokładnie" onBlur={(e) => e.target.value !== value && apply({ [key]: e.target.value || null })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
    </label>
  );
}

export function ListPage({ resource }: { resource: ResourceMeta }) {
  const { api } = usePanel();
  const { params, search } = useLocation();
  const base = `/r/${resource.name}`;
  const state = useLoad(() => api.list(resource.name, search), [resource.name, search]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [running, setRunning] = useState<{ action: ActionMeta; target: ActionTarget } | null>(null);
  const [showFilters, setShowFilters] = useState(() => filterKeys(params).length > 0);
  const [q, setQ] = useState(params.get('q') ?? '');
  const [jobsVersion, setJobsVersion] = useState(0);

  const trash = params.get('view') === 'trash';
  const activeFilters = filterKeys(params).length;
  const fields = useMemo(() => new Map(resource.fields.map((f) => [f.key, f])), [resource]);
  const columns = resource.columns.map((k) => fields.get(k)).filter((f): f is Field => Boolean(f));
  const bulkActions = resource.actions.filter((a) => a.bulk && !a.global);
  const globalActions = resource.actions.filter((a) => a.global);
  const sort = params.get('sort') ?? resource.sort ?? '';
  const sortKey = sort.replace(/^-/, '');
  const sortDesc = sort.startsWith('-');

  useEffect(() => setSelected(new Set()), [resource.name, search]);
  useEffect(() => setQ(params.get('q') ?? ''), [resource.name]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const current = params.get('q') ?? '';
    if (q === current) return;
    const timer = window.setTimeout(() => navigate(base + withParams(params, { q: q.trim() || null, page: null }), { replace: true }), 350);
    return () => window.clearTimeout(timer);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = (changes: Record<string, string | null>) => navigate(base + withParams(params, { ...changes, page: null }), { replace: true });
  const clearFilters = () => {
    const next = new URLSearchParams(params);
    filterKeys(next).forEach((k) => next.delete(k));
    next.delete('q');
    next.delete('page');
    setQ('');
    navigate(base + (next.toString() ? `?${next}` : ''), { replace: true });
  };

  const data = state.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const allSelected = Boolean(data?.items.length) && data!.items.every((i) => selected.has(i.id));

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>{resource.label.many}</h1>
          {resource.description ? <p className="muted">{resource.description}</p> : null}
        </div>
        <div className="header-actions">
          {!trash
            ? globalActions.map((action) => (
                <Button key={action.name} variant={action.danger ? 'danger' : 'secondary'} onClick={() => setRunning({ action, target: { kind: 'global' } })}>
                  {action.label}
                </Button>
              ))
            : null}
          {resource.can.create && !trash ? (
            <Button variant="primary" onClick={() => navigate(`${base}/new`)}>
              <Icon name="plus" /> Dodaj
            </Button>
          ) : null}
        </div>
      </header>

      <ActiveJobs resource={resource.name} version={jobsVersion} onFinish={state.reload} />

      <div className="toolbar">
        {resource.search ? (
          <label className="search">
            <Icon name="search" />
            <input type="search" placeholder="Szukaj…" aria-label={`Szukaj: ${resource.label.many}`} value={q} onChange={(e) => setQ(e.target.value)} />
          </label>
        ) : null}
        {resource.filters.length ? (
          <Button variant={activeFilters ? 'primary' : 'secondary'} onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}>
            <Icon name="filter" /> Filtry{activeFilters ? ` (${activeFilters})` : ''}
          </Button>
        ) : null}
        {resource.trash ? (
          <div className="segmented" role="tablist" aria-label="Widok">
            <button type="button" role="tab" aria-selected={!trash} onClick={() => navigate(base + withParams(params, { view: null, page: null }))}>
              Aktywne
            </button>
            <button type="button" role="tab" aria-selected={trash} onClick={() => navigate(base + withParams(params, { view: 'trash', page: null }))}>
              <Icon name="trash" /> Kosz
            </button>
          </div>
        ) : null}
      </div>

      {showFilters && resource.filters.length ? (
        <div className="filters" key={search}>
          {resource.filters.map((filter) => (
            <FilterControl key={filter.name} filter={filter} params={params} apply={apply} />
          ))}
          {activeFilters ? (
            <button type="button" className="link-button" onClick={clearFilters}>
              Wyczyść filtry
            </button>
          ) : null}
        </div>
      ) : null}

      {selected.size && bulkActions.length ? (
        <div className="bulk-bar" role="region" aria-label="Zaznaczone">
          <span>
            Zaznaczono {selected.size} {plural(selected.size, 'rekord', 'rekordy', 'rekordów')}
          </span>
          {bulkActions.map((action) => (
            <Button key={action.name} variant={action.danger ? 'danger' : 'secondary'} onClick={() => setRunning({ action, target: { kind: 'bulk', ids: [...selected] } })}>
              {action.label}
            </Button>
          ))}
          <button type="button" className="link-button" onClick={() => setSelected(new Set())}>
            Odznacz
          </button>
        </div>
      ) : null}

      {state.error ? <ErrorBox error={state.error} onRetry={state.reload} /> : null}
      {state.loading && !data ? <Spinner /> : null}

      {data && !data.items.length ? (
        trash ? (
          <Empty title="Kosz jest pusty" />
        ) : activeFilters || params.get('q') ? (
          <Empty title="Nic nie pasuje do wyszukiwania">
            <Button onClick={clearFilters}>Wyczyść wyszukiwanie i filtry</Button>
          </Empty>
        ) : (
          <Empty title={`Brak rekordów: ${resource.label.many.toLowerCase()}`}>
            {resource.can.create ? (
              <Button variant="primary" onClick={() => navigate(`${base}/new`)}>
                <Icon name="plus" /> Dodaj pierwszy
              </Button>
            ) : null}
          </Empty>
        )
      ) : null}

      {data?.items.length ? (
        <div className={`table-wrap${state.loading ? ' is-loading' : ''}`}>
          <table className="table">
            <thead>
              <tr>
                {bulkActions.length ? (
                  <th className="check">
                    <input
                      type="checkbox"
                      aria-label="Zaznacz wszystkie na stronie"
                      checked={allSelected}
                      onChange={(e) => setSelected(e.target.checked ? new Set(data.items.map((i) => i.id)) : new Set())}
                    />
                  </th>
                ) : null}
                {columns.map((field) => (
                  <th scope="col" key={field.key} aria-sort={sortKey === field.key ? (sortDesc ? 'descending' : 'ascending') : undefined}>
                    <SortHeader
                      label={field.label}
                      active={sortKey === field.key}
                      desc={sortDesc}
                      onClick={() => apply({ sort: sortKey === field.key && !sortDesc ? `-${field.key}` : field.key })}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id} className={selected.has(item.id) ? 'selected' : ''} onClick={() => navigate(`${base}/${encodeURIComponent(item.id)}`)}>
                  {bulkActions.length ? (
                    <td className="check" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Zaznacz: ${item.title}`}
                        checked={selected.has(item.id)}
                        onChange={(e) =>
                          setSelected((current) => {
                            const next = new Set(current);
                            if (e.target.checked) next.add(item.id);
                            else next.delete(item.id);
                            return next;
                          })
                        }
                      />
                    </td>
                  ) : null}
                  {columns.map((field, index) =>
                    index === 0 ? (
                      <td key={field.key} className="title-cell">
                        <Link to={`${base}/${encodeURIComponent(item.id)}`} onClick={(e) => e.stopPropagation()}>
                          {displayText(field, item.values[field.key], data.refs) || item.title}
                        </Link>
                        {item.deleted ? <Badge tone="danger">w koszu</Badge> : null}
                      </td>
                    ) : (
                      <td key={field.key} className={`cell-${field.type}`}>
                        <FieldValue field={field} value={item.values[field.key]} refs={data.refs} compact />
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {data && data.total > 0 ? (
        <nav className="pagination" aria-label="Strony">
          <span className="muted">
            {(data.page - 1) * data.pageSize + 1}–{Math.min(data.total, data.page * data.pageSize)} z {data.total}
          </span>
          <Button disabled={data.page <= 1} onClick={() => navigate(base + withParams(params, { page: String(data.page - 1) }))} aria-label="Poprzednia strona">
            <Icon name="chevron-left" />
          </Button>
          <span>
            {data.page} / {pages}
          </span>
          <Button disabled={data.page >= pages} onClick={() => navigate(base + withParams(params, { page: String(data.page + 1) }))} aria-label="Następna strona">
            <Icon name="chevron-right" />
          </Button>
        </nav>
      ) : null}

      {running ? (
        <ActionDialog
          resource={resource}
          action={running.action}
          target={running.target}
          onClose={() => {
            if (running.action.background) setJobsVersion((v) => v + 1);
            setRunning(null);
          }}
          onDone={(output) => {
            setSelected(new Set());
            if (!output.job) state.reload();
          }}
        />
      ) : null}
    </div>
  );
}

function SortHeader({ label, active, desc, onClick }: { label: string; active: boolean; desc?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`sort${active ? ' sort-active' : ''}`} onClick={onClick}>
      {label}
      {active ? <Icon name={desc ? 'arrow-down' : 'arrow-up'} /> : null}
    </button>
  );
}
