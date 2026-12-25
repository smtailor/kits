import type { Mongoose } from 'mongoose';
import { AuditLog, diffRecords } from './audit';
import { idStorage } from './check';
import { KitError, conflict, forbidden, notFound, userError, validationError } from './errors';
import { FieldProblem, coerceValue, fieldFilter, mergeListRows, serializeValue, type NormalizedField, ListProblem } from './fields';
import type { JobRunner } from './jobs';
import { parseListQuery } from './query';
import { DEFAULT_LEVELS, type ActionResult, type NormalizedAction, type NormalizedResource, type Where } from './resource';
import { allowed, type Ctx } from './types';
import { escapeRegex, getPath, idString, isObjectIdLike, isPlainObject } from './util';

export interface SerializedRecord {
  id: string;
  title: string;
  values: Record<string, unknown>;
  deleted: boolean;
}

type Refs = Record<string, Record<string, string>>;

const MAX_BULK = 200;

function evalWhere(where: Where | undefined, ctx: Ctx): Record<string, unknown> | undefined {
  if (!where) return undefined;
  const value = typeof where === 'function' ? where(ctx) : where;
  return value && Object.keys(value).length ? value : undefined;
}

function and(parts: (Record<string, unknown> | undefined)[]): Record<string, unknown> {
  const present = parts.filter((p): p is Record<string, unknown> => Boolean(p && Object.keys(p).length));
  if (!present.length) return {};
  if (present.length === 1) return present[0];
  return { $and: present };
}

function plain(doc: any): any {
  if (!doc) return doc;
  return typeof doc.toObject === 'function' ? doc.toObject({ depopulate: true }) : doc;
}

/** Najdłuższa podpowiedź pod polem formularza. */
const HINT_MAX = 300;

/** Operacje na zasobach: lista, szczegóły, zapis, kosz i akcje. Każda sprawdza uprawnienia i pisze do dziennika. */
export class ResourceService {
  constructor(
    private readonly mongoose: Mongoose,
    private readonly resources: Map<string, NormalizedResource>,
    private readonly audit: AuditLog,
    private readonly jobs?: JobRunner,
  ) {}

  resource(name: string, ctx: Ctx): NormalizedResource {
    const resource = this.resources.get(name);
    if (!resource) throw notFound('Nie ma takiej zakładki.');
    if (!this.can(resource, 'read', ctx)) throw forbidden();
    return resource;
  }

  can(resource: NormalizedResource, op: 'read' | 'create' | 'update' | 'delete', ctx: Ctx, record?: unknown): boolean {
    return allowed(resource.def.access?.[op], DEFAULT_LEVELS[op], ctx, record);
  }

  canAction(resource: NormalizedResource, action: NormalizedAction, ctx: Ctx, record?: unknown): boolean {
    if (!allowed(action.level, 'edit', ctx, record)) return false;
    if (record !== undefined && record !== null) {
      const deleted = this.isDeleted(resource, record);
      if (deleted && !action.inTrash) return false;
      if (!deleted && action.builtin) return false;
      if (action.visible && !action.visible(record, ctx)) return false;
    }
    return true;
  }

  isDeleted(resource: NormalizedResource, record: unknown): boolean {
    return Boolean(resource.softDelete && getPath(record, resource.softDelete));
  }

  castId(resource: NormalizedResource, id: string): unknown {
    const storage = idStorage(resource.model.schema);
    if (storage === 'objectId') {
      if (!isObjectIdLike(id)) throw notFound();
      return new this.mongoose.Types.ObjectId(id);
    }
    if (storage === 'number') {
      const n = Number(id);
      if (!Number.isFinite(n)) throw notFound();
      return n;
    }
    return id;
  }

  private castRef(field: NormalizedField, id: string): unknown {
    if (field.storage === 'objectId') {
      if (!isObjectIdLike(id)) throw new FieldProblem('Niepoprawny identyfikator.');
      return new this.mongoose.Types.ObjectId(id);
    }
    if (field.storage === 'number') return Number(id);
    return id;
  }

