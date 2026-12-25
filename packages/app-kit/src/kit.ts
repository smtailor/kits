import type { Request, Router } from 'express';
import type { Connection, Mongoose } from 'mongoose';
import { AuditLog } from './audit';
import { LocalAuth, adminsResource, minimalCtx } from './auth';
import { checkResources } from './check';
import { ResourceService } from './data';
import { DefinitionError, userError, type UserErrorOptions } from './errors';
import { publicField } from './fields';
import { internalModels, type InternalModels } from './internal-models';
import { JobRunner, type PublicJob } from './jobs';
import { Metrics, type MetricDef } from './metrics';
import { DEFAULT_LEVELS, normalizeResource, type NormalizedResource, type ResourceDef } from './resource';
import { buildRouter } from './router';
import { SettingsStore, type SettingsChangeHandler, type SettingsDef } from './settings';
import { allowed, type Actor, type Ctx, type JobHandle, type Level, type Logger } from './types';
import { describeEnv, platformEnv, type EnvSpecMap, type EnvValues } from './env';
import { SmtailorPasses, safeSmtailorUrl, type SmtailorOptions } from './smtailor';
import { SITE_CONTRACT, SiteStore, type SiteOptions } from './site';
import { KitForms, type KitFormsOptions } from './forms';
import { KitShop, type KitShopOptions } from './shop-kit';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const KIT_VERSION: string = require('../package.json').version;

export const CONTRACT = 'smtailor.admin/1';
export const ACCOUNTS_RESOURCE = 'smtailor-accounts';

export interface KitOptions {
  /** Nazwa aplikacji w panelu. */
  name?: string;
  /** Identyfikator projektu w SMTailor (SMTAILOR_PROJECT_ID). Bez niego aplikacja działa samodzielnie. */
  project?: string;
  /** Instancja Mongoose projektu; domyślnie `require('mongoose')`. */
  mongoose?: Mongoose;
  /** Połączenie z bazą; domyślnie `mongoose.connection`. */
  connection?: Connection;
  /** Instancja Express projektu; domyślnie `require('express')`. */
  express?: any;
  /** Konta panelu w aplikacji (logowanie e-mailem i hasłem). Domyślnie włączone. */
  accounts?: boolean;
  /**
   * Wejście z SMTailor (przepustki podpisane przez platformę). Domyślnie włączone, gdy są
   * ustawione SMTAILOR_API_URL i SMTAILOR_PROJECT_ID. `false` wyłącza.
   */
  smtailor?: false | SmtailorOptions;
  /** Opis zmiennych projektu (wynik `defineEnv`) do formularza „Zmienne i klucze” w SMTailor. Bez wartości. */
  env?: EnvSpecMap | EnvValues<any>;
  /** Własne logowanie (np. testy). Zwraca osobę albo `null`. */
  authenticate?: (req: Request) => Actor | null | Promise<Actor | null>;
  /** Ile godzin trwa sesja panelu. Domyślnie 12. */
  sessionHours?: number;
  /**
   * Treść strony z site-kit: szkic edytowany w SMTailor, publikacja i `GET /site` dla frontu.
   * `true` albo opcje (np. `{ publish: 'owner' }`). Domyślnie wyłączone.
   */
  site?: boolean | SiteOptions;
  /** Po ilu dniach usuwać wpisy dziennika zmian. Domyślnie nigdy. */
  auditRetentionDays?: number;
  /**
   * Sklep SMTailor (`kit.shop`): domyślnie z SMTAILOR_API_URL i SMTAILOR_SHOP_KEY. `false` wyłącza
   * także odbiór powiadomień o zamówieniach (POST /smtailor/shop/events).
   */
  shop?: false | KitShopOptions;
  /** Formularze SMTailor na stronie (`kit.forms`): domyślnie z SMTAILOR_API_URL i SMTAILOR_PROJECT_ID. */
  forms?: KitFormsOptions;
  logger?: Logger;
}

