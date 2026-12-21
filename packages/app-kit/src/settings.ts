import type { InternalModels } from './internal-models';
import type { AuditLog } from './audit';
import { KitError, forbidden, notFound, userError, validationError } from './errors';
import { FieldProblem, coerceValue, normalizeField, publicField, sameValue, serializeValue, type FieldDef, type NormalizedField } from './fields';
import { allowed, type AccessRule, type Ctx } from './types';
import { isPlainObject } from './util';

export interface SettingsDef {
  label: string;
  description?: string;
  fields: Record<string, FieldDef>;
  defaults?: Record<string, unknown>;
  access?: { read?: AccessRule; update?: AccessRule };
  /** Pola dostępne bez logowania pod `/public/settings` (np. dla frontendu). */
  public?: string[];
}

interface NormalizedSettings {
  group: string;
  def: SettingsDef;
  fields: NormalizedField[];
}

const GROUP_NAME = /^[a-zA-Z][a-zA-Z0-9-]*$/;
const CACHE_MS = 5000;

/** Ustawienia aplikacji edytowane w panelu, zapisane w kolekcji `smtailor_settings`. */
export class SettingsStore {
  private readonly groups = new Map<string, NormalizedSettings>();
  private readonly cache = new Map<string, { at: number; values: Record<string, unknown> }>();

  constructor(
    private readonly models: () => InternalModels,
    private readonly audit: () => AuditLog,
  ) {}

  define(group: string, def: SettingsDef, problems: string[]) {
    if (!GROUP_NAME.test(group)) problems.push(`settings.${group}: nazwa grupy ma składać się z liter, cyfr i myślników`);
    if (this.groups.has(group)) problems.push(`settings.${group}: grupa jest zdefiniowana dwa razy`);
    const fields: NormalizedField[] = [];
    for (const [key, fieldDef] of Object.entries(def.fields || {})) {
      if (fieldDef.type === 'ref' || fieldDef.type === 'json') {
        problems.push(`settings.${group}.${key}: w ustawieniach nie ma pól typu ${fieldDef.type}`);
        continue;
      }
      fields.push(normalizeField(key, fieldDef));
    }
    for (const key of def.public || []) {
      if (!fields.some((f) => f.key === key)) problems.push(`settings.${group}.public: nie ma pola „${key}”`);
    }
    for (const [key, value] of Object.entries(def.defaults || {})) {
      const field = fields.find((f) => f.key === key);
      if (!field) {
        problems.push(`settings.${group}.defaults: nie ma pola „${key}”`);
        continue;
      }
      try {
        coerceValue(field, value);
      } catch (error) {
        if (error instanceof FieldProblem) problems.push(`settings.${group}.defaults.${key}: ${error.message}`);
      }
    }
    this.groups.set(group, { group, def, fields });
  }

  has(group: string) {
    return this.groups.has(group);
  }

  /** Wartości z bazy połączone z domyślnymi. */
  async values(group: string): Promise<Record<string, unknown>> {
    const settings = this.groups.get(group);
    if (!settings) throw new Error(`Nie ma ustawień „${group}” (zdefiniuj je przez defineSettings).`);
    const cached = this.cache.get(group);
    if (cached && Date.now() - cached.at < CACHE_MS) return { ...cached.values };
    const stored = (await this.models().Setting.findById(group).lean()) as { values?: Record<string, unknown> } | null;
    const values: Record<string, unknown> = {};
    for (const field of settings.fields) {
      const value = stored?.values?.[field.key];
      values[field.key] = value !== undefined ? (field.type === 'date' || field.type === 'datetime' ? (value ? new Date(value as string) : null) : value) : settings.def.defaults?.[field.key] ?? (field.type === 'toggle' ? false : null);
    }
    this.cache.set(group, { at: Date.now(), values });
    return { ...values };
  }

  async list(ctx: Ctx) {
    const out = [];
    for (const settings of this.groups.values()) {
      if (!allowed(settings.def.access?.read, 'view', ctx)) continue;
      const values = await this.values(settings.group);
      out.push({
        group: settings.group,
        label: settings.def.label,
        ...(settings.def.description ? { description: settings.def.description } : {}),
        fields: settings.fields.map(publicField),
        values: Object.fromEntries(settings.fields.map((f) => [f.key, serializeValue(f, values[f.key])])),
        canEdit: allowed(settings.def.access?.update, 'edit', ctx),
      });
    }
    return out;
  }

  async update(group: string, body: unknown, ctx: Ctx) {
    const settings = this.groups.get(group);
    if (!settings || !allowed(settings.def.access?.read, 'view', ctx)) throw notFound('Nie ma takich ustawień.');
    if (!allowed(settings.def.access?.update, 'edit', ctx)) throw forbidden('Nie możesz zmieniać tych ustawień.');
    if (!isPlainObject(body)) throw userError('Niepoprawne dane formularza.');

    const problems: Record<string, string> = {};
    const changes: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(body)) {
      const field = settings.fields.find((f) => f.key === key);
      if (!field) {
        problems[key] = 'Nie ma takiego ustawienia.';
        continue;
      }
      if (field.readOnly) {
        problems[key] = 'To ustawienie jest tylko do odczytu.';
        continue;
      }
      try {
        changes[key] = coerceValue(field, raw);
      } catch (error) {
        if (error instanceof FieldProblem) problems[key] = error.message;
        else throw error;
      }
    }
    if (Object.keys(problems).length) throw validationError(problems);

    const before = await this.values(group);
    const stored = ((await this.models().Setting.findById(group).lean()) as { values?: Record<string, unknown> } | null)?.values || {};
    const next = { ...stored, ...changes };
    await this.models().Setting.updateOne(
      { _id: group },
      { $set: { values: next, updatedAt: new Date(), updatedBy: { id: ctx.actor.id, name: ctx.actor.name } } },
      { upsert: true },
    );
    this.cache.delete(group);

    const diff = [];
    for (const [key, value] of Object.entries(changes)) {
      const field = settings.fields.find((f) => f.key === key)!;
      const a = serializeValue(field, before[key]);
      const b = serializeValue(field, value);
      if (!sameValue(a, b)) diff.push({ field: key, label: field.label, before: field.sensitive ? '••••' : a, after: field.sensitive ? '••••' : b });
    }
    if (diff.length) await this.audit().write({ ctx, resource: '_settings', recordId: group, recordTitle: settings.def.label, op: 'settings', changes: diff });
    return (await this.list(ctx)).find((s) => s.group === group);
  }

  /** Publiczne pola ustawień (bez logowania). */
  async publicValues() {
    const out: Record<string, Record<string, unknown>> = {};
    for (const settings of this.groups.values()) {
      if (!settings.def.public?.length) continue;
      const values = await this.values(settings.group);
      out[settings.group] = Object.fromEntries(
        settings.def.public.map((key) => [key, serializeValue(settings.fields.find((f) => f.key === key), values[key])]),
      );
    }
    return out;
  }

  manifest(ctx: Ctx) {
    return [...this.groups.values()]
      .filter((s) => allowed(s.def.access?.read, 'view', ctx))
      .map((s) => ({ group: s.group, label: s.def.label, canEdit: allowed(s.def.access?.update, 'edit', ctx) }));
  }
}

export { KitError };
