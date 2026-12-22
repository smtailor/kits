import { createRoot } from 'react-dom/client';
import { App } from './App';
import { connectToHost } from './embedded';
import { navigate, setBase } from './router';
import type { PanelConfig } from './types';
import './styles.css';

function readConfig(): PanelConfig {
  const meta = document.querySelector('meta[name="smtailor-admin"]');
  const fallback: PanelConfig = { api: '/smtailor', base: '', title: 'Panel' };
  if (!meta) return fallback; // `npm run dev` bez serveAdmin()
  try {
    return { ...fallback, ...JSON.parse(meta.getAttribute('content') || '{}') };
  } catch {
    return fallback;
  }
}

const config = readConfig();
const root = createRoot(document.getElementById('root')!);

if (config.embedded) {
  // Panel w ramce: adres API i token przychodzą od strony nadrzędnej.
  root.render(
    <div className="center-screen" role="status">
      <p className="muted">Łączenie…</p>
    </div>,
  );
  void connectToHost(config.parentOrigin).then(({ init, bridge }) => {
    setBase(config.base);
    if (init.start) navigate(init.start, { replace: true });
    const base = config.base.replace(/\/$/, '');
    const report = () => {
      const path = window.location.pathname;
      bridge.navigated(path.startsWith(base) ? path.slice(base.length) || '/' : '/');
    };
    window.addEventListener('smtailor:navigate', report);
    window.addEventListener('popstate', report);
    root.render(<App config={{ ...config, api: init.api }} host={bridge} />);
  });
} else {
  root.render(<App config={config} />);
}