  serialize(resource: NormalizedResource, doc: any): SerializedRecord {
    const values: Record<string, unknown> = {};
    for (const field of resource.fields.values()) values[field.key] = serializeValue(field, getPath(doc, field.key));
    let title: string;
    try {
      title = String(resource.title(doc) ?? '') || idString(doc._id);
    } catch {
      title = idString(doc._id);
    }
    return { id: idString(doc._id), title, values, deleted: this.isDeleted(resource, doc) };
  }

  /** Nazwy rekordów, na które wskazują pola `ref` (do pokazania zamiast identyfikatorów). */
  async refs(resource: NormalizedResource, docs: any[], ctx: Ctx, extraFields: NormalizedField[] = []): Promise<Refs> {
    const wanted = new Map<string, Set<string>>();
    const refFields = [...resource.fields.values(), ...extraFields].filter((f) => f.type === 'ref' && f.resource);
    for (const field of refFields) {
      for (const doc of docs) {
        const id = idString(getPath(doc, field.key));
        if (!id) continue;
        if (!wanted.has(field.resource!)) wanted.set(field.resource!, new Set());
        wanted.get(field.resource!)!.add(id);
      }
    }
    const out: Refs = {};
    for (const [targetName, ids] of wanted) {
      const target = this.resources.get(targetName);
      if (!target || !this.can(target, 'read', ctx)) continue;
      const casted: unknown[] = [];
      for (const id of ids) {
        try {
          casted.push(this.castId(target, id));
        } catch {
          /* niepoprawny identyfikator: pokazujemy surową wartość */
        }
      }
      if (!casted.length) continue;
      const found = await target.model.find({ _id: { $in: casted } }).lean();
      out[targetName] = Object.fromEntries(found.map((d: any) => [idString(d._id), this.serialize(target, d).title]));
    }
    return out;
  }

  private baseFilter(resource: NormalizedResource, ctx: Ctx, view: 'active' | 'trash' | 'any') {
    const scope = evalWhere(resource.def.scope, ctx);
    let trash: Record<string, unknown> | undefined;
    if (resource.softDelete && view !== 'any') trash = view === 'trash' ? { [resource.softDelete]: { $ne: null } } : { [resource.softDelete]: null };
    return and([scope, trash]);
  }

