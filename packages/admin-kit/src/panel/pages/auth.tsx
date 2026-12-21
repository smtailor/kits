import { useState } from 'react';
import { ApiError, type Api } from '../api';
import { Button } from '../components/ui';
import type { Actor } from '../types';

export function LoginPage({ api, appName, accounts, onLogin }: { api: Api; appName: string; accounts: boolean; onLogin: (actor: Actor) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!accounts) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <h1>{appName}</h1>
          <p>Do panelu tej aplikacji logujesz się przez SMTailor.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="auth-page">
      <form
        className="auth-card"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const { actor } = await api.login(email, password);
            onLogin(actor);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Nie udało się zalogować.');
            setBusy(false);
          }
        }}
      >
        <p className="auth-eyebrow">Panel administracyjny</p>
        <h1>{appName}</h1>
        <div className="field">
          <label className="field-label" htmlFor="login-email">
            E-mail
          </label>
          <input id="login-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="login-password">
            Hasło
          </label>
          <input id="login-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        {error ? (
          <p className="form-message" role="alert">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" busy={busy} className="btn-block">
          Zaloguj się
        </Button>
        <p className="muted small">Nie pamiętasz hasła? Poproś osobę z uprawnieniami właściciela o nadanie nowego.</p>
      </form>
    </main>
  );
}

export function PasswordForm({ api, forced, onDone, onCancel }: { api: Api; forced?: boolean; onDone: () => void; onCancel?: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  return (
    <form
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        if (next !== repeat) {
          setErrors({ repeat: 'Hasła różnią się.' });
          return;
        }
        setBusy(true);
        setErrors({});
        try {
          await api.changePassword(current, next);
          onDone();
        } catch (err) {
          if (err instanceof ApiError && err.fields) setErrors(err.fields);
          else setErrors({ _: err instanceof Error ? err.message : 'Nie udało się zmienić hasła.' });
          setBusy(false);
        }
      }}
    >
      {forced ? <p>To Twoje pierwsze logowanie albo hasło zostało nadane przez kogoś innego. Ustaw własne hasło, żeby korzystać z panelu.</p> : null}
      <div className={`field${errors.current ? ' field-error' : ''}`}>
        <label className="field-label" htmlFor="pw-current">
          {forced ? 'Hasło tymczasowe' : 'Obecne hasło'}
        </label>
        <input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus />
        {errors.current ? <p className="field-message">{errors.current}</p> : null}
      </div>
      <div className={`field${errors.next ? ' field-error' : ''}`}>
        <label className="field-label" htmlFor="pw-next">
          Nowe hasło
        </label>
        <input id="pw-next" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        <p className="field-help">Co najmniej 10 znaków. Najlepiej kilka słów, które łatwo zapamiętać.</p>
        {errors.next ? <p className="field-message">{errors.next}</p> : null}
      </div>
      <div className={`field${errors.repeat ? ' field-error' : ''}`}>
        <label className="field-label" htmlFor="pw-repeat">
          Powtórz nowe hasło
        </label>
        <input id="pw-repeat" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} />
        {errors.repeat ? <p className="field-message">{errors.repeat}</p> : null}
      </div>
      {errors._ ? (
        <p className="form-message" role="alert">
          {errors._}
        </p>
      ) : null}
      <div className="form-actions">
        {onCancel ? <Button onClick={onCancel}>Anuluj</Button> : null}
        <Button type="submit" variant="primary" busy={busy}>
          Zmień hasło
        </Button>
      </div>
    </form>
  );
}

export function ForcedPasswordPage({ api, appName, onDone, onLogout }: { api: Api; appName: string; onDone: () => void; onLogout: () => void }) {
  return (
    <main className="auth-page">
      <div className="auth-card">
        <p className="auth-eyebrow">{appName}</p>
        <h1>Ustaw własne hasło</h1>
        <PasswordForm api={api} forced onDone={onDone} />
        <button type="button" className="link-button" onClick={onLogout}>
          Wyloguj się
        </button>
      </div>
    </main>
  );
}
