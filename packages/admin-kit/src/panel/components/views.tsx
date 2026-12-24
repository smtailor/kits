import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useLoad, usePanel, useResource } from '../context';
import { displayText, formatDate, formatDateTime, formatMeasure, linkPath, plural } from '../format';
import { Link, navigate } from '../router';
import type { ActionMeta, ChartData, Field, ResourceMeta, TableData, ViewMeta } from '../types';
import { ActionDialog, type ActionTarget } from './actions';
import { FieldValue } from './fields';
import { ActiveJobs } from './jobs';
import { Badge, Button, Empty, ErrorBox, Icon, Spinner } from './ui';

/** Zakładka rekordu z manifestu: powiązane rekordy, wykres albo tabela. */
export function RecordView({ resource, id, view, version, onChange }: { resource: ResourceMeta; id: string; view: ViewMeta; version: number; onChange: () => void }) {
  if (view.type === 'related') return <RelatedView parent={resource} parentId={id} view={view} version={version} onChange={onChange} />;
  return <DataView resource={resource} id={id} view={view} version={version} />;
}

function DataView({ resource, id, view, version }: { resource: ResourceMeta; id: string; view: Extract<ViewMeta, { type: 'chart' | 'table' }>; version: number }) {
  const { api } = usePanel();
  const state = useLoad(() => api.view(resource.name, id, view.name), [resource.name, id, view.name, version]);
  if (state.loading && !state.data) return <Spinner />;
  if (state.error && !state.data) return <ErrorBox error={state.error} onRetry={state.reload} />;
  const data = state.data!;
  return (
    <div className="card">
      {view.description ? <p className="muted">{view.description}</p> : null}
      {data.type === 'chart' && view.type === 'chart' ? <LineChart data={data} format={view.format} unit={view.unit} /> : null}
      {data.type === 'table' ? <DataTable data={data} /> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- powiązane */

function RelatedView({
  parent,
  parentId,
  view,
  version,
  onChange,
}: {
  parent: ResourceMeta;
  parentId: string;
  view: Extract<ViewMeta, { type: 'related' }>;
  version: number;
  onChange: () => void;
}) {
  const { api } = usePanel();
  const target = useResource(view.resource);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [running, setRunning] = useState<{ action: ActionMeta; target: ActionTarget } | null>(null);
  const [jobsVersion, setJobsVersion] = useState(0);
  const query = `?parent[${encodeURIComponent(view.field)}]=${encodeURIComponent(parentId)}&page=${page}&pageSize=${view.pageSize}${view.sort ? `&sort=${encodeURIComponent(view.sort)}` : ''}`;
  const state = useLoad(() => (target ? api.list(target.name, query) : Promise.reject(new Error('Brak dostępu do tej zakładki.'))), [target?.name, query, version]);

  useEffect(() => setSelected(new Set()), [query, version]);

  if (!target) return <ErrorBox error={new Error('Nie masz dostępu do tej zakładki.')} />;
  const fields = new Map(target.fields.map((f) => [f.key, f]));
  const columns = (view.columns ?? target.columns)
    .filter((key) => key !== view.field)
    .map((key) => fields.get(key))
    .filter((f): f is Field => Boolean(f));
  const bulkActions = target.actions.filter((a) => a.bulk && !a.global);
  const globalActions = target.actions.filter((a) => a.global);
  // Pole akcji wskazujące na ten rekord wypełnia się samo (np. „Dodaj ofertę ręcznie” do tej części).
  const prefill = (action: ActionMeta) => Object.fromEntries(action.input.filter((f) => f.type === 'ref' && f.resource === parent.name).map((f) => [f.key, parentId]));
  const base = `/r/${target.name}`;
  const data = state.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const allSelected = Boolean(data?.items.length) && data!.items.every((i) => selected.has(i.id));
  const refresh = () => {
    state.reload();
    setJobsVersion((v) => v + 1);
    onChange();
  };

  return (
    <div className="card related">
      <div className="related-head">
        <p className="muted small">{data ? `${data.total} ${plural(data.total, 'rekord', 'rekordy', 'rekordów')}` : ' '}</p>
        <div className="header-actions">
          {selected.size
            ? bulkActions.map((action) => (
                <Button key={action.name} variant={action.danger ? 'danger' : 'secondary'} onClick={() => setRunning({ action, target: { kind: 'bulk', ids: [...selected] } })}>
                  {action.label} ({selected.size})
                </Button>
              ))
            : globalActions.map((action) => (
                <Button key={action.name} variant={action.danger ? 'danger' : 'secondary'} onClick={() => setRunning({ action, target: { kind: 'global' } })}>
                  {action.label}
                </Button>
              ))}
          {target.can.create ? (
            <Button variant="primary" onClick={() => navigate(`${base}/new?${encodeURIComponent(view.field)}=${encodeURIComponent(parentId)}`)}>
              <Icon name="plus" /> Dodaj
            </Button>
          ) : null}
        </div>
      </div>
      <ActiveJobs resource={target.name} version={jobsVersion} onFinish={refresh} />
      {state.error ? <ErrorBox error={state.error} onRetry={state.reload} /> : null}
      {!data && state.loading ? <Spinner /> : null}
      {data && !data.items.length ? <Empty title={`Brak: ${target.label.many.toLowerCase()}`} /> : null}
      {data && data.items.length ? (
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
                  <th scope="col" key={field.key}>
                    {field.label}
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
      {data && pages > 1 ? (
        <nav className="pagination" aria-label="Strony">
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Poprzednia strona">
            <Icon name="chevron-left" />
          </Button>
          <span>
            {page} / {pages}
          </span>
          <Button disabled={page >= pages} onClick={() => setPage(page + 1)} aria-label="Następna strona">
            <Icon name="chevron-right" />
          </Button>
        </nav>
      ) : null}
      {running ? (
        <ActionDialog
          resource={target}
          action={running.action}
          target={running.target}
          initial={prefill(running.action)}
          onClose={() => {
            if (running.action.background) setJobsVersion((v) => v + 1);
            setRunning(null);
          }}
          onDone={(output) => {
            if (!output.job) refresh();
          }}
        />
      ) : null}
    </div>
  );
}

/* ---------------------------------------------------------------- tabela */

function cellText(value: unknown, column: TableData['columns'][number]): string {
  if (value === null || value === undefined || value === '') return '—';
  switch (column.format) {
    case 'number':
    case 'currency':
    case 'percent':
      return typeof value === 'number' ? formatMeasure(value, column.format, column.unit) : String(value);
    case 'date':
      return formatDate(String(value));
    case 'datetime':
      return formatDateTime(String(value));
    default:
      return Array.isArray(value) ? value.join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value);
  }
}

export function DataTable({ data }: { data: TableData }) {
  if (!data.rows.length) return <Empty title="Brak danych" />;
  const numeric = (column: TableData['columns'][number]) => column.format === 'number' || column.format === 'currency' || column.format === 'percent';
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {data.columns.map((column) => (
              <th scope="col" key={column.key} className={numeric(column) ? 'num' : ''}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row, i) => {
            // Wiersz z linkiem prowadzi do listy z filtrami albo do rekordu (np. oferty podwariantu).
            const to = row.$link ? linkPath(row.$link) : null;
            return (
              <tr key={i} className={to ? '' : 'static'} onClick={to ? () => navigate(to) : undefined}>
                {data.columns.map((column, index) => (
                  <td key={column.key} className={numeric(column) ? 'num' : ''}>
                    {to && index === 0 ? <Link to={to} onClick={(event) => event.stopPropagation()}>{cellText(row[column.key], column)}</Link> : cellText(row[column.key], column)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------- wykres */

const SERIES_SLOTS = 8;
const HEIGHT = 260;
const PAD = { top: 12, right: 16, bottom: 30, left: 72 };
const shortDate = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short' });
const shortDateUtc = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const shortTime = new Intl.DateTimeFormat('pl-PL', { hour: '2-digit', minute: '2-digit' });

/** Okrągłe podziałki osi (1, 2, 2,5, 5 × 10ⁿ). */
function niceTicks(min: number, max: number, count = 5): number[] {
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  // Liczone krotnościami kroku (bez sumowania), więc skrajne podziałki zawsze obejmują dane.
  const ticks: number[] = [];
  for (let n = Math.floor(min / step + 1e-9); n <= Math.ceil(max / step - 1e-9); n++) ticks.push(Number((n * step).toFixed(10)));
  return ticks;
}

/** Szerokość elementu (ref jako funkcja: działa też po ponownym pokazaniu wykresu). */
function useWidth<T extends HTMLElement>() {
  const [width, setWidth] = useState(640);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((element: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!element) return;
    const measure = (value: number) => setWidth(Math.max(280, Math.floor(value)));
    measure(element.clientWidth || 640);
    observer.current = new ResizeObserver(([entry]) => measure(entry.contentRect.width));
    observer.current.observe(element);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return { ref, width };
}

/** Wykres liniowy z jedną osią: legenda, linia pionowa z dymkiem po najechaniu (i strzałkami), widok tabeli. */
export function LineChart({ data, format, unit }: { data: ChartData; format?: string; unit?: string }) {
  const { ref, width } = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  // Punkty o północy UTC to dni (np. miesięczne zestawienie): w tabeli bez godziny.
  const daysOnly = data.points.every((p) => /T00:00:00(\.000)?Z$/.test(p.at));
  const [asTable, setAsTable] = useState(false);
  const color = (index: number) => (index < SERIES_SLOTS ? `var(--series-${index + 1})` : 'var(--muted)');

  const model = useMemo(() => {
    const times = data.points.map((p) => new Date(p.at).getTime());
    const values = data.points.flatMap((p) => data.series.map((s) => p.values[s.key])).filter((v): v is number => typeof v === 'number');
    if (!values.length) return null;
    const ticks = niceTicks(Math.min(...values), Math.max(...values));
    const yMin = ticks[0];
    const yMax = ticks[ticks.length - 1];
    const tMin = Math.min(...times);
    const tMax = Math.max(...times);
    const innerW = width - PAD.left - PAD.right;
    const innerH = HEIGHT - PAD.top - PAD.bottom;
    const x = (t: number) => PAD.left + (tMax === tMin ? innerW / 2 : ((t - tMin) / (tMax - tMin)) * innerW);
    const y = (v: number) => PAD.top + innerH - ((v - yMin) / (yMax - yMin || 1)) * innerH;
    const spanDays = (tMax - tMin) / 86400000;
    // Same daty (np. dane miesięczne zapisane o północy UTC): bez godziny i bez przesunięcia strefy.
    const dateOnly = data.points.every((p) => /T00:00:00(\.000)?Z$/.test(p.at));
    const label = (t: number) => (spanDays < 2 && !dateOnly ? shortTime.format(t) : (dateOnly ? shortDateUtc : shortDate).format(t));
    const pointLabel = (at: string) => (dateOnly ? formatDate(at.slice(0, 10)) : formatDateTime(at));
    // Podziałki osi czasu w prawdziwych punktach danych, równo rozłożone.
    const xTickCount = Math.max(2, Math.min(7, Math.floor(innerW / 100)));
    const step = Math.max(1, Math.ceil((times.length - 1) / (xTickCount - 1)));
    const tickIndexes = times.length === 1 ? [0] : [...new Set([...Array.from({ length: Math.floor((times.length - 1) / step) + 1 }, (_, i) => i * step)])];
    if (times.length > 1 && x(times[times.length - 1]) - x(times[tickIndexes[tickIndexes.length - 1]]) > 60) tickIndexes.push(times.length - 1);
    const xTicks = tickIndexes.map((i) => times[i]);
    // Linia przerywa się tam, gdzie brakuje wartości.
    const paths = data.series.map((serie) => {
      let d = '';
      let open = false;
      data.points.forEach((point, i) => {
        const value = point.values[serie.key];
        if (typeof value !== 'number') {
          open = false;
          return;
        }
        d += `${open ? 'L' : 'M'}${x(times[i]).toFixed(1)},${y(value).toFixed(1)}`;
        open = true;
      });
      return d;
    });
    return { times, ticks, x, y, xTicks, label, pointLabel, paths };
  }, [data, width]);

  if (!data.points.length || !model) return <Empty title="Brak danych do wykresu" />;
  const { times, ticks, x, y, xTicks, label, pointLabel, paths } = model;
  const showMarkers = data.points.length <= 40;

  const nearest = (clientX: number, rect: DOMRect) => {
    const px = ((clientX - rect.left) / rect.width) * width;
    let best = 0;
    times.forEach((t, i) => {
      if (Math.abs(x(t) - px) < Math.abs(x(times[best]) - px)) best = i;
    });
    return best;
  };
  const onPointer = (e: PointerEvent<SVGRectElement>) => setActive(nearest(e.clientX, e.currentTarget.ownerSVGElement!.getBoundingClientRect()));
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const delta = e.key === 'ArrowRight' ? 1 : -1;
      setActive((a) => Math.max(0, Math.min(data.points.length - 1, (a ?? (delta > 0 ? -1 : data.points.length)) + delta)));
    } else if (e.key === 'Escape') setActive(null);
  };
  const point = active !== null ? data.points[active] : null;
  const tipLeft = active !== null ? x(times[active]) : 0;

  return (
    <div className="chart">
      <div className="chart-bar">
        {data.series.length > 1 ? (
          <ul className="legend" aria-label="Legenda">
            {data.series.map((serie, i) => (
              <li key={serie.key}>
                <span className="legend-line" style={{ background: color(i) }} aria-hidden />
                {serie.label}
              </li>
            ))}
          </ul>
        ) : (
          <span className="muted small">{data.series[0]?.label}</span>
        )}
        <Button variant="ghost" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? 'Pokaż wykres' : 'Pokaż tabelę'}
        </Button>
      </div>
      {asTable ? (
        <DataTable
          data={{
            type: 'table',
            columns: [{ key: '__at', label: 'Data', format: daysOnly ? 'date' : 'datetime' }, ...data.series.map((s) => ({ key: s.key, label: s.label, format: (format ?? 'number') as 'number', unit }))],
            rows: [...data.points].reverse().map((p) => ({ __at: daysOnly ? p.at.slice(0, 10) : p.at, ...p.values })),
          }}
        />
      ) : (
        <div
          className="chart-plot"
          ref={ref}
          tabIndex={0}
          role="img"
          aria-label={`Wykres: ${data.series.map((s) => s.label).join(', ')}. Strzałki w lewo i w prawo pokazują kolejne punkty.`}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
        >
          <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`}>
            {ticks.map((tick) => (
              <g key={tick}>
                <line className="chart-grid" x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} />
                <text className="chart-axis" x={PAD.left - 8} y={y(tick)} textAnchor="end" dominantBaseline="middle">
                  {formatMeasure(tick, format, unit, { axis: true })}
                </text>
              </g>
            ))}
            {xTicks.map((t, i) => (
              <text key={i} className="chart-axis" x={x(t)} y={HEIGHT - 8} textAnchor={xTicks.length === 1 ? 'middle' : i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}>
                {label(t)}
              </text>
            ))}
            {active !== null ? <line className="chart-cross" x1={tipLeft} x2={tipLeft} y1={PAD.top} y2={HEIGHT - PAD.bottom} /> : null}
            {paths.map((d, i) => (
              <path key={data.series[i].key} d={d} fill="none" stroke={color(i)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {data.series.map((serie, si) =>
              data.points.map((p, pi) => {
                const value = p.values[serie.key];
                if (typeof value !== 'number' || (!showMarkers && pi !== active)) return null;
                // Pojedynczy punkt bez sąsiadów jest widoczny tylko jako znacznik.
                return <circle key={`${serie.key}-${pi}`} cx={x(times[pi])} cy={y(value)} r={pi === active ? 5 : 4} fill={color(si)} className="chart-dot" />;
              }),
            )}
            <rect x={PAD.left} y={PAD.top} width={Math.max(0, width - PAD.left - PAD.right)} height={HEIGHT - PAD.top - PAD.bottom} fill="transparent" onPointerMove={onPointer} onPointerDown={onPointer} onPointerLeave={() => setActive(null)} />
          </svg>
          {point ? (
            <div className={`chart-tip${tipLeft > width * 0.6 ? ' chart-tip-left' : ''}`} style={{ left: tipLeft }} role="status">
              <strong>{pointLabel(point.at)}</strong>
              {data.series.map((serie, i) => (
                <span key={serie.key} className="chart-tip-row">
                  <span className="legend-line" style={{ background: color(i) }} aria-hidden />
                  <span>{serie.label}</span>
                  <b>{formatMeasure(point.values[serie.key], format, unit)}</b>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
