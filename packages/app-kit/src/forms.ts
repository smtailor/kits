// Formularze SMTailor na stronie aplikacji (`kit.forms`).
//
// Właściciel układa formularze w SMTailor (zakładka „Formularze” strony) i tam czyta zgłoszenia. Strona
// aplikacji pokazuje formularz wyglądem roli „form” z @smtailor/site-blocks, a przeglądarka rozmawia z API
// aplikacji — ten router przekazuje zapytania do SMTailor razem z adresem odwiedzającego:
//
//   GET  /:formId          definicja formularza (pola, napisy)
//   GET  /:formId/token    token z czasem (ochrona przed botami)
//   POST /:formId/submit   zgłoszenie: JSON albo multipart z załącznikami
//
// Aplikacja nie potrzebuje do tego żadnego klucza: SMTailor rozpoznaje ją po SMTAILOR_PROJECT_ID.
import { Readable } from 'node:stream';
import type { Request, Response, Router } from 'express';
import type { Logger } from './types';

export interface KitFormsOptions {
  /** Adres SMTailor; domyślnie SMTAILOR_API_URL. */
  apiUrl?: string;
  /** Identyfikator aplikacji w SMTailor; domyślnie SMTAILOR_PROJECT_ID. */
  projectId?: string;
  fetch?: typeof fetch;
}

export interface FormsRouterOptions {
  /** Express aplikacji; domyślnie ten z `smtailor({ express })`. */
  express?: any;
  /** IP odwiedzającego; domyślnie `req.ip` (ustaw `app.set('trust proxy', 1)` za Coolify/Traefikiem). */
  clientIp?: (req: Request) => string;
}

const FORM_ID = /^[a-f0-9]{24}$/i;
const TIMEOUT_MS = 30_000;
const UNAVAILABLE = { code: 'FORMS_UNAVAILABLE', message: 'Formularz chwilowo nie działa.' };

export class KitForms {
  private warned = false;

  constructor(
    private readonly options: KitFormsOptions,
    private readonly platform: { apiUrl?: string; projectId?: string },
    private readonly express: () => any,
    private readonly logger: Logger,
  ) {}

  private get apiUrl(): string {
    return String(this.options.apiUrl ?? this.platform.apiUrl ?? '').replace(/\/+$/, '');
  }

  private get projectId(): string {
    return String(this.options.projectId ?? this.platform.projectId ?? '');
  }

  /** Czy aplikacja wie, gdzie jest SMTailor i kim w nim jest. */
  get configured(): boolean {
    return Boolean(this.apiUrl && this.projectId);
  }

  /** Router formularzy dla strony aplikacji, np. `app.use('/api/forms', kit.forms.router())`. */
  router(options: FormsRouterOptions = {}): Router {
    const express = options.express ?? this.express();
    const router: Router = express.Router();
    // Adres IPv4 z gniazda IPv6 („::ffff:1.2.3.4”) przekazujemy jako zwykły IPv4.
    const ipOf = options.clientIp ?? ((req: Request) => String(req.ip || '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, ''));

    const forward = async (req: Request, res: Response, suffix: string, method: 'GET' | 'POST') => {
      const formId = String(req.params.formId || '');
      if (!FORM_ID.test(formId)) {
        res.status(404).json({ code: 'FORM_NOT_FOUND', message: 'Nie ma takiego formularza.' });
        return;
      }
      if (!this.configured) {
        // Odwiedzający nie musi wiedzieć o zmiennych; programista widzi przyczynę w logach (raz).
        if (!this.warned) this.logger.warn('[smtailor] formularze: brak SMTAILOR_API_URL albo SMTAILOR_PROJECT_ID — formularze na stronie nie działają.');
        this.warned = true;
        res.status(503).json(UNAVAILABLE);
        return;
      }
      const headers: Record<string, string> = {
        accept: 'application/json',
        'x-forms-client-ip': ipOf(req).slice(0, 100),
        'x-forms-user-agent': String(req.get('user-agent') || '').slice(0, 200),
      };
      const init: RequestInit & { duplex?: 'half' } = { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) };
      if (method === 'POST') {
        const parsed = req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body) && req.readableEnded;
        if (parsed) {
          // Aplikacja ma własne `express.json()` przed routerem — treść jest już odczytana.
          headers['content-type'] = 'application/json';
          init.body = JSON.stringify(req.body);
        } else {
          // JSON albo multipart z załącznikami: treść idzie dalej bez zmian (limity pilnuje SMTailor).
          const type = req.get('content-type');
          if (type) headers['content-type'] = type;
          init.body = Readable.toWeb(req) as unknown as BodyInit;
          init.duplex = 'half';
        }
      }
      try {
        const response = await (this.options.fetch ?? fetch)(`${this.apiUrl}/api/public/forms/app/${encodeURIComponent(this.projectId)}/${formId}${suffix}`, init);
        const text = await response.text();
        let body: unknown;
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
        if (!body || typeof body !== 'object') {
          res.status(502).json(UNAVAILABLE);
          return;
        }
        // Definicję formularza przeglądarka może chwilę pamiętać; token i zgłoszenie — nigdy.
        res.set('Cache-Control', method === 'GET' && !suffix && response.ok ? 'public, max-age=60' : 'no-store');
        res.status(response.status).json(body);
      } catch (error) {
        this.logger.error('[smtailor] formularze:', error);
        if (!res.headersSent) res.status(502).json(UNAVAILABLE);
      }
    };

    router.get('/:formId', (req: Request, res: Response) => void forward(req, res, '', 'GET'));
    router.get('/:formId/token', (req: Request, res: Response) => void forward(req, res, '/token', 'GET'));
    router.post('/:formId/submit', (req: Request, res: Response) => void forward(req, res, '/submit', 'POST'));
    return router;
  }
}
