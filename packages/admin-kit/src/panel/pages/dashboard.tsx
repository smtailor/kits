import { useLoad, usePanel } from '../context';
import { formatNumber, levelAtLeast } from '../format';
import { Link } from '../router';
import type { Metric } from '../types';
import { AuditList } from './audit';
import { ErrorBox, Spinner } from '../components/ui';

function metricLink(metric: Metric): string | null {
  if (!metric.link) return null;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(metric.link.filter ?? {})) params.set(`filter[${key}]`, value);
  const query = params.toString();
  return `/r/${metric.link.resource}${query ? `?${query}` : ''}`;
}

function metricValue(metric: Metric): string {
  if (metric.value === null) return '—';
  if (metric.format === 'percent') return `${formatNumber(metric.value)}%`;
  if (metric.format === 'currency') return new Intl.NumberFormat('pl-PL', { style: 'currency', currency: metric.unit || 'PLN' }).format(metric.value);
  return formatNumber(metric.value, metric.unit);
}

function greeting() {
  const hour = new Date().getHours();
  return hour < 5 || hour >= 18 ? 'Dobry wieczór' : 'Dzień dobry';
}

export function DashboardPage() {
  const { api, manifest } = usePanel();
  const metrics = useLoad(() => (manifest.metrics.length ? api.metrics() : Promise.resolve({ items: [] })), [manifest]);
  const resources = manifest.resources.filter((r) => !r.menu.hidden && !r.name.startsWith('smtailor-'));
  const firstName = manifest.actor.name.split(' ')[0];

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>
            {greeting()}, {firstName}
          </h1>
          <p className="muted">{manifest.app.name}: panel administracyjny</p>
        </div>
      </header>

      {manifest.metrics.length ? (
        <section aria-label="Liczby">
          {metrics.loading && !metrics.data ? <Spinner /> : null}
          {metrics.error ? <ErrorBox error={metrics.error} onRetry={metrics.reload} /> : null}
          <div className="metrics">
            {metrics.data?.items.map((metric) => {
              const to = metricLink(metric);
              const attention = metric.attention && (metric.value ?? 0) > 0;
              const body = (
                <>
                  <span className="metric-label">{metric.label}</span>
                  <span className="metric-value">{metricValue(metric)}</span>
                  {metric.error ? <span className="metric-hint error-text">{metric.error}</span> : metric.hint ? <span className="metric-hint">{metric.hint}</span> : null}
                </>
              );
              return to ? (
                <Link key={metric.id} to={to} className={`metric${attention ? ' metric-attention' : ''}`}>
                  {body}
                </Link>
              ) : (
                <div key={metric.id} className={`metric${attention ? ' metric-attention' : ''}`}>
                  {body}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <section aria-labelledby="sections-title">
        <h2 id="sections-title" className="section-title">
          Zakładki
        </h2>
        <div className="cards">
          {resources.map((r) => (
            <Link key={r.name} to={`/r/${r.name}`} className="card card-link">
              <span className="card-title">{r.label.many}</span>
              {r.description ? <span className="muted small">{r.description}</span> : null}
            </Link>
          ))}
        </div>
      </section>

      {levelAtLeast(manifest.actor.level, 'edit') ? (
        <section aria-labelledby="recent-title">
          <div className="section-head">
            <h2 id="recent-title" className="section-title">
              Ostatnie zmiany
            </h2>
            <Link to="/audit">Cały dziennik</Link>
          </div>
          <AuditList query="?pageSize=8" compact />
        </section>
      ) : null}
    </div>
  );
}
