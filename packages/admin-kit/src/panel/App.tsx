import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError, createApi } from './api';
import { Button, Empty, Icon, Spinner, Toasts } from './components/ui';
import { PanelProvider, usePanel, useToasts } from './context';
import { LEVEL_LABELS, levelAtLeast } from './format';
import { AuditPage } from './pages/audit';
import { ForcedPasswordPage, LoginPage, PasswordForm } from './pages/auth';
import { DashboardPage } from './pages/dashboard';
import { ListPage } from './pages/list';
import { CreatePage, RecordPage } from './pages/record';
import { SettingsPage } from './pages/settings';
import { Link, navigate, setBase, useLocation } from './router';
import type { HostBridge } from './embedded';
import type { Capabilities, Manifest, PanelConfig } from './types';

type Phase =
  | { name: 'loading' }
  | { name: 'error'; message: string }
  | { name: 'login'; capabilities: Capabilities }
  | { name: 'password'; capabilities: Capabilities }
  | { name: 'ready'; capabilities: Capabilities; manifest: Manifest };

const SUPPORTED_CONTRACT = 'smtailor.admin/1';

const NO_ACCESS = 'Brak dostępu do tej aplikacji. Odśwież stronę albo poproś właściciela firmy o dostęp.';

export function App({ config, host }: { config: PanelConfig; host?: HostBridge }) {
  const api = useMemo(() => createApi(config.api, host ? { token: host.token } : {}), [config.api, host]);
  useMemo(() => setBase(config.base), [config.base]);
  const [phase, setPhase] = useState<Phase>({ name: 'loading' });
  const { toasts, notify, dismiss } = useToasts();

  const boot = useCallback(async () => {
    let capabilities: Capabilities;
    try {
      capabilities = await api.capabilities();
    } catch (error) {
      if (host && error instanceof ApiError && error.status === 401) host.unauthorized();
      setPhase({ name: 'error', message: error instanceof Error ? error.message : 'Nie udało się połączyć z aplikacją.' });
      return;
    }
    if (capabilities.contract !== SUPPORTED_CONTRACT) {
      setPhase({ name: 'error', message: `Ta wersja panelu obsługuje ${SUPPORTED_CONTRACT}, a aplikacja udostępnia ${capabilities.contract}. Zaktualizuj @smtailor/admin-kit.` });
      return;
    }
    try {
      const { actor } = await api.me();
      if (actor.mustChangePassword) {
        setPhase({ name: 'password', capabilities });
        return;
      }
      const manifest = await api.manifest();
      setPhase({ name: 'ready', capabilities, manifest });
    } catch (error) {
      if (host && error instanceof ApiError && (error.status === 401 || error.status === 403)) {
        if (error.status === 401) host.unauthorized();
        setPhase({ name: 'error', message: error.message || NO_ACCESS });
      } else if (error instanceof ApiError && error.status === 401) setPhase({ name: 'login', capabilities });
      else if (error instanceof ApiError && error.code === 'PASSWORD_CHANGE_REQUIRED') setPhase({ name: 'password', capabilities });
      else setPhase({ name: 'error', message: error instanceof Error ? error.message : 'Nie udało się wczytać panelu.' });
    }
  }, [api, host]);

  useEffect(() => {
    void boot();
  }, [boot]);

  useEffect(
    () =>
      api.onError((error) => {
        setPhase((current) => {
          if (current.name !== 'ready') return current;
          if (error.status === 401 && host) {
            host.unauthorized();
            return { name: 'error', message: error.message || NO_ACCESS };
          }
          if (error.status === 401) {
            notify('Sesja wygasła. Zaloguj się ponownie.', 'info');
            return { name: 'login', capabilities: current.capabilities };
          }
          if (error.code === 'PASSWORD_CHANGE_REQUIRED') return { name: 'password', capabilities: current.capabilities };
          return current;
        });
      }),
    [api, notify, host],
  );

  const appName = phase.name === 'ready' ? phase.manifest.app.name : 'capabilities' in phase ? phase.capabilities.app.name : config.title;
  useEffect(() => {
    document.title = phase.name === 'ready' ? `${appName} · Panel` : appName;
  }, [appName, phase.name]);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      navigate('/', { replace: true });
      setPhase({ name: 'loading' });
      void boot();
    }
  }, [api, boot]);

  const reloadManifest = useCallback(async () => {
    const manifest = await api.manifest();
    setPhase((current) => (current.name === 'ready' ? { ...current, manifest } : current));
  }, [api]);

  let content;
  if (phase.name === 'loading') {
    content = (
      <div className="center-screen">
        <Spinner label="Wczytywanie panelu…" />
      </div>
    );
  }
  else if (phase.name === 'error') {
    content = (
      <main className="auth-page">
        <div className="auth-card" role="alert">
          <h1>Panel jest niedostępny</h1>
          <p>{phase.message}</p>
          <Button variant="primary" onClick={() => void boot()}>
            Spróbuj ponownie
          </Button>
        </div>
      </main>
    );
  } else if (phase.name === 'login') {
    content = <LoginPage api={api} appName={appName} accounts={phase.capabilities.auth.accounts} onLogin={() => void boot()} />;
  } else if (phase.name === 'password') {
    content = <ForcedPasswordPage api={api} appName={appName} onDone={() => void boot()} onLogout={() => void logout()} />;
  } else {
    content = (
      <PanelProvider value={{ api, manifest: phase.manifest, reloadManifest, notify, logout }}>
        <Shell manifest={phase.manifest} onLogout={host ? undefined : logout} />
      </PanelProvider>
    );
  }

  return (
    <>
      {content}
      <Toasts toasts={toasts} dismiss={dismiss} />
    </>
  );
}

