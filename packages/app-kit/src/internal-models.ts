import type { Connection, Model, Mongoose } from 'mongoose';

/** Kolekcje app-kit w bazie projektu. Nazwy z przedrostkiem `smtailor_`, żeby nie mieszały się z danymi aplikacji. */
export interface InternalModels {
  Job: Model<any>;
  Admin: Model<any>;
  Session: Model<any>;
  Audit: Model<any>;
  Setting: Model<any>;
  Site: Model<any>;
  ShopEvent: Model<any>;
}

export function internalModels(mongoose: Mongoose, connection: Connection, options: { auditRetentionDays?: number } = {}): InternalModels {
  // Typy Mongoose dla schematów są bardzo ciężkie; tu wystarczy `any`.
  const Schema: any = (mongoose as any).Schema;
  const existing = connection.models as Record<string, Model<any>>;

  const model = (name: string, schema: any, collection: string): Model<any> =>
    existing[name] || connection.model(name, schema, collection);

  const adminSchema = new Schema(
    {
      email: { type: String, required: true, unique: true, lowercase: true, trim: true },
      name: { type: String, required: true, trim: true },
      level: { type: String, enum: ['view', 'edit', 'owner'], default: 'edit' },
      passwordHash: { type: String, required: true, select: false },
      mustChangePassword: { type: Boolean, default: true },
      disabled: { type: Boolean, default: false },
      createdAt: { type: Date, default: Date.now },
      lastLoginAt: { type: Date, default: null },
    },
    { versionKey: false },
  );

  const sessionSchema = new Schema(
    {
      tokenHash: { type: String, required: true, unique: true },
      adminId: { type: Schema.Types.ObjectId, required: true, index: true },
      createdAt: { type: Date, default: Date.now },
      expiresAt: { type: Date, required: true },
      ip: String,
      userAgent: String,
    },
    { versionKey: false },
  );
  sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  const auditSchema = new Schema(
    {
      at: { type: Date, default: Date.now },
      actor: {
        id: String,
        name: String,
        email: String,
        via: String,
      },
      resource: String,
      recordId: String,
      recordTitle: String,
      op: String,
      changes: [
        {
          _id: false,
          field: String,
          label: String,
          before: Schema.Types.Mixed,
          after: Schema.Types.Mixed,
        },
      ],
      message: String,
    },
    { versionKey: false },
  );
  auditSchema.index({ resource: 1, recordId: 1, at: -1 });
  if (options.auditRetentionDays) auditSchema.index({ at: -1 }, { expireAfterSeconds: options.auditRetentionDays * 86400 });
  else auditSchema.index({ at: -1 });

  const settingSchema = new Schema(
    {
      _id: { type: String },
      values: { type: Schema.Types.Mixed, default: {} },
      updatedAt: Date,
      updatedBy: { id: String, name: String },
    },
    { versionKey: false, minimize: false },
  );

  // Treść strony (site-kit): szkic z edytora SMTailor i wersja opublikowana.
  const siteSchema = new Schema(
    {
      _id: { type: String },
      draft: { type: Schema.Types.Mixed, default: null },
      published: { type: Schema.Types.Mixed, default: null },
      revision: { type: Number, default: 0 },
      version: { type: Number, default: 0 },
      draftUpdatedAt: Date,
      draftUpdatedBy: { id: String, name: String },
      publishedAt: Date,
      publishedBy: { id: String, name: String },
    },
    { versionKey: false, minimize: false },
  );

  // Zdarzenia ze sklepu SMTailor (numery już obsłużonych — powtórki są pomijane), 30 dni.
  const shopEventSchema = new Schema(
    {
      _id: { type: String },
      type: String,
      status: { type: String, enum: ['processing', 'done'], default: 'processing' },
      receivedAt: { type: Date, default: Date.now },
      doneAt: Date,
    },
    { versionKey: false },
  );
  shopEventSchema.index({ receivedAt: 1 }, { expireAfterSeconds: 30 * 86400 });

  // Akcje w tle (`background: true`): postęp, wynik, prośba o przerwanie; 30 dni.
  const jobSchema = new Schema(
    {
      resource: { type: String, index: true },
      action: String,
      label: String,
      recordId: { type: String, default: null },
      recordTitle: { type: String, default: null },
      count: { type: Number, default: null },
      status: { type: String, enum: ['running', 'done', 'failed', 'cancelled'], default: 'running' },
      done: { type: Number, default: 0 },
      total: { type: Number, default: null },
      message: { type: String, default: '' },
      // Błąd zadania: kod i wskazówka „gdzie to naprawić” (KitError.fix).
      code: { type: String, default: null },
      fix: { type: Schema.Types.Mixed, default: null },
      cancelRequested: { type: Boolean, default: false },
      actor: { id: String, name: String, via: String },
      startedAt: { type: Date, default: Date.now },
      heartbeatAt: { type: Date, default: Date.now },
      finishedAt: { type: Date, default: null },
    },
    { versionKey: false },
  );
  jobSchema.index({ startedAt: 1 }, { expireAfterSeconds: 30 * 86400 });

  return {
    Job: model('SmtailorKitJob', jobSchema, 'smtailor_jobs'),
    Admin: model('SmtailorKitAdmin', adminSchema, 'smtailor_admins'),
    Session: model('SmtailorKitSession', sessionSchema, 'smtailor_sessions'),
    Audit: model('SmtailorKitAudit', auditSchema, 'smtailor_audit'),
    Setting: model('SmtailorKitSetting', settingSchema, 'smtailor_settings'),
    Site: model('SmtailorKitSite', siteSchema, 'smtailor_site'),
    ShopEvent: model('SmtailorKitShopEvent', shopEventSchema, 'smtailor_shop_events'),
  };
}