export interface KitInternals {
  options: KitOptions;
  models: InternalModels;
  audit: AuditLog;
  settings: SettingsStore;
  metrics: Metrics;
  auth: LocalAuth | null;
  passes: SmtailorPasses | null;
  service: ResourceService;
  resources: Map<string, NormalizedResource>;
  site: SiteStore | null;
  shop: KitShop | null;
}

/**
 * Punkt wejścia app-kit.
 *
 * ```js
 * const { smtailor } = require('@smtailor/app-kit');
 * const kit = smtailor({ name: 'Ekomis' });
 * kit.defineResource('vehicles', { model: Vehicle, fields: { … } });
 * app.use('/smtailor', kit.router());
 * ```
 */
export function smtailor(options: KitOptions = {}): Kit {
  return new Kit(options);
}

/** Wartości startowe nowego rekordu (`defaults` zasobu) — panel pokazuje je w formularzu „Dodaj”. */
function startValues(resource: NormalizedResource, ctx: Ctx): Record<string, unknown> {
  const { defaults } = resource.def;
  if (typeof defaults !== 'function') return defaults || {};
  try {
    return defaults(ctx) || {};
  } catch {
    return {};
  }
}

/** Opis pola z wartością startową; własne `default` pola ma pierwszeństwo, pola tylko do odczytu jej nie mają. */
function withStartValue(field: Record<string, unknown>, def: { key: string; readOnly?: boolean }, values: Record<string, unknown>) {
  const value = values[def.key];
  if (field.default !== undefined || def.readOnly || value === undefined || value === null) return field;
  return { ...field, default: value };
}

export class Kit {
  readonly express: any;
  readonly mongoose: Mongoose;
  private readonly options: KitOptions;
  private readonly connection: Connection;
  private readonly models: InternalModels;
  private readonly audit: AuditLog;
  private readonly settingsStore: SettingsStore;
  private readonly metrics: Metrics;
  private readonly auth: LocalAuth | null;
  private readonly passes: SmtailorPasses | null;
  private readonly site: SiteStore | null;
  /** Sklep SMTailor: klient API, pośrednik sprzedaży, powiadomienia o zamówieniach i ceny z kosztów. */
  readonly shop: KitShop;
  /** Formularze SMTailor na stronie aplikacji: pośrednik definicji, tokenu i zgłoszeń. */
  readonly forms: KitForms;
  private readonly resourceDefs = new Map<string, ResourceDef>();
  private readonly resources = new Map<string, NormalizedResource>();
  private readonly problems: string[] = [];
  private readonly pendingMetrics: [string, MetricDef][] = [];
  private service: ResourceService | null = null;
  private jobs: JobRunner | null = null;
  private builtRouter: Router | null = null;
  private readonly logger: Logger;

  constructor(options: KitOptions = {}) {
    this.options = { accounts: true, sessionHours: 12, ...options, project: options.project ?? platformEnv().projectId };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    this.mongoose = options.mongoose ?? require('mongoose');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    this.express = options.express ?? require('express');
    this.connection = options.connection ?? this.mongoose.connection;
    this.logger = options.logger ?? console;
    this.metrics = new Metrics(this.logger);
    this.models = internalModels(this.mongoose, this.connection, { auditRetentionDays: options.auditRetentionDays });
    this.audit = new AuditLog(this.models);
    this.settingsStore = new SettingsStore(() => this.models, () => this.audit);
    this.auth = this.options.accounts ? new LocalAuth(() => this.models, () => this.audit, this.options.sessionHours!) : null;
    this.passes = this.createPasses();
    this.site = options.site ? new SiteStore(() => this.models, () => this.audit, options.site === true ? {} : options.site, this.logger) : null;
    this.shop = new KitShop(options.shop ?? {}, platformEnv(), () => this.models, this.settingsStore, () => this.passes, () => this.express, this.logger);
    // Adres SMTailor i identyfikator aplikacji: z `forms`, z `smtailor` albo ze zmiennych platformy.
    const linked = options.smtailor && typeof options.smtailor === 'object' ? options.smtailor : {};
    this.forms = new KitForms({ ...linked, ...(options.forms ?? {}) }, platformEnv(), () => this.express, this.logger);
  }