function Shell({ manifest, onLogout }: { manifest: Manifest; onLogout?: () => void }) {
  const { path } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [path]);

  const visible = manifest.resources.filter((r) => !r.menu.hidden);
  const groups = new Map<string, typeof visible>();
  for (const r of visible) {
    const group = r.menu.group ?? '';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(r);
  }
  const system = groups.get('System') ?? [];
  groups.delete('System');
  const canAudit = levelAtLeast(manifest.actor.level, 'edit');
  const active = (to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(`${to}/`));
  const navLink = (to: string, label: string, icon?: Parameters<typeof Icon>[0]['name']) => (
    <Link to={to} className={`nav-link${active(to) ? ' active' : ''}`} aria-current={active(to) ? 'page' : undefined}>
      {icon ? <Icon name={icon} /> : null}
      <span>{label}</span>
    </Link>
  );

  return (
    <div className={`shell${menuOpen ? ' menu-open' : ''}${onLogout ? '' : ' embedded'}`}>
      <header className="mobile-bar">
        <button type="button" className="icon-button" onClick={() => setMenuOpen((o) => !o)} aria-label="Menu" aria-expanded={menuOpen}>
          <Icon name="menu" />
        </button>
        <span className="mobile-title">{manifest.app.name}</span>
      </header>
      <aside className="sidebar" aria-label="Menu panelu">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            {manifest.app.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="brand-name">{manifest.app.name}</span>
        </div>
        <nav className="nav" aria-label="Zakładki">
          {navLink('/', 'Start', 'home')}
          {[...groups].map(([group, resources]) => (
            <div key={group || '_'} className="nav-group">
              {group ? <p className="nav-heading">{group}</p> : null}
              {resources.map((r) => (
                <div key={r.name}>{navLink(`/r/${r.name}`, r.label.many)}</div>
              ))}
            </div>
          ))}
          {manifest.settings.length || canAudit || system.length ? (
            <div className="nav-group">
              <p className="nav-heading">System</p>
              {manifest.settings.length ? navLink('/settings', 'Ustawienia', 'settings') : null}
              {canAudit ? navLink('/audit', 'Dziennik zmian', 'history') : null}
              {system.map((r) => (
                <div key={r.name}>{navLink(`/r/${r.name}`, r.label.many, r.name === 'smtailor-accounts' ? 'user' : undefined)}</div>
              ))}
            </div>
          ) : null}
        </nav>
        <div className="account">
          <div className="account-who">
            <span className="account-name">{manifest.actor.name}</span>
            <span className="account-level">{LEVEL_LABELS[manifest.actor.level]}</span>
          </div>
          <div className="account-actions">
            {manifest.actor.via === 'local' ? (
              <Link to="/account" className="icon-button" aria-label="Moje konto" title="Moje konto">
                <Icon name="user" />
              </Link>
            ) : null}
            {onLogout ? (
              <button type="button" className="icon-button" onClick={onLogout} aria-label="Wyloguj" title="Wyloguj">
                <Icon name="logout" />
              </button>
            ) : null}
          </div>
        </div>
      </aside>
      <div className="scrim" onClick={() => setMenuOpen(false)} aria-hidden />
      <main className="content" id="content">
        <Route manifest={manifest} path={path} />
      </main>
    </div>
  );
}

function Route({ manifest, path }: { manifest: Manifest; path: string }) {
  if (path === '/') return <DashboardPage />;
  if (path === '/settings') return <SettingsPage />;
  if (path === '/audit') return <AuditPage />;
  if (path === '/account') return <AccountPage />;
  const match = /^\/r\/([^/]+)(?:\/([^/]+))?\/?$/.exec(path);
  if (match) {
    const resource = manifest.resources.find((r) => r.name === decodeURIComponent(match[1]));
    if (!resource) return <NotFound text="Nie ma takiej zakładki albo nie masz do niej dostępu." />;
    if (!match[2]) return <ListPage key={resource.name} resource={resource} />;
    if (match[2] === 'new') return <CreatePage key={`${resource.name}-new`} resource={resource} />;
    const id = decodeURIComponent(match[2]);
    return <RecordPage key={`${resource.name}-${id}`} resource={resource} id={id} />;
  }
  return <NotFound text="Nie ma takiej strony." />;
}

function AccountPage() {
  const { manifest, api, notify } = usePanel();
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div>
          <h1>Moje konto</h1>
          <p className="muted">
            {manifest.actor.name}
            {manifest.actor.email ? ` · ${manifest.actor.email}` : ''} · {LEVEL_LABELS[manifest.actor.level]}
          </p>
        </div>
      </header>
      <div className="card">
        <h2>Zmiana hasła</h2>
        <PasswordForm
          api={api}
          onDone={() => {
            notify('Hasło zmienione. Inne urządzenia zostały wylogowane.');
            navigate('/');
          }}
          onCancel={() => navigate('/')}
        />
      </div>
    </div>
  );
}

function NotFound({ text }: { text: string }) {
  return (
    <div className="page">
      <Empty title={text}>
        <Link to="/">Wróć na stronę startową</Link>
      </Empty>
    </div>
  );
}