  async list(name: string, url: string, ctx: Ctx) {
    const resource = this.resource(name, ctx);
    const query = parseListQuery(url, { pageSize: resource.pageSize });
    if (query.view === 'trash' && !resource.softDelete) throw userError('Ta zakładka nie ma kosza.');

    const parts: (Record<string, unknown> | undefined)[] = [this.baseFilter(resource, ctx, query.view)];

    if (query.q && resource.search.length) {
      const pattern = escapeRegex(query.q);
      const or: Record<string, unknown>[] = resource.search.map((key) => ({ [key]: { $regex: pattern, $options: 'i' } }));
      if (isObjectIdLike(query.q) || idStorage(resource.model.schema) !== 'objectId') {
        try {
          or.push({ _id: this.castId(resource, query.q) });
        } catch {
          /* to nie identyfikator */
        }
      }
      parts.push({ $or: or });
    }

    const filterProblems: Record<string, string> = {};
    for (const [filterName, spec] of Object.entries(query.filters)) {
      const filter = resource.filters.find((f) => f.name === filterName);
      if (!filter) {
        filterProblems[filterName] = 'Nieznany filtr.';
        continue;
      }
      if (filter.kind === 'named') {
        if (spec === '' || spec === '0' || spec === 'false') continue;
        parts.push(evalWhere(filter.where, ctx));
        continue;
      }
      try {
        parts.push(fieldFilter(filter.field!, spec, (id) => this.castRef(filter.field!, id)));
      } catch (error) {
        if (error instanceof FieldProblem) filterProblems[filterName] = error.message;
        else throw error;
      }
    }
    if (Object.keys(filterProblems).length) throw validationError(filterProblems, 'Popraw filtry.');

    if (query.parent) {
      const field = resource.fields.get(query.parent.field);
      if (!field || field.type !== 'ref') throw userError(`Nie da się pokazać rekordów powiązanych przez pole „${query.parent.field}”.`);
      try {
        parts.push({ [field.key]: this.castRef(field, query.parent.id) });
      } catch (error) {
        if (error instanceof FieldProblem) throw userError(error.message);
        throw error;
      }
    }

    if (query.ids) {
      const ids: unknown[] = [];
      for (const id of query.ids) {
        try {
          ids.push(this.castId(resource, id));
        } catch {
          /* pomijamy */
        }
      }
      parts.push({ _id: { $in: ids } });
    }

    const filter = and(parts);
    const sortSpec = this.sortSpec(resource, query.sort);
    const [total, docs] = await Promise.all([
      resource.model.countDocuments(filter),
      resource.model
        .find(filter)
        .sort(sortSpec)
        .skip((query.page - 1) * query.pageSize)
        .limit(query.pageSize)
        .lean(),
    ]);

    return {
      items: docs.map((doc: any) => this.serialize(resource, doc)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      view: query.view,
      refs: await this.refs(resource, docs, ctx),
    };
  }

  private sortSpec(resource: NormalizedResource, requested?: string): Record<string, 1 | -1> {
    const pick = (value: string | undefined) => {
      if (!value) return undefined;
      const key = value.replace(/^-/, '');
      if (key !== '_id' && !resource.fields.has(key)) return undefined;
      return { key, dir: (value.startsWith('-') ? -1 : 1) as 1 | -1 };
    };
    const chosen = pick(requested) ?? pick(resource.sort) ?? { key: '_id', dir: -1 as const };
    return chosen.key === '_id' ? { _id: chosen.dir } : { [chosen.key]: chosen.dir, _id: chosen.dir };
  }

  /** Krótka lista do wyboru rekordu w polu `ref`. */
  async lookup(name: string, url: string, ctx: Ctx) {
    const resource = this.resource(name, ctx);
    const query = parseListQuery(url, { pageSize: 20, maxPageSize: 50 });
    const parts: (Record<string, unknown> | undefined)[] = [this.baseFilter(resource, ctx, 'active')];
    if (query.ids) {
      const ids: unknown[] = [];
      for (const id of query.ids) {
        try {
          ids.push(this.castId(resource, id));
        } catch {
          /* pomijamy */
        }
      }
      parts.push({ _id: { $in: ids } });
    } else if (query.q) {
      const pattern = escapeRegex(query.q);
      const or: Record<string, unknown>[] = resource.search.map((key) => ({ [key]: { $regex: pattern, $options: 'i' } }));
      try {
        or.push({ _id: this.castId(resource, query.q) });
      } catch {
        /* to nie identyfikator */
      }
      parts.push({ $or: or });
    }
    const docs = await resource.model.find(and(parts)).sort(this.sortSpec(resource)).limit(query.pageSize).lean();
    return { items: docs.map((doc: any) => ({ id: idString(doc._id), title: this.serialize(resource, doc).title })) };
  }

  private async findOne(resource: NormalizedResource, id: string, ctx: Ctx, options: { hydrate?: boolean } = {}) {
    const filter = and([{ _id: this.castId(resource, id) }, this.baseFilter(resource, ctx, 'any')]);
    const query = resource.model.findOne(filter);
    const doc = options.hydrate ? await query : await query.lean();
    if (!doc) throw notFound(`Nie znaleziono: ${resource.label.one.toLowerCase()}.`);
    return doc as any;
  }

  async get(name: string, id: string, ctx: Ctx) {
    const resource = this.resource(name, ctx);
    const doc = await this.findOne(resource, id, ctx);
    if (!this.can(resource, 'read', ctx, doc)) throw forbidden();
    return this.detail(resource, doc, ctx);
  }

  private async detail(resource: NormalizedResource, doc: any, ctx: Ctx) {
    const deleted = this.isDeleted(resource, doc);
    const actions = [...resource.actions.values()].filter((a) => !a.global && this.canAction(resource, a, ctx, doc)).map((a) => a.name);
    return {
      item: this.serialize(resource, doc),
      refs: await this.refs(resource, [doc], ctx),
      actions,
      can: {
        update: !deleted && this.can(resource, 'update', ctx, doc),
        delete: !deleted && this.can(resource, 'delete', ctx, doc),
      },
    };
  }

  /** Walidacja wartości z formularza. Zwraca zmiany gotowe do zapisu albo rzuca błąd przy polach. */
  private async validate(fields: NormalizedField[], body: unknown, mode: 'create' | 'update' | 'input'): Promise<Record<string, unknown>> {
    if (!isPlainObject(body)) throw userError('Niepoprawne dane formularza.');
    const byKey = new Map(fields.map((f) => [f.key, f]));
    const problems: Record<string, string> = {};
    const changes: Record<string, unknown> = {};

    for (const key of Object.keys(body)) {
      const field = byKey.get(key);
      if (!field) {
        problems[key] = 'Tego pola nie można zmienić.';
        continue;
      }
      if (mode !== 'input' && field.readOnly) {
        problems[key] = 'To pole jest tylko do odczytu.';
        continue;
      }
      if (mode === 'update' && field.createOnly) {
        problems[key] = 'To pole można ustawić tylko przy dodawaniu.';
        continue;
      }
      try {
        changes[key] = coerceValue(field, body[key]);
      } catch (error) {
        if (!(error instanceof FieldProblem)) throw error;
        problems[key] = error.message;
        // Lista: dodatkowo błąd przy konkretnym polu wiersza (`pole.numer.podpole`).
        if (error instanceof ListProblem) {
          for (const [row, rowProblems] of Object.entries(error.rows)) {
            for (const [sub, message] of Object.entries(rowProblems)) problems[`${key}.${row}.${sub}`] = message;
          }
        }
      }
    }

    if (mode !== 'update') {
      for (const field of fields) {
        if (!field.required || (field.readOnly && mode !== 'input') || field.key in body) continue;
        problems[field.key] = 'To pole jest wymagane.';
      }
    }

    for (const field of fields) {
      if (field.type !== 'ref' || !field.resource || problems[field.key]) continue;
      const value = changes[field.key];
      if (value === null || value === undefined || value === '') continue;
      const target = this.resources.get(field.resource);
      if (!target) continue;
      let exists = false;
      try {
        exists = Boolean(await target.model.exists({ _id: this.castId(target, String(value)) }));
      } catch (error) {
        if (!(error instanceof KitError)) throw error;
      }
      if (!exists) {
        problems[field.key] = 'Nie ma takiego rekordu.';
        continue;
      }
      if (mode !== 'input') {
        try {
          changes[field.key] = this.castRef(field, String(value));
        } catch (error) {
          if (error instanceof FieldProblem) problems[field.key] = error.message;
          else throw error;
        }
      }
    }

    if (Object.keys(problems).length) throw validationError(problems);
    return changes;
  }

  /**
   * Podpowiedzi na żywo w formularzu (`hints` zasobu). Treść: `{ values, id? }` — szkic formularza i numer
   * edytowanego rekordu. Szkic nie jest sprawdzany jak przy zapisie: puste pole wymagane to `null`,
   * pole z wartością, której nie da się odczytać, jest pomijane. Funkcja aplikacji nie może wywrócić formularza.
   */
  async hints(name: string, body: unknown, ctx: Ctx): Promise<{ hints: Record<string, string> }> {
    const resource = this.resource(name, ctx);
    const input = isPlainObject(body) ? body : {};
    const id = typeof input.id === 'string' && input.id ? input.id : null;
    let record: unknown = null;
    if (id) {
      record = await this.findOne(resource, id, ctx);
      if (this.isDeleted(resource, record) || !this.can(resource, 'update', ctx, record)) throw forbidden('Nie możesz edytować tego rekordu.');
    } else if (!this.can(resource, 'create', ctx)) {
      throw forbidden('Nie możesz dodawać rekordów w tej zakładce.');
    }
    const fn = resource.def.hints;
    if (typeof fn !== 'function') return { hints: {} };

    const values: Record<string, unknown> = {};
    for (const [key, raw] of Object.entries(isPlainObject(input.values) ? input.values : {})) {
      const field = resource.fields.get(key);
      if (!field || field.readOnly || (id && field.createOnly)) continue;
      try {
        values[key] = coerceValue(field, raw);
      } catch (error) {
        if (!(error instanceof FieldProblem)) throw error;
        if (raw === null || raw === '' || (Array.isArray(raw) && !raw.length)) values[key] = null;
      }
    }

    let result: unknown;
    try {
      result = await fn(values, ctx, record);
    } catch (error) {
      console.error(`[smtailor] podpowiedzi formularza „${resource.name}”:`, error);
      return { hints: {} };
    }
    const hints: Record<string, string> = {};
    if (isPlainObject(result)) {
      for (const [key, text] of Object.entries(result)) {
        if (!resource.fields.has(key) || typeof text !== 'string') continue;
        // Jedna linia; twarde spacje zostają (kwoty typu „3 071 zł” nie łamią się w połowie).
        const clean = text.replace(/[\t\n\r\f\v ]+/g, ' ').trim().slice(0, HINT_MAX);
        if (clean) hints[key] = clean;
      }
    }
    return { hints };
  }

  async create(name: string, body: unknown, ctx: Ctx) {
    const resource = this.resource(name, ctx);
    if (!this.can(resource, 'create', ctx)) throw forbidden('Nie możesz dodawać rekordów w tej zakładce.');
    const editable = [...resource.fields.values()].filter((f) => !f.readOnly);
    const defaults = typeof resource.def.defaults === 'function' ? resource.def.defaults(ctx) : resource.def.defaults || {};
    const input = isPlainObject(body) ? { ...Object.fromEntries(Object.entries(defaults).filter(([k]) => resource.fields.has(k))), ...body } : body;
    const changes = await this.validate(editable, input, 'create');

    await resource.def.hooks?.beforeSave?.(changes, ctx, null);
    const doc = new resource.model();
    for (const [path, value] of Object.entries(changes)) doc.set(path, value);
    if (resource.softDelete) doc.set(resource.softDelete, null);
    await this.save(resource, doc);

    const created = plain(doc);
    await this.audit.write({
      ctx,
      resource: resource.name,
      recordId: idString(doc._id),
      recordTitle: this.serialize(resource, created).title,
      op: 'create',
      changes: diffRecords(resource.fields.values(), {}, created),
    });
    await resource.def.hooks?.afterSave?.(doc, ctx, { created: true, changes });
    return this.detail(resource, created, ctx);
  }

  async update(name: string, id: string, body: unknown, ctx: Ctx) {
    const resource = this.resource(name, ctx);
    const doc = await this.findOne(resource, id, ctx, { hydrate: true });
    const before = plain(doc);
    if (this.isDeleted(resource, before)) throw conflict('Rekord jest w koszu. Przywróć go, żeby edytować.');
    if (!this.can(resource, 'update', ctx, before)) throw forbidden('Nie możesz edytować tego rekordu.');

    const changes = await this.validate([...resource.fields.values()], body, 'update');
    if (!Object.keys(changes).length) return this.detail(resource, before, ctx);

    for (const [key, value] of Object.entries(changes)) {
      const field = resource.fields.get(key);
      if (field?.type === 'list' && Array.isArray(value)) changes[key] = mergeListRows(field, doc.get(key), value as Record<string, unknown>[]);
    }
    await resource.def.hooks?.beforeSave?.(changes, ctx, doc);
    for (const [path, value] of Object.entries(changes)) doc.set(path, value);
    await this.save(resource, doc);

    const after = plain(doc);
    const diff = diffRecords(resource.fields.values(), before, after);
    if (diff.length) {
      await this.audit.write({ ctx, resource: resource.name, recordId: idString(doc._id), recordTitle: this.serialize(resource, after).title, op: 'update', changes: diff });
    }
    await resource.def.hooks?.afterSave?.(doc, ctx, { created: false, changes });
    return this.detail(resource, after, ctx);
  }

  async remove(name: string, id: string, ctx: Ctx) {
    const resource = this.resource(name, ctx);
    const doc = await this.findOne(resource, id, ctx, { hydrate: true });
    const before = plain(doc);
    if (this.isDeleted(resource, before)) throw conflict('Rekord jest już w koszu.');
    if (!this.can(resource, 'delete', ctx, before)) throw forbidden('Nie możesz usuwać tego rekordu.');

    await resource.def.hooks?.beforeDelete?.(doc, ctx);
    const title = this.serialize(resource, before).title;
    if (resource.softDelete) {
      doc.set(resource.softDelete, new Date());
      await this.save(resource, doc);
    } else {
      await resource.model.deleteOne({ _id: doc._id });
    }
    await this.audit.write({ ctx, resource: resource.name, recordId: idString(doc._id), recordTitle: title, op: resource.softDelete ? 'trash' : 'delete' });
    await resource.def.hooks?.afterDelete?.(doc, ctx);
    return { ok: true, trashed: Boolean(resource.softDelete) };
  }

  private action(resource: NormalizedResource, actionName: string): NormalizedAction {
    const action = resource.actions.get(actionName);
    if (!action) throw notFound('Nie ma takiej akcji.');
    return action;
  }

  /** Akcja na jednym rekordzie. */
  async runRecordAction(name: string, id: string, actionName: string, body: unknown, ctx: Ctx) {
    const resource = this.resource(name, ctx);
    const action = this.action(resource, actionName);
    if (action.global) throw userError('Ta akcja nie dotyczy pojedynczego rekordu.');
    const input = await this.validate(action.input, isPlainObject(body) && isPlainObject(body.input) ? body.input : {}, 'input');
    if (action.background) {
      const doc = await this.findOne(resource, id, ctx);
      if (!this.canAction(resource, action, ctx, doc)) throw forbidden('Ta akcja nie jest teraz dostępna dla tego rekordu.');
      const job = await this.runner().start(
        { resource: resource.name, action: action.name, label: action.label, recordId: idString(doc._id), recordTitle: this.serialize(resource, doc).title, ctx },
        async (_job, jobCtx) => (await this.executeOnRecord(resource, action, id, input, jobCtx)).output,
      );
      return { message: 'Zadanie ruszyło w tle.', job };
    }
    const result = await this.executeOnRecord(resource, action, id, input, ctx);
    return { ...result.output, item: result.detail };
  }

  private runner(): JobRunner {
    if (!this.jobs) throw userError('Akcje w tle są niedostępne.');
    return this.jobs;
  }

  /** Zadania zasobu (trwające albo ostatnie) i jedno zadanie — dla paska postępu w panelu. */
  async jobList(name: string, url: string, ctx: Ctx) {
    const resource = this.resource(name, ctx);
    const params = new URLSearchParams(url.split('?')[1] || '');
    return { items: await this.runner().list(resource.name, { active: params.get('active') === '1', limit: Number(params.get('limit')) || 10 }) };
  }

  async job(id: string, ctx: Ctx) {
    const job = await this.runner().get(id);
    this.resource(job.resource, ctx);
    return { job };
  }

  async cancelJob(id: string, ctx: Ctx) {
    const job = await this.runner().get(id);
    const resource = this.resource(job.resource, ctx);
    const action = resource.actions.get(job.action);
    // Zadanie z kodu (kit.startJob) nie ma przycisku: przerwać może ten, kto może edytować zasób.
    const may = action ? this.canAction(resource, action, ctx) : this.can(resource, 'update', ctx);
    if (!may) throw forbidden('Nie możesz przerwać tego zadania.');
    return { job: await this.runner().cancel(id) };
  }

  /** Dane zakładki rekordu (wykres albo tabela). */
  async view(name: string, id: string, viewName: string, ctx: Ctx) {
    const resource = this.resource(name, ctx);
    const view = resource.views.get(viewName);
    if (!view) throw notFound('Nie ma takiej zakładki.');
    if (view.def.type === 'related') throw userError('Rekordy powiązane pobiera się z listy zasobu (parent[pole]=id).');
    const doc = await this.findOne(resource, id, ctx);
    if (!this.can(resource, 'read', ctx, doc)) throw forbidden();
    if (view.def.type === 'chart') {
      const data = await view.def.data(doc, ctx);
      const series = (data?.series || []).map((serie) => ({ key: String(serie.key), label: String(serie.label ?? serie.key) }));
      const points = (data?.points || [])
        .map((point) => ({
          at: new Date(point.at).toISOString(),
          values: Object.fromEntries(series.map((serie) => {
            const value = point.values?.[serie.key];
            return [serie.key, typeof value === 'number' && Number.isFinite(value) ? value : null];
          })),
        }))
        .sort((a, b) => a.at.localeCompare(b.at));
      return { type: 'chart', series, points };
    }
    const data = await view.def.data(doc, ctx);
    return {
      type: 'table',
      columns: (data?.columns || []).map((column) => ({ ...column, key: String(column.key), label: String(column.label ?? column.key) })),
      rows: (data?.rows || []).map(({ $link, ...row }) => {
        const link = this.panelLink($link, ctx);
        return { ...(serializeValue(undefined, row) as Record<string, unknown>), ...(link ? { $link: link } : {}) };
      }),
    };
  }

  /** Link wiersza tabeli: tylko do zasobu, który ta osoba widzi; wartości filtrów jako tekst. */
  private panelLink(link: unknown, ctx: Ctx): { resource: string; filter?: Record<string, string>; id?: string } | null {
    if (!isPlainObject(link) || typeof link.resource !== 'string') return null;
    const target = this.resources.get(link.resource);
    if (!target || !this.can(target, 'read', ctx)) return null;
    if (link.id !== undefined && link.id !== null) return { resource: target.name, id: idString(link.id) };
    const filter: Record<string, string> = {};
    if (isPlainObject(link.filter)) {
      for (const [key, value] of Object.entries(link.filter)) {
        if (value === undefined || value === null || !target.filters.some((f) => f.name === key)) continue;
        filter[key] = value instanceof Date ? value.toISOString() : idString(value);
      }
    }
    return { resource: target.name, ...(Object.keys(filter).length ? { filter } : {}) };
  }

  /** Akcja na zaznaczonych rekordach (`bulk`) albo bez rekordu (`global`). */
  async runCollectionAction(name: string, actionName: string, body: unknown, ctx: Ctx) {
    const resource = this.resource(name, ctx);
    const action = this.action(resource, actionName);
    const data = isPlainObject(body) ? body : {};
    const input = await this.validate(action.input, isPlainObject(data.input) ? data.input : {}, 'input');

    if (action.global) {
      if (!this.canAction(resource, action, ctx)) throw forbidden('Ta akcja nie jest dla Ciebie dostępna.');
      if (action.background) {
        const job = await this.runner().start({ resource: resource.name, action: action.name, label: action.label, ctx }, async (_job, jobCtx) => {
          const output = normalizeResult(await action.run(null as never, input, jobCtx));
          await this.audit.write({ ctx: jobCtx, resource: resource.name, op: `action:${action.name}`, message: output.message });
          return output;
        });
        return { message: 'Zadanie ruszyło w tle.', job };
      }
      const raw = await action.run(null as never, input, ctx);
      const output = normalizeResult(raw);
      await this.audit.write({ ctx, resource: resource.name, op: `action:${action.name}`, message: output.message });
      return output;
    }

    if (!action.bulk) throw userError('Tej akcji nie da się wykonać dla wielu rekordów naraz.');
    const ids = Array.isArray(data.ids) ? data.ids.map(String).slice(0, MAX_BULK) : [];
    if (!ids.length) throw userError('Zaznacz co najmniej jeden rekord.');

    const runAll = async (runCtx: Ctx) => {
      const failed: { id: string; message: string }[] = [];
      let done = 0;
      for (const [index, id] of ids.entries()) {
        if (runCtx.job && (await runCtx.job.cancelled())) break;
        try {
          await this.executeOnRecord(resource, action, id, input, runCtx);
          done++;
        } catch (error) {
          // Błąd ze wskazówką „gdzie to naprawić” przy pierwszym rekordzie dotyczy całej akcji (np. brak klucza):
          // przerywa ją, a panel pokaże komunikat z przyciskiem zamiast listy takich samych błędów.
          if (index === 0 && error instanceof KitError && error.fix) throw error;
          failed.push({ id, message: error instanceof KitError ? error.message : 'Błąd serwera.' });
          if (!(error instanceof KitError)) console.error('[smtailor] akcja nie powiodła się:', error);
        }
        await runCtx.job?.progress(index + 1, ids.length, failed.length ? `Błędy: ${failed.length}` : undefined);
      }
      return { message: `Wykonano dla ${done} z ${ids.length}.`, done, failed };
    };
    if (action.background) {
      const job = await this.runner().start({ resource: resource.name, action: action.name, label: action.label, count: ids.length, ctx }, async (_job, jobCtx) => {
        const result = await runAll(jobCtx);
        // W zadaniu nie ma listy błędów — pierwszy trafia do komunikatu.
        return { message: result.failed[0] ? `${result.message} Pierwszy błąd: ${result.failed[0].message}` : result.message };
      });
      return { message: 'Zadanie ruszyło w tle.', job };
    }
    return runAll(ctx);
  }

  private async executeOnRecord(resource: NormalizedResource, action: NormalizedAction, id: string, input: Record<string, unknown>, ctx: Ctx) {
    const doc = await this.findOne(resource, id, ctx, { hydrate: true });
    const before = plain(doc);
    if (!this.canAction(resource, action, ctx, before)) throw forbidden('Ta akcja nie jest teraz dostępna dla tego rekordu.');

    let output: ActionResult;
    if (action.builtin && action.name === 'restore') {
      doc.set(resource.softDelete!, null);
      await this.save(resource, doc);
      output = { message: 'Przywrócono z kosza.' };
    } else {
      output = normalizeResult(await action.run(doc, input, ctx));
    }

    const fresh = await resource.model.findById(doc._id).lean();
    const after = fresh ?? before;
    await this.audit.write({
      ctx,
      resource: resource.name,
      recordId: idString(doc._id),
      recordTitle: this.serialize(resource, after).title,
      op: action.builtin ? action.name : `action:${action.name}`,
      changes: fresh ? diffRecords(resource.fields.values(), before, after) : [],
      message: output.message,
    });
    return { output, detail: fresh ? await this.detail(resource, fresh, ctx) : null };
  }

  private async save(resource: NormalizedResource, doc: any) {
    try {
      await doc.save();
    } catch (error) {
      throw mapMongooseError(resource, error);
    }
  }
}

export function normalizeResult(raw: unknown): ActionResult {
  if (raw === undefined || raw === null) return { message: 'Gotowe.' };
  if (typeof raw === 'string') return { message: raw };
  if (isPlainObject(raw)) {
    const out: ActionResult = { message: typeof raw.message === 'string' ? raw.message : 'Gotowe.' };
    const secret = raw.secret;
    if (isPlainObject(secret) && typeof secret.value === 'string') out.secret = { label: String(secret.label ?? 'Wartość'), value: secret.value };
    return out;
  }
  return { message: 'Gotowe.' };
}

const MONGOOSE_MESSAGES: Record<string, string> = {
  required: 'To pole jest wymagane.',
  enum: 'Niedozwolona wartość.',
  min: 'Wartość jest za mała.',
  max: 'Wartość jest za duża.',
  minlength: 'Za mało znaków.',
  maxlength: 'Za dużo znaków.',
  regexp: 'Niepoprawny format.',
};

export function mapMongooseError(resource: NormalizedResource, error: unknown): Error {
  const err = error as any;
  if (err?.name === 'ValidationError' && err.errors) {
    const fields: Record<string, string> = {};
    const other: string[] = [];
    for (const [path, e] of Object.entries<any>(err.errors)) {
      const message = e?.kind && MONGOOSE_MESSAGES[e.kind] ? MONGOOSE_MESSAGES[e.kind] : e?.name === 'CastError' ? 'Niepoprawna wartość.' : String(e?.message || 'Niepoprawna wartość.');
      if (resource.fields.has(path)) fields[path] = message;
      else other.push(`${path}: ${message}`);
    }
    return validationError(fields, other.length ? `Model odrzucił zapis (${other.join('; ')}).` : undefined);
  }
  if (err?.code === 11000) {
    const keys = Object.keys(err.keyPattern || err.keyValue || {});
    const fields = Object.fromEntries(keys.filter((k) => resource.fields.has(k)).map((k) => [k, 'Taka wartość już istnieje.']));
    return conflict('Rekord z taką wartością już istnieje.', fields);
  }
  return err instanceof Error ? err : new Error(String(err));
}