  private createPasses(): SmtailorPasses | null {
    if (this.options.smtailor === false) return null;
    const platform = platformEnv();
    const config = this.options.smtailor ?? (platform.apiUrl && platform.projectId ? { apiUrl: platform.apiUrl, projectId: platform.projectId } : null);
    if (!config) return null;
    if (!config.projectId || !safeSmtailorUrl(config.apiUrl)) {
      this.logger.warn('[smtailor] ⚠ wejście z SMTailor wyłączone: adres SMTailor musi być https (albo http na localhost) i potrzebny jest identyfikator projektu.');
      return null;
    }
    if (!this.options.project) this.options.project = config.projectId;
    return new SmtailorPasses(config, this.logger);
  }

  private assertOpen(what: string) {
    if (this.builtRouter) throw new Error(`${what}: definicje dodaje się przed wywołaniem kit.router().`);
  }

  /** Zasób w panelu: lista, szczegóły, edycja, kosz i akcje na modelu Mongoose. */
  defineResource<R = any>(name: string, def: ResourceDef<R>): this {
    this.assertOpen(`defineResource('${name}')`);
    if (this.resourceDefs.has(name)) this.problems.push(`${name}: zasób jest zdefiniowany dwa razy`);
    if (name.startsWith('smtailor-')) this.problems.push(`${name}: przedrostek smtailor- jest zarezerwowany`);
    this.resourceDefs.set(name, def as ResourceDef);
    return this;
  }

  /** Grupa ustawień edytowanych w panelu. */
  defineSettings(group: string, def: SettingsDef): this {
    this.assertOpen(`defineSettings('${group}')`);
    this.settingsStore.define(group, def, this.problems);
    return this;
  }

  /** Kafelek z liczbą na stronie startowej panelu. */
  defineMetric(id: string, def: MetricDef): this {
    this.assertOpen(`defineMetric('${id}')`);
    this.pendingMetrics.push([id, def]);
    return this;
  }

  /** Wartości grupy ustawień (z domyślnymi). */
  settings<T = Record<string, unknown>>(group: string): Promise<T> {
    return this.settingsStore.values(group) as Promise<T>;
  }

  /**
   * Reakcja na zapis ustawień grupy (np. przeliczenie cen). Zwrócony tekst trafia do odpowiedzi
   * panelu i do dziennika; błąd nie cofa zapisu — panel pokaże „Ustawienia zapisane, ale …”.
   */
  onSettingsChange(group: string, handler: SettingsChangeHandler): this {
    this.settingsStore.onChange(group, handler);
    return this;
  }

  /**
   * Błąd dla panelu, do rzucenia z hooków i akcji. Drugi argument: komunikaty przy polach albo
   * `{ fields, fix }` — `fix` to przycisk „gdzie to naprawić” przy komunikacie w SMTailor.
   */
  userError(message: string, extra?: Record<string, string> | UserErrorOptions) {
    return userError(message, extra);
  }

  private prepare() {
    if (this.service) return;
    const problems = [...this.problems];
    for (const [name, def] of this.resourceDefs) this.resources.set(name, normalizeResource(name, def, problems));
    if (this.auth) {
      this.resources.set(ACCOUNTS_RESOURCE, normalizeResource(ACCOUNTS_RESOURCE, adminsResource(() => this.models, () => this.auth!), problems));
    }
    for (const [id, def] of this.pendingMetrics) this.metrics.define(id, def, problems, (name) => this.resources.has(name));
    const { errors, warnings } = checkResources(this.resources);
    problems.push(...errors);
    this.problems.splice(0, this.problems.length, ...problems);
    for (const warning of warnings) this.logger.warn(`[smtailor] ⚠ ${warning}`);
    this.jobs = new JobRunner(() => this.models, () => this.audit, this.logger);
    this.service = new ResourceService(this.mongoose, this.resources, this.audit, this.jobs);
  }

