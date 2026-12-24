import type { AuditLog } from './audit';
import { KitError, notFound, type ErrorFix } from './errors';
import type { InternalModels } from './internal-models';
import type { Ctx, JobHandle, Logger } from './types';
import { idString } from './util';

/** Zadanie bez znaku życia dłużej niż to uznajemy za przerwane (np. restart serwera). */
const STALE_MS = 2 * 60 * 1000;
const HEARTBEAT_MS = 30 * 1000;
const PROGRESS_EVERY_MS = 1000;

export type JobStatus = 'running' | 'done' | 'failed' | 'cancelled' | 'interrupted';

export interface PublicJob {
  id: string;
  resource: string;
  action: string;
  label: string;
  recordId: string | null;
  recordTitle: string | null;
  count: number | null;
  status: JobStatus;
  done: number;
  total: number | null;
  message: string;
  /** Przy nieudanym zadaniu: kod błędu (np. SHOP_NOT_CONNECTED) i wskazówka, gdzie go naprawić. */
  code: string | null;
  fix: ErrorFix | null;
  cancelRequested: boolean;
  actor: { id: string; name: string };
  startedAt: string;
  finishedAt: string | null;
}

export interface JobStart {
  resource: string;
  action: string;
  label: string;
  recordId?: string | null;
  recordTitle?: string | null;
  /** Ile rekordów obejmuje akcja zbiorcza. */
  count?: number | null;
  ctx: Ctx;
}

/**
 * Akcje w tle: zapis postępu w `smtailor_jobs`, znak życia co 30 s (zadanie bez niego to „przerwane”,
 * np. po restarcie), wynik i błąd w zadaniu oraz w dzienniku zmian.
 */
export class JobRunner {
  constructor(
    private readonly models: () => InternalModels,
    private readonly audit: () => AuditLog,
    private readonly logger: Logger,
  ) {}

  /** Zakłada zadanie i uruchamia `work` po odpowiedzi. Zwraca zadanie w stanie „trwa”. */
  async start(info: JobStart, work: (job: JobHandle, ctx: Ctx) => Promise<{ message?: string }>): Promise<PublicJob> {
    const { Job } = this.models();
    const actor = info.ctx.actor;
    const doc = await Job.create({
      resource: info.resource,
      action: info.action,
      label: info.label,
      recordId: info.recordId ?? null,
      recordTitle: info.recordTitle ?? null,
      count: info.count ?? null,
      actor: { id: actor.id, name: actor.name, via: actor.via },
    });
    const id = idString(doc._id);
    let last = 0;
    // Ostatnia znana liczba pozycji: po udanym końcu licznik pokazuje „N z N”, nie ostatni krok w toku.
    let knownTotal: number | null = null;
    const handle: JobHandle = {
      id,
      progress: async (done, total, message) => {
        const now = Date.now();
        const finished = total !== undefined && total !== null && done >= total;
        if (!finished && now - last < PROGRESS_EVERY_MS) return;
        last = now;
        const set: Record<string, unknown> = { done: Math.max(0, Math.floor(Number(done) || 0)), heartbeatAt: new Date() };
        if (total !== undefined) {
          set.total = total === null ? null : Math.max(0, Math.floor(Number(total) || 0));
          knownTotal = set.total as number | null;
        }
        if (message !== undefined) set.message = String(message).slice(0, 500);
        await Job.updateOne({ _id: doc._id }, { $set: set });
      },
      cancelled: async () => Boolean((await Job.findById(doc._id, { cancelRequested: 1 }).lean() as { cancelRequested?: boolean } | null)?.cancelRequested),
    };
    const ctx: Ctx = { ...info.ctx, job: handle };
    const heartbeat = setInterval(() => {
      Job.updateOne({ _id: doc._id, status: 'running' }, { $set: { heartbeatAt: new Date() } }).catch(() => undefined);
    }, HEARTBEAT_MS);
    heartbeat.unref?.();

    setImmediate(() => {
      void (async () => {
        let status: JobStatus = 'done';
        let message = '';
        let failure: { code: string; fix: ErrorFix | null } | null = null;
        try {
          const result = await work(handle, ctx);
          message = result?.message || 'Gotowe.';
          if (await handle.cancelled()) status = 'cancelled';
        } catch (error) {
          status = 'failed';
          message = error instanceof KitError ? error.message : 'Błąd serwera. Szczegóły są w logach aplikacji.';
          failure = error instanceof KitError ? { code: error.code, fix: error.fix ?? null } : { code: 'SERVER_ERROR', fix: null };
          if (!(error instanceof KitError)) this.logger.error?.(`[smtailor] zadanie „${info.label}” nie powiodło się:`, error);
        } finally {
          clearInterval(heartbeat);
        }
        const result: Record<string, unknown> = { status, message: message.slice(0, 500), finishedAt: new Date(), heartbeatAt: new Date() };
        if (failure) Object.assign(result, failure);
        if (status === 'done' && knownTotal !== null) result.done = knownTotal;
        await Job.updateOne({ _id: doc._id }, { $set: result }).catch((error: unknown) =>
          this.logger.error?.('[smtailor] nie udało się zapisać wyniku zadania:', error),
        );
      })();
    });
    return this.present(doc.toObject());
  }

