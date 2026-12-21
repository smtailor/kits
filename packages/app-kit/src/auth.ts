import type { Request, Response } from 'express';
import type { InternalModels } from './internal-models';
import type { AuditLog } from './audit';
import { KitError, unauthenticated, userError } from './errors';
import { generatePassword, hashPassword, newSessionToken, passwordProblem, sha256, verifyPassword } from './passwords';
import type { ResourceDef } from './resource';
import { LEVELS, type Actor, type Ctx, type Level } from './types';

export const SESSION_COOKIE = 'smt_admin_session';
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 10;

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

function isHttps(req: Request): boolean {
  return Boolean(req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
}

/**
 * Adres klienta według ustawienia `trust proxy` aplikacji (za Traefikiem w Coolify: `app.set('trust proxy', 1)`).
 * Nie czytamy X-Forwarded-For sami, bo bez zaufanego proxy każdy może go podrobić.
 */
function clientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || '';
}

export function actorFromAdmin(admin: any): Actor {
  return {
    id: String(admin._id),
    name: admin.name,
    email: admin.email,
    level: admin.level as Level,
    via: 'local',
    mustChangePassword: Boolean(admin.mustChangePassword),
  };
}

/** Konta panelu w trybie samodzielnym: logowanie, sesje w ciasteczku httpOnly, zmiana hasła. */
export class LocalAuth {
  private readonly attempts = new Map<string, { count: number; first: number }>();

  constructor(
    private readonly models: () => InternalModels,
    private readonly audit: () => AuditLog,
    private readonly sessionHours: number,
  ) {}

  private cookie(req: Request, res: Response, token: string | null) {
    const path = req.baseUrl || '/';
    const parts = [
      `${SESSION_COOKIE}=${token ? encodeURIComponent(token) : ''}`,
      `Path=${path}`,
      'HttpOnly',
      'SameSite=Strict',
      token ? `Max-Age=${Math.round(this.sessionHours * 3600)}` : 'Max-Age=0',
    ];
    if (isHttps(req)) parts.push('Secure');
    res.append('Set-Cookie', parts.join('; '));
  }

  private throttle(key: string) {
    const now = Date.now();
    if (this.attempts.size > 10_000) {
      for (const [k, v] of this.attempts) if (now - v.first > LOGIN_WINDOW_MS) this.attempts.delete(k);
    }
    const entry = this.attempts.get(key);
    if (!entry || now - entry.first > LOGIN_WINDOW_MS) {
      this.attempts.set(key, { count: 1, first: now });
      return;
    }
    entry.count++;
    if (entry.count > LOGIN_MAX_ATTEMPTS) throw new KitError(429, 'TOO_MANY', 'Za dużo prób logowania. Spróbuj za kilkanaście minut.');
  }

  async login(req: Request, res: Response, body: any): Promise<Actor> {
    const email = String(body?.email || '').trim().toLowerCase();
    const password = String(body?.password || '');
    if (!email || !password) throw userError('Podaj e-mail i hasło.');
    this.throttle(`${clientIp(req)}|${email}`);

    const admin: any = await this.models().Admin.findOne({ email }).select('+passwordHash').lean();
    const ok = await verifyPassword(password, admin?.passwordHash);
    if (!admin || !ok) throw new KitError(401, 'BAD_CREDENTIALS', 'Nieprawidłowy e-mail lub hasło.');
    if (admin.disabled) throw new KitError(403, 'DISABLED', 'To konto jest wyłączone.');

    this.attempts.delete(`${clientIp(req)}|${email}`);
    const token = newSessionToken();
    await this.models().Session.create({
      tokenHash: sha256(token),
      adminId: admin._id,
      expiresAt: new Date(Date.now() + this.sessionHours * 3600 * 1000),
      ip: clientIp(req),
      userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
    });
    await this.models().Admin.updateOne({ _id: admin._id }, { $set: { lastLoginAt: new Date() } });
    this.cookie(req, res, token);
    const actor = actorFromAdmin(admin);
    await this.audit().write({ ctx: minimalCtx(actor), resource: '_auth', recordId: actor.id, recordTitle: actor.name, op: 'login' });
    return actor;
  }