  /**
   * Zadanie w tle uruchomione z kodu aplikacji (np. harmonogram co 6 godzin), nie z przycisku.
   * Panel pokazuje je nad listą zasobu `resource` z paskiem postępu i przyciskiem „Przerwij”,
   * jak akcje z `background: true`. `work` dostaje `job` (progress, cancelled) i kontekst „system”.
   */
  async startJob(
    resource: string,
    options: { label: string; action?: string; actor?: string },
    work: (job: JobHandle, ctx: Ctx) => Promise<string | { message?: string } | void>,
  ): Promise<PublicJob> {
    this.prepare();
    if (!this.resources.has(resource)) throw new Error(`startJob: nie ma zasobu „${resource}”.`);
    const ctx = this.context({ id: 'system', name: options.actor || 'Harmonogram', level: 'owner', via: 'system' });
    return this.jobs!.start({ resource, action: options.action || 'system', label: options.label, ctx }, async (job, jobCtx) => {
      const result = await work(job, jobCtx);
      return typeof result === 'string' ? { message: result } : result || {};
    });
  }

  /** Trwające zadania zasobu (np. żeby harmonogram nie startował drugi raz). */
  async runningJobs(resource: string): Promise<PublicJob[]> {
    this.prepare();
    return this.jobs!.list(resource, { active: true });
  }

  /** Sprawdza opis panelu bez uruchamiania serwera (np. w CI). */
  check(): { errors: string[] } {
    this.prepare();
    return { errors: [...this.problems] };
  }

  /** Router Express z API panelu. Zamontuj pod `/smtailor`, przed własnym CORS aplikacji. */
  router(): Router {
    if (this.builtRouter) return this.builtRouter;
    this.prepare();
    if (this.problems.length) throw new DefinitionError(this.problems);
    this.builtRouter = buildRouter(this);
    return this.builtRouter;
  }

  /** Kontekst operacji dla danej osoby. */
  context(actor: Actor, req?: Request): Ctx {
    const logs: string[] = [];
    const ctx: Ctx & { _logs: string[] } = {
      actor,
      level: actor.level,
      ...(req ? { req } : {}),
      _logs: logs,
      log: (message: string) => {
        logs.push(String(message));
      },
      settings: <T>(group: string) => this.settingsStore.values(group) as Promise<T>,
    };
    return ctx;
  }

  internals(): KitInternals {
    this.prepare();
    return {
      options: this.options,
      models: this.models,
      audit: this.audit,
      settings: this.settingsStore,
      metrics: this.metrics,
      auth: this.auth,
      passes: this.passes,
      service: this.service!,
      resources: this.resources,
      site: this.site,
      shop: this.options.shop === false ? null : this.shop,
    };
  }

  capabilities() {
    return {
      contract: CONTRACT,
      kit: { name: '@smtailor/app-kit', version: KIT_VERSION },
      app: { name: this.options.name ?? 'Aplikacja' },
      project: this.options.project ?? null,
      auth: { accounts: Boolean(this.auth), smtailor: Boolean(this.passes) },
      ...(this.site ? { site: { contract: SITE_CONTRACT } } : {}),
      // Sklep SMTailor: czy aplikacja ma klucz i czy odbiera powiadomienia o zamówieniach.
      shop: { connected: this.options.shop !== false && this.shop.configured, events: this.options.shop !== false && Boolean(this.passes) },
      // Formularze SMTailor: czy aplikacja umie przekazać zgłoszenia ze strony.
      forms: { connected: this.forms.configured },
    };
  }

  /** Opis zmiennych projektu (nazwy, opisy, kto uzupełnia) bez wartości; `null`, gdy projekt go nie podał. */
  envDescription() {
    return this.options.env ? describeEnv(this.options.env) : null;
  }