  async get(id: string): Promise<PublicJob> {
    const doc = await this.find(id);
    return this.present(doc);
  }

  /** Zadania zasobu: trwające i ostatnie (najnowsze pierwsze). */
  async list(resource: string, options: { active?: boolean; limit?: number } = {}): Promise<PublicJob[]> {
    const { Job } = this.models();
    const filter: Record<string, unknown> = { resource };
    if (options.active) Object.assign(filter, { status: 'running', heartbeatAt: { $gte: new Date(Date.now() - STALE_MS) } });
    const docs = await Job.find(filter).sort({ startedAt: -1 }).limit(Math.min(50, options.limit ?? 10)).lean();
    return docs.map((doc) => this.present(doc));
  }

  async cancel(id: string): Promise<PublicJob> {
    const { Job } = this.models();
    const doc = await this.find(id);
    if (doc.status === 'running') await Job.updateOne({ _id: doc._id }, { $set: { cancelRequested: true, message: 'Przerywam…' } });
    return this.get(id);
  }

  private async find(id: string): Promise<any> {
    const { Job } = this.models();
    let doc: unknown = null;
    try {
      doc = await Job.findById(id).lean();
    } catch {
      doc = null;
    }
    if (!doc) throw notFound('Nie ma takiego zadania.');
    return doc;
  }

  present(doc: any): PublicJob {
    const stale = doc.status === 'running' && new Date(doc.heartbeatAt || doc.startedAt).getTime() < Date.now() - STALE_MS;
    return {
      id: idString(doc._id),
      resource: doc.resource,
      action: doc.action,
      label: doc.label,
      recordId: doc.recordId ?? null,
      recordTitle: doc.recordTitle ?? null,
      count: doc.count ?? null,
      status: stale ? 'interrupted' : doc.status,
      done: doc.done ?? 0,
      total: doc.total ?? null,
      message: stale ? 'Zadanie przerwane (np. restart serwera). Uruchom je ponownie.' : doc.message || '',
      code: stale ? null : doc.code ?? null,
      fix: stale ? null : doc.fix ?? null,
      cancelRequested: Boolean(doc.cancelRequested),
      actor: { id: doc.actor?.id || '', name: doc.actor?.name || '' },
      startedAt: new Date(doc.startedAt).toISOString(),
      finishedAt: doc.finishedAt ? new Date(doc.finishedAt).toISOString() : null,
    };
  }

  /** Dziennik zmian dla wyniku zadania (akcje zbiorcze i globalne). */
  writeAudit(ctx: Ctx, resource: string, action: string, message: string) {
    return this.audit().write({ ctx, resource, op: `action:${action}`, message });
  }
}
