import { createRoot } from 'react-dom/client';
import { App } from './App';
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

createRoot(document.getElementById('root')!).render(<App config={readConfig()} />);