  /** Opis panelu dla zalogowanej osoby: zakładki, pola, filtry, akcje, ustawienia, liczby. */
  manifest(ctx: Ctx) {
    this.prepare();
    const service = this.service!;
    const can = (resource: NormalizedResource, op: keyof typeof DEFAULT_LEVELS) => {
      try {
        return allowed(resource.def.access?.[op], DEFAULT_LEVELS[op], ctx);
      } catch {
        return true;
      }
    };
    const resources = [...this.resources.values()]
      .filter((r) => service.can(r, 'read', ctx))
      .sort((a, b) => a.menu.order - b.menu.order)
      .map((r) => ({
        name: r.name,
        label: r.label,
        ...(r.def.description ? { description: r.def.description } : {}),
        fields: [...r.fields.values()].map((field) => withStartValue(publicField(field), field, startValues(r, ctx))),
        columns: r.columns,
        search: r.search.length > 0,
        filters: r.filters.map((f) => ({
          name: f.name,
          label: f.label,
          kind: f.kind,
          ...(f.field ? { type: f.field.type, ...(f.field.options ? { options: f.field.options } : {}), ...(f.field.resource ? { resource: f.field.resource } : {}) } : {}),
        })),
        sort: r.sort,
        pageSize: r.pageSize,
        trash: Boolean(r.softDelete),
        actions: [...r.actions.values()]
          .filter((a) => !a.builtin)
          .filter((a) => !a.global || service.canAction(r, a, ctx))
          .map((a) => ({
            name: a.name,
            label: a.label,
            ...(a.description ? { description: a.description } : {}),
            input: a.input.map(publicField),
            confirm: a.confirm === true ? 'Na pewno?' : a.confirm || null,
            bulk: Boolean(a.bulk),
            global: Boolean(a.global),
            danger: Boolean(a.danger),
            background: Boolean(a.background),
          })),
        views: [...r.views.values()]
          .filter(({ def }) => def.type !== 'related' || (this.resources.has(def.resource) && service.can(this.resources.get(def.resource)!, 'read', ctx)))
          .map(({ name, def }) =>
          def.type === 'related'
            ? {
                name,
                type: def.type,
                label: def.label,
                resource: def.resource,
                field: def.field,
                ...(def.columns ? { columns: def.columns } : {}),
                ...(def.sort ? { sort: def.sort } : {}),
                pageSize: Math.min(100, Math.max(1, def.pageSize ?? 10)),
              }
            : {
                name,
                type: def.type,
                label: def.label,
                ...(def.description ? { description: def.description } : {}),
                ...(def.type === 'chart' ? { format: def.format ?? 'number', ...(def.unit ? { unit: def.unit } : {}) } : {}),
              },
        ),
        // Formularz pyta o podpowiedzi na żywo (POST …/_hints) tylko wtedy, gdy zasób je liczy.
        ...(typeof r.def.hints === 'function' ? { hints: true } : {}),
        can: { create: can(r, 'create'), update: can(r, 'update'), delete: can(r, 'delete') },
        menu: r.menu,
      }));
    return {
      ...this.capabilities(),
      actor: ctx.actor,
      resources,
      settings: this.settingsStore.manifest(ctx),
      metrics: this.metrics.manifest(ctx),
    };
  }

  /** Nowe konto panelu z hasłem tymczasowym (np. pierwsze konto po wdrożeniu). */
  async createAdmin(input: { email: string; name: string; level?: Level }) {
    if (!this.auth) throw new Error('Konta panelu są wyłączone (accounts: false).');
    const result = await this.auth.createAdmin(input);
    await this.audit.write({ ctx: minimalCtx({ id: 'cli', name: 'Konsola', level: 'owner', via: 'system' }), resource: ACCOUNTS_RESOURCE, recordId: result.admin.id, recordTitle: result.admin.name, op: 'create' });
    return result;
  }

  /** Nowe hasło tymczasowe dla konta o podanym e-mailu. */
  async resetAdminPassword(email: string) {
    if (!this.auth) throw new Error('Konta panelu są wyłączone (accounts: false).');
    const admin: any = await this.models.Admin.findOne({ email: String(email).trim().toLowerCase() }).lean();
    if (!admin) throw new Error(`Nie ma konta ${email}.`);
    return this.auth.resetPassword(admin._id);
  }

  async listAdmins() {
    return (await this.models.Admin.find().sort({ createdAt: 1 }).lean()).map((a: any) => ({
      id: String(a._id),
      email: a.email,
      name: a.name,
      level: a.level,
      disabled: Boolean(a.disabled),
      lastLoginAt: a.lastLoginAt ?? null,
    }));
  }
}
