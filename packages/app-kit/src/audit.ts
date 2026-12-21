import type { InternalModels } from './internal-models';
import type { NormalizedField } from './fields';
import { sameValue, serializeValue } from './fields';
import type { Ctx } from './types';
import { getPath } from './util';

export interface AuditChange {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
}

export interface AuditEntryInput {
  ctx: Ctx;
  resource?: string;
  recordId?: string | null;
  recordTitle?: string;
  op: string;
  changes?: AuditChange[];
  message?: string;
}

const MASK = '••••';

/** Różnica opisanych pól między dwoma stanami rekordu (wartości wrażliwe zamaskowane). */
export function diffRecords(fields: Iterable<NormalizedField>, before: unknown, after: unknown): AuditChange[] {
  const changes: AuditChange[] = [];
  for (const field of fields) {
    const a = serializeValue(field, getPath(before, field.key));
    const b = serializeValue(field, getPath(after, field.key));
    if (sameValue(a, b)) continue;
    changes.push({
      field: field.key,
      label: field.label,
      before: field.sensitive ? (a == null ? null : MASK) : a,
      after: field.sensitive ? (b == null ? null : MASK) : b,
    });
  }
  return changes;
}

export class AuditLog {
  constructor(private readonly models: InternalModels) {}

  async write(entry: AuditEntryInput): Promise<void> {
    const logs = (entry.ctx as Ctx & { _logs?: string[] })._logs || [];
    const message = [...logs, entry.message].filter(Boolean).join('\n') || undefined;
    await this.models.Audit.create({
      at: new Date(),
      actor: { id: entry.ctx.actor.id, name: entry.ctx.actor.name, email: entry.ctx.actor.email, via: entry.ctx.actor.via },
      resource: entry.resource,
      recordId: entry.recordId ?? undefined,
      recordTitle: entry.recordTitle,
      op: entry.op,
      changes: entry.changes || [],
      message,
    });
    if (logs.length) logs.length = 0;
  }

  async list(query: { resource?: string; recordId?: string; page: number; pageSize: number }) {
    const filter: Record<string, unknown> = {};
    if (query.resource) filter.resource = query.resource;
    if (query.recordId) filter.recordId = query.recordId;
    const [total, items] = await Promise.all([
      this.models.Audit.countDocuments(filter),
      this.models.Audit.find(filter)
        .sort({ at: -1, _id: -1 })
        .skip((query.page - 1) * query.pageSize)
        .limit(query.pageSize)
        .lean(),
    ]);
    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: items.map((e: any) => ({
        id: String(e._id),
        at: e.at instanceof Date ? e.at.toISOString() : e.at,
        actor: e.actor,
        resource: e.resource,
        recordId: e.recordId,
        recordTitle: e.recordTitle,
        op: e.op,
        changes: e.changes || [],
        message: e.message,
      })),
    };
  }
}