  async logout(req: Request, res: Response) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) await this.models().Session.deleteOne({ tokenHash: sha256(token) });
    this.cookie(req, res, null);
  }

  /** Zalogowana osoba z ciasteczka albo `null`. */
  async authenticate(req: Request): Promise<Actor | null> {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (!token) return null;
    const session: any = await this.models().Session.findOne({ tokenHash: sha256(token), expiresAt: { $gt: new Date() } }).lean();
    if (!session) return null;
    const admin: any = await this.models().Admin.findById(session.adminId).lean();
    if (!admin || admin.disabled) return null;
    return actorFromAdmin(admin);
  }

  async changePassword(actor: Actor, body: any, req: Request) {
    if (actor.via !== 'local') throw userError('Hasło zmienia się w SMTailor.');
    const current = String(body?.current || '');
    const next = String(body?.next || '');
    const problem = passwordProblem(next);
    if (problem) throw new KitError(400, 'VALIDATION', problem, { next: problem });
    if (current === next) throw new KitError(400, 'VALIDATION', 'Nowe hasło ma się różnić od obecnego.', { next: 'Nowe hasło ma się różnić od obecnego.' });
    const admin: any = await this.models().Admin.findById(actor.id).select('+passwordHash').lean();
    if (!admin || !(await verifyPassword(current, admin.passwordHash))) {
      throw new KitError(400, 'VALIDATION', 'Obecne hasło jest nieprawidłowe.', { current: 'Obecne hasło jest nieprawidłowe.' });
    }
    await this.models().Admin.updateOne({ _id: admin._id }, { $set: { passwordHash: await hashPassword(next), mustChangePassword: false } });
    // Wylogowanie innych sesji tego konta.
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    await this.models().Session.deleteMany({ adminId: admin._id, ...(token ? { tokenHash: { $ne: sha256(token) } } : {}) });
    await this.audit().write({ ctx: minimalCtx(actor), resource: '_auth', recordId: actor.id, recordTitle: actor.name, op: 'password' });
  }

  /** Nowe konto z hasłem tymczasowym (do przekazania osobie; przy pierwszym logowaniu trzeba je zmienić). */
  async createAdmin(input: { email: string; name: string; level?: Level }) {
    const email = String(input.email || '').trim().toLowerCase();
    const name = String(input.name || '').trim();
    const level = input.level ?? 'edit';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw userError('Podaj poprawny e-mail.', { email: 'Podaj poprawny e-mail.' });
    if (!name) throw userError('Podaj imię i nazwisko.', { name: 'Podaj imię i nazwisko.' });
    if (!LEVELS.includes(level)) throw userError('Nieznany poziom uprawnień.', { level: 'Nieznany poziom uprawnień.' });
    if (await this.models().Admin.exists({ email })) throw new KitError(409, 'CONFLICT', 'Konto z tym e-mailem już istnieje.', { email: 'Konto z tym e-mailem już istnieje.' });
    const password = generatePassword();
    const admin = await this.models().Admin.create({ email, name, level, passwordHash: await hashPassword(password), mustChangePassword: true });
    return { admin: { id: String(admin._id), email, name, level }, password };
  }

  async resetPassword(adminId: unknown) {
    const password = generatePassword();
    await this.models().Admin.updateOne({ _id: adminId }, { $set: { passwordHash: await hashPassword(password), mustChangePassword: true } });
    await this.models().Session.deleteMany({ adminId });
    return password;
  }
}

/** Kontekst do zapisu w dzienniku poza żądaniem zasobu. */
export function minimalCtx(actor: Actor): Ctx {
  return {
    actor,
    level: actor.level,
    log() {},
    settings: async () => {
      throw new Error('Ustawienia nie są dostępne w tym miejscu.');
    },
  };
}

