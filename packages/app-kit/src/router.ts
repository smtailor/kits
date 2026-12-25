import type { NextFunction, Request, Response, Router } from 'express';
import { KitError, forbidden, unauthenticated } from './errors';
import type { Kit } from './kit';
import type { Actor, Ctx } from './types';
import { levelRank } from './types';
import { currentEnvironment } from './env';

type Handler = (req: Request, res: Response) => Promise<unknown>;

export function sendError(res: Response, error: unknown) {
  if (error instanceof KitError) {
    res.status(error.status).json({ error: error.toJSON() });
    return;
  }
  const err = error as { type?: string; status?: number };
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'BAD_JSON', message: 'Niepoprawne dane (JSON).' } });
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Za duże dane.' } });
    return;
  }
  console.error('[smtailor] błąd serwera:', error);
  res.status(500).json({ error: { code: 'SERVER', message: 'Błąd serwera. Spróbuj ponownie.' } });
}

export function buildRouter(kit: Kit): Router {
  const express = kit.express;
  const router = express.Router();
  const internals = kit.internals();

  const wrap = (fn: Handler) => (req: Request, res: Response) => {
    fn(req, res).then(
      (result) => {
        if (!res.headersSent) res.json(result ?? { ok: true });
      },
      (error) => sendError(res, error),
    );
  };

  // Powiadomienia ze sklepu SMTailor: podpisane przez platformę (bez nagłówka panelu), treść surowa —
  // jej suma jest w podpisie, więc parsujemy ją dopiero po sprawdzeniu.
  if (internals.shop && internals.passes) {
    const shop = internals.shop;
    router.post('/shop/events', express.raw({ type: () => true, limit: '512kb' }), (req: Request, res: Response) => {
      res.set('Cache-Control', 'no-store');
      shop.receive(req).then(
        (result) => res.json(result),
        (error) => sendError(res, error),
      );
    });
  }

  router.use((req: Request, res: Response, next: NextFunction) => {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    // Ochrona przed CSRF: przeglądarka z obcej strony nie wyśle własnego nagłówka bez zgody CORS.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-smtailor-admin') !== '1') {
      res.status(403).json({ error: { code: 'CSRF', message: 'Brak nagłówka X-Smtailor-Admin.' } });
      return;
    }
    next();
  });
  // Szkic strony z wersjami językowymi bywa większy niż 1 MB (granica treści: 2 MB, sprawdza ją `checkSiteContent`).
  router.use(express.json({ limit: '3mb' }));

  const actorOf = async (req: Request): Promise<Actor> => {
    const custom = internals.options.authenticate ? await internals.options.authenticate(req) : null;
    if (custom) return custom;
    // Zapytanie z przepustką SMTailor: bez powrotu do ciasteczka panelu, gdy przepustka jest zła.
    const authorization = req.get('authorization');
    if (authorization && /^bearer\s/i.test(authorization)) {
      if (!internals.passes) throw new KitError(401, 'SMTAILOR_DISABLED', 'Ta aplikacja nie jest połączona z SMTailor.');
      return internals.passes.verify(authorization.replace(/^bearer\s+/i, '').trim(), { method: req.method, path: req.path });
    }
    const actor = internals.auth ? await internals.auth.authenticate(req) : null;
    if (!actor) throw unauthenticated();
    return actor;
  };

  const ctxOf = async (req: Request): Promise<Ctx> => {
    const actor = await actorOf(req);
    if (actor.mustChangePassword) throw new KitError(403, 'PASSWORD_CHANGE_REQUIRED', 'Ustaw własne hasło, żeby korzystać z panelu.');
    return kit.context(actor, req);
  };

  // Publiczne
  router.get('/capabilities', wrap(async () => kit.capabilities()));
  router.get('/public/settings', wrap(async () => internals.settings.publicValues()));

  // Strona (site-kit): treść opublikowana dla frontu na innej domenie — publiczna, bez ciasteczek.
  if (internals.site) {
    const site = internals.site;
    router.get(
      '/site',
      wrap(async (_req, res) => {
        res.set('Access-Control-Allow-Origin', '*');
        res.set('Cache-Control', 'no-cache');
        res.set('Cross-Origin-Resource-Policy', 'cross-origin');
        return site.publicContent();
      }),
    );
    // Rekordy podstron z `:fragmentem` (produkty, wpisy) dla serwera strony: mapa strony i nagłówki HTML.
    router.get(
      '/site/records',
      wrap(async (_req, res) => {
        res.set('Access-Control-Allow-Origin', '*');
        res.set('Cache-Control', 'no-cache');
        res.set('Cross-Origin-Resource-Policy', 'cross-origin');
        return site.publicRecords();
      }),
    );
    router.get('/admin/_site', wrap(async (req) => site.state(await ctxOf(req))));
    router.put('/admin/_site/draft', wrap(async (req) => site.saveDraft(req.body, await ctxOf(req))));
    router.post('/admin/_site/publish', wrap(async (req) => site.publish(await ctxOf(req))));
    router.post('/admin/_site/discard', wrap(async (req) => site.discard(await ctxOf(req))));
  }

  // Zmienne projektu: nazwy i opisy (bez wartości) do formularza w SMTailor.
  router.get(
    '/env',
    wrap(async (req) => {
      const ctx = await ctxOf(req);
      if (ctx.actor.via !== 'smtailor' && levelRank(ctx.level) < levelRank('owner')) throw forbidden('Opis zmiennych widzi właściciel.');
      return { environment: currentEnvironment(), items: kit.envDescription() };
    }),
  );

  // Logowanie
  router.post(
    '/auth/login',
    wrap(async (req, res) => {
      if (!internals.auth) throw forbidden('Logowanie kontami panelu jest wyłączone.');
      const actor = await internals.auth.login(req, res, req.body);
      return { actor };
    }),
  );
  router.post(
    '/auth/logout',
    wrap(async (req, res) => {
      if (internals.auth) await internals.auth.logout(req, res);
      return { ok: true };
    }),
  );
  router.get('/auth/me', wrap(async (req) => ({ actor: await actorOf(req), app: { name: internals.options.name ?? 'Aplikacja' } })));
  router.post(
    '/auth/password',
    wrap(async (req) => {
      if (!internals.auth) throw forbidden('Hasło zmienia się w SMTailor.');
      const actor = await actorOf(req);
      await internals.auth.changePassword(actor, req.body, req);
      return { ok: true };
    }),
  );

  // Panel
  router.get('/admin/_manifest', wrap(async (req) => kit.manifest(await ctxOf(req))));
  router.get('/admin/_metrics', wrap(async (req) => ({ items: await internals.metrics.list(await ctxOf(req)) })));
  router.get('/admin/_settings', wrap(async (req) => ({ items: await internals.settings.list(await ctxOf(req)) })));
  router.patch('/admin/_settings/:group', wrap(async (req) => ({ item: await internals.settings.update(req.params.group, req.body, await ctxOf(req)) })));
  router.get(
    '/admin/_audit',
    wrap(async (req) => {
      const ctx = await ctxOf(req);
      const params = new URLSearchParams(req.originalUrl.split('?')[1] || '');
      const resource = params.get('resource') || undefined;
      const recordId = params.get('recordId') || undefined;
      if (resource && !resource.startsWith('_')) internals.service.resource(resource, ctx);
      else if (levelRank(ctx.level) < levelRank('edit')) throw forbidden('Dziennik zmian jest dostępny od poziomu „edycja”.');
      const page = Math.max(1, Number(params.get('page')) || 1);
      const pageSize = Math.min(100, Math.max(1, Number(params.get('pageSize')) || 50));
      return internals.audit.list({ resource, recordId, page, pageSize });
    }),
  );

  // Akcje w tle: postęp jednego zadania, zadania zasobu, prośba o przerwanie.
  router.get('/admin/_jobs/:id', wrap(async (req) => internals.service.job(req.params.id, await ctxOf(req))));
  router.post('/admin/_jobs/:id/cancel', wrap(async (req) => internals.service.cancelJob(req.params.id, await ctxOf(req))));
  router.get('/admin/:resource/_jobs', wrap(async (req) => internals.service.jobList(req.params.resource, req.originalUrl, await ctxOf(req))));

  router.get('/admin/:resource', wrap(async (req) => internals.service.list(req.params.resource, req.originalUrl, await ctxOf(req))));
  router.post('/admin/:resource', wrap(async (req) => internals.service.create(req.params.resource, req.body, await ctxOf(req))));
  // Podpowiedzi na żywo w formularzu rekordu (szkic → teksty pod polami).
  router.post('/admin/:resource/_hints', wrap(async (req) => internals.service.hints(req.params.resource, req.body, await ctxOf(req))));
  router.get('/admin/:resource/_lookup', wrap(async (req) => internals.service.lookup(req.params.resource, req.originalUrl, await ctxOf(req))));
  router.post(
    '/admin/:resource/_actions/:action',
    wrap(async (req) => internals.service.runCollectionAction(req.params.resource, req.params.action, req.body, await ctxOf(req))),
  );
  router.get('/admin/:resource/:id', wrap(async (req) => internals.service.get(req.params.resource, req.params.id, await ctxOf(req))));
  router.get(
    '/admin/:resource/:id/views/:view',
    wrap(async (req) => internals.service.view(req.params.resource, req.params.id, req.params.view, await ctxOf(req))),
  );
  router.patch('/admin/:resource/:id', wrap(async (req) => internals.service.update(req.params.resource, req.params.id, req.body, await ctxOf(req))));
  router.delete('/admin/:resource/:id', wrap(async (req) => internals.service.remove(req.params.resource, req.params.id, await ctxOf(req))));
  router.post(
    '/admin/:resource/:id/actions/:action',
    wrap(async (req) => internals.service.runRecordAction(req.params.resource, req.params.id, req.params.action, req.body, await ctxOf(req))),
  );

  router.use((req: Request, res: Response) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: `Nie ma takiego adresu: ${req.method} ${req.path}` } });
  });
  router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => sendError(res, error));

  return router;
}
