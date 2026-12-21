import { useState } from 'react';
import { ApiError } from '../api';
import { FieldInput, FieldValue, changedValues, initialForm, type FormState } from '../components/fields';
import { Button, Empty, ErrorBox, Spinner } from '../components/ui';
import { useLoad, usePanel } from '../context';
import type { SettingsGroup } from '../types';

function SettingsCard({ group, onSaved }: { group: SettingsGroup; onSaved: (g: SettingsGroup) => void }) {
  const { api, notify } = usePanel();
  const editable = group.fields.filter((f) => !f.readOnly);
  const [form, setForm] = useState<FormState>(() => initialForm(group.fields, group.values));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = Object.keys(changedValues(editable, form, group.values)).length > 0;

  return (
    <form
      className="card settings-card"
      noValidate
      aria-labelledby={`settings-${group.group}`}
      onSubmit={async (e) => {
        e.preventDefault();
        const changes = changedValues(editable, form, group.values);
        if (!Object.keys(changes).length) return;
        setBusy(true);
        setErrors({});
        setMessage(null);
        try {
          const { item } = await api.saveSettings(group.group, changes);
          onSaved(item);
          setForm(initialForm(item.fields, item.values));
          notify(`Zapisano: ${group.label}.`);
        } catch (err) {
          if (err instanceof ApiError) {
            setErrors(err.fields ?? {});
            setMessage(err.message);
          } else setMessage('Nie udało się zapisać.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2 id={`settings-${group.group}`}>{group.label}</h2>
      {group.description ? <p className="muted">{group.description}</p> : null}
      <div className="form-grid">
        {group.fields.map((field) =>
          !group.canEdit || field.readOnly ? (
            <div key={field.key} className="field field-static">
              <span className="field-label">{field.label}</span>
              <div className="static-value">
                <FieldValue field={field} value={group.values[field.key]} />
              </div>
            </div>
          ) : (
            <div key={field.key} className={field.type === 'textarea' ? 'span-2' : ''}>
              <FieldInput field={field} value={form[field.key]} onChange={(value) => setForm((f) => ({ ...f, [field.key]: value }))} error={errors[field.key]} />
            </div>
          ),
        )}
      </div>
      {message ? (
        <p className="form-message" role="alert">
          {message}
        </p>
      ) : null}
      {group.canEdit ? (
        <div className="form-actions">
          <Button type="submit" variant="primary" busy={busy} disabled={!dirty}>
            Zapisz
          </Button>
        </div>
      ) : (
        <p className="muted small">Masz dostęp tylko do podglądu tych ustawień.</p>
      )}
    </form>
  );
}

export function SettingsPage() {
  const { api } = usePanel();
  const state = useLoad(() => api.settings(), []);
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <div>
          <h1>Ustawienia</h1>
          <p className="muted">Wartości, które aplikacja czyta w trakcie działania. Zmiany działają od razu.</p>
        </div>
      </header>
      {state.loading && !state.data ? <Spinner /> : null}
      {state.error ? <ErrorBox error={state.error} onRetry={state.reload} /> : null}
      {state.data && !state.data.items.length ? <Empty title="Brak ustawień" /> : null}
      {state.data?.items.map((group) => (
        <SettingsCard
          key={group.group}
          group={group}
          onSaved={(item) => state.replace({ items: state.data!.items.map((g) => (g.group === item.group ? item : g)) })}
        />
      ))}
    </div>
  );
}