/** Wbudowana zakładka „Konta panelu” (tylko dla poziomu owner). */
export function adminsResource(models: () => InternalModels, auth: () => LocalAuth): ResourceDef {
  const ensureOwnerLeft = async (excludeId: unknown) => {
    const owners = await models().Admin.countDocuments({ level: 'owner', disabled: { $ne: true }, _id: { $ne: excludeId } });
    if (!owners) throw userError('Musi zostać co najmniej jedno aktywne konto z poziomem „właściciel”.');
  };

  return {
    model: models().Admin,
    label: { one: 'Konto panelu', many: 'Konta panelu' },
    title: (admin: any) => admin.name || admin.email,
    fields: {
      name: { type: 'text', label: 'Imię i nazwisko', required: true, maxLength: 120 },
      email: { type: 'email', label: 'E-mail', readOnly: true },
      level: { type: 'select', label: 'Uprawnienia', required: true, options: { view: 'Podgląd', edit: 'Edycja', owner: 'Właściciel' } },
      disabled: { type: 'toggle', label: 'Wyłączone' },
      mustChangePassword: { type: 'toggle', label: 'Musi zmienić hasło', readOnly: true },
      lastLoginAt: { type: 'datetime', label: 'Ostatnie logowanie', readOnly: true },
      createdAt: { type: 'datetime', label: 'Utworzone', readOnly: true },
    },
    list: { columns: ['name', 'email', 'level', 'disabled', 'lastLoginAt'], sort: 'name' },
    search: ['name', 'email'],
    filters: { level: true, disabled: true },
    access: { read: 'owner', create: false, update: 'owner', delete: false },
    menu: { group: 'System', order: 1000 },
    hooks: {
      beforeSave: async (changes, ctx, record: any) => {
        if (!record) return;
        const demoting = (changes.level !== undefined && changes.level !== 'owner') || changes.disabled === true;
        if (demoting && record.level === 'owner') {
          if (String(record._id) === ctx.actor.id) throw userError('Nie możesz odebrać uprawnień sobie samemu.');
          await ensureOwnerLeft(record._id);
        }
      },
      afterSave: async (record: any, _ctx, info) => {
        if (info.changes.disabled === true || info.changes.level !== undefined) await models().Session.deleteMany({ adminId: record._id });
      },
    },
    actions: {
      invite: {
        label: 'Dodaj konto',
        description: 'Tworzy konto z hasłem tymczasowym. Przekaż je osobie, przy pierwszym logowaniu ustawi własne.',
        global: true,
        level: 'owner',
        input: {
          name: { type: 'text', label: 'Imię i nazwisko', required: true, maxLength: 120 },
          email: { type: 'email', label: 'E-mail', required: true },
          level: { type: 'select', label: 'Uprawnienia', required: true, options: { view: 'Podgląd', edit: 'Edycja', owner: 'Właściciel' } },
        },
        run: async (_record, input, ctx) => {
          const { admin, password } = await auth().createAdmin({ email: input.email, name: input.name, level: input.level });
          ctx.log(`Dodano konto ${admin.email} (${admin.level}).`);
          return { message: `Dodano konto ${admin.email}.`, secret: { label: 'Hasło tymczasowe', value: password } };
        },
      },
      resetPassword: {
        label: 'Nadaj nowe hasło',
        confirm: 'Obecne hasło przestanie działać, a osoba zostanie wylogowana. Kontynuować?',
        level: 'owner',
        run: async (record: any, _input, ctx) => {
          const password = await auth().resetPassword(record._id);
          ctx.log('Nadano hasło tymczasowe.');
          return { message: 'Nadano hasło tymczasowe.', secret: { label: 'Hasło tymczasowe', value: password } };
        },
      },
      logoutEverywhere: {
        label: 'Wyloguj ze wszystkich urządzeń',
        level: 'owner',
        run: async (record: any) => {
          const { deletedCount } = await models().Session.deleteMany({ adminId: record._id });
          return `Zakończono sesje: ${deletedCount ?? 0}.`;
        },
      },
    },
  };
}

export { unauthenticated };
