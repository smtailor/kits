// Przykładowa aplikacja „Flota”: firmy, pojazdy i zgłoszenia serwisowe.
// Dane są wymyślone (generowane w seed.js), bez danych osobowych.
const express = require('express');
const mongoose = require('mongoose');
const { smtailor } = require('@smtailor/app-kit');
const { serveAdmin } = require('@smtailor/admin-kit');

const Company = mongoose.models.Company || mongoose.model('Company', new mongoose.Schema({
  name: { type: String, required: true },
  nip: String,
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: String,
  city: String,
  status: { type: String, enum: ['active', 'blocked'], default: 'active' },
  blockedReason: String,
  validUntil: Date,
  notes: String,
  createdAt: { type: Date, default: Date.now },
}, { collection: 'companies' }));

const Vehicle = mongoose.models.Vehicle || mongoose.model('Vehicle', new mongoose.Schema({
  companyId: { type: String, required: true, index: true },
  make: { type: String, required: true },
  model: String,
  year: String,
  vin: String,
  plate: String,
  kind: { type: String, default: 'van' },
  axles: Number,
  mass: { type: new mongoose.Schema({ tyres: { type: Number, default: 0 }, batteries: { type: Number, default: 0 } }, { _id: false, strict: false }), default: () => ({}) },
  keywords: { type: [String], default: [] },
  photo: String,
  tyreSets: {
    type: [new mongoose.Schema({
      code: { type: String, required: true },
      label: String,
      size: String,
      enabled: { type: Boolean, default: true },
      pressure: Number,
      lastCheck: Date,
      // Dane spoza opisu panelu: zapis z panelu ich nie gubi.
      internal: mongoose.Schema.Types.Mixed,
    }, { _id: false })],
    default: [],
  },
  // Miesięczne koszty (wymyślone) do wykresu.
  costs: { type: [{ at: Date, service: Number, fuel: Number }], default: [] },
  deletedAt: { type: Date, default: null },
}, { collection: 'vehicles' }));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const Request = mongoose.models.ServiceRequest || mongoose.model('ServiceRequest', new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Company', required: true },
  vehicleId: { type: String },
  subject: { type: String, required: true },
  message: String,
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  decidedAt: Date,
  createdAt: { type: Date, default: Date.now },
}, { collection: 'service_requests' }));

function createKit(options = {}) {
  const kit = smtailor({ name: 'Flota (demo)', mongoose, express, site: true, ...options });

  kit.defineResource('companies', {
    model: Company,
    label: { one: 'Firma', many: 'Firmy' },
    title: (c) => c.name,
    fields: {
      name: { type: 'text', label: 'Nazwa', required: true, section: 'Dane firmy' },
      nip: { type: 'text', label: 'NIP', pattern: /^\d{10}$/, patternMessage: 'NIP to 10 cyfr.', section: 'Dane firmy' },
      city: { type: 'text', label: 'Miasto', section: 'Dane firmy' },
      email: { type: 'email', label: 'E-mail', required: true, createOnly: true, section: 'Kontakt' },
      phone: { type: 'phone', label: 'Telefon', section: 'Kontakt' },
      status: { type: 'select', label: 'Status', options: { active: 'Aktywna', blocked: 'Zablokowana' }, readOnly: true, section: 'Konto' },
      blockedReason: { type: 'text', label: 'Powód blokady', readOnly: true, section: 'Konto' },
      validUntil: { type: 'date', label: 'Konto ważne do', section: 'Konto' },
      notes: { type: 'textarea', label: 'Notatki', section: 'Konto' },
      createdAt: { type: 'datetime', label: 'Utworzono', readOnly: true, section: 'Konto' },
    },
    list: { columns: ['name', 'city', 'email', 'status', 'validUntil'], sort: 'name' },
    search: ['name', 'nip', 'email', 'city'],
    filters: { status: true, validUntil: true, city: true },
    actions: {
      block: {
        label: 'Zablokuj',
        danger: true,
        bulk: true,
        input: { reason: { type: 'textarea', label: 'Powód', required: true } },
        visible: (c) => c.status !== 'blocked',
        run: async (company, { reason }, ctx) => {
          company.status = 'blocked';
          company.blockedReason = reason;
          await company.save();
          ctx.log(`Powód: ${reason}`);
          return 'Firma zablokowana.';
        },
      },
      unblock: {
        label: 'Odblokuj',
        visible: (c) => c.status === 'blocked',
        run: async (company) => {
          company.status = 'active';
          company.blockedReason = undefined;
          await company.save();
          return 'Firma odblokowana.';
        },
      },
      extend: {
        label: 'Przedłuż konto',
        input: { days: { type: 'number', label: 'O ile dni', integer: true, min: 1, max: 3650, required: true } },
        run: async (company, { days }) => {
          const base = company.validUntil && company.validUntil > new Date() ? company.validUntil : new Date();
          company.validUntil = new Date(base.getTime() + days * 86400000);
          await company.save();
          return `Konto ważne do ${company.validUntil.toISOString().slice(0, 10)}.`;
        },
      },
    },
  });

  kit.defineResource('vehicles', {
    model: Vehicle,
    label: { one: 'Pojazd', many: 'Pojazdy' },
    softDelete: 'deletedAt',
    title: (v) => [v.make, v.model, v.year && `(${v.year})`].filter(Boolean).join(' '),
    fields: {
      make: { type: 'text', label: 'Marka', required: true },
      model: { type: 'text', label: 'Model' },
      year: { type: 'text', label: 'Rocznik', pattern: /^\d{4}$/, patternMessage: 'Podaj rok, np. 2019.' },
      plate: { type: 'text', label: 'Rejestracja' },
      kind: { type: 'select', label: 'Rodzaj', options: { car: 'Osobowy', van: 'Dostawczy', truck: 'Ciężarowy' } },
      // Liczbę osi widać tylko przy ciężarowym.
      axles: { type: 'number', label: 'Liczba osi', integer: true, min: 2, max: 6, visibleIf: { kind: ['truck'] } },
      vin: { type: 'text', label: 'VIN', sensitive: true },
      companyId: { type: 'ref', resource: 'companies', label: 'Właściciel', required: true },
      'mass.tyres': { type: 'number', label: 'Opony', unit: 'kg', min: 0, section: 'Masy odpadów' },
      'mass.batteries': { type: 'number', label: 'Akumulatory', unit: 'kg', min: 0, section: 'Masy odpadów' },
      photo: { type: 'image', label: 'Zdjęcie', section: 'Wyposażenie' },
      keywords: { type: 'tags', label: 'Słowa kluczowe', help: 'Każde w osobnej linii, np. „chłodnia”.', maxItems: 20, section: 'Wyposażenie' },
      tyreSets: {
        type: 'list',
        label: 'Komplety opon',
        section: 'Wyposażenie',
        itemKey: 'code',
        itemLabel: 'label',
        maxItems: 6,
        fields: {
          code: { type: 'text', label: 'Kod', required: true, pattern: /^[a-z0-9-]+$/, patternMessage: 'Małe litery, cyfry i myślniki.' },
          label: { type: 'text', label: 'Nazwa' },
          size: { type: 'text', label: 'Rozmiar', placeholder: '215/65 R16' },
          pressure: { type: 'number', label: 'Ciśnienie', unit: 'bar', min: 1, max: 9 },
          enabled: { type: 'toggle', label: 'W użyciu', default: true },
          lastCheck: { type: 'datetime', label: 'Ostatnie sprawdzenie', readOnly: true },
        },
      },
    },
    list: { columns: ['make', 'model', 'year', 'plate', 'companyId', 'mass.tyres'], sort: 'make' },
    views: {
      requests: { type: 'related', label: 'Zgłoszenia', resource: 'requests', field: 'vehicleId', columns: ['subject', 'status', 'createdAt'], sort: '-createdAt' },
      costs: {
        type: 'chart',
        label: 'Koszty',
        description: 'Miesięczne koszty serwisu i paliwa (dane wymyślone).',
        format: 'currency',
        data: (vehicle) => ({
          series: [
            { key: 'service', label: 'Serwis' },
            { key: 'fuel', label: 'Paliwo' },
          ],
          points: (vehicle.costs || []).map((c) => ({ at: c.at, values: { service: c.service, fuel: c.fuel } })),
        }),
      },
      summary: {
        type: 'table',
        label: 'Podsumowanie',
        data: (vehicle) => ({
          columns: [
            { key: 'code', label: 'Komplet' },
            { key: 'size', label: 'Rozmiar' },
            { key: 'pressure', label: 'Ciśnienie', format: 'number', unit: 'bar' },
            { key: 'lastCheck', label: 'Sprawdzony', format: 'datetime' },
          ],
          rows: (vehicle.tyreSets || []).map((t) => ({ code: t.code, size: t.size, pressure: t.pressure, lastCheck: t.lastCheck })),
        }),
      },
    },
    search: ['make', 'model', 'plate', 'vin'],
    filters: { companyId: true, 'mass.tyres': true, noVin: { label: 'Bez VIN', where: { vin: { $in: [null, ''] } } } },
    actions: {
      checkTyres: {
        label: 'Sprawdź komplety',
        description: 'Sprawdza po kolei każdy komplet opon (pokaz zadania w tle).',
        background: true,
        visible: (v) => (v.tyreSets || []).length > 0,
        run: async (vehicle, _input, ctx) => {
          const sets = vehicle.tyreSets || [];
          for (let i = 0; i < sets.length; i++) {
            if (await ctx.job?.cancelled()) return `Przerwano po ${i} z ${sets.length}.`;
            await ctx.job?.progress(i, sets.length, `Sprawdzam: ${sets[i].label || sets[i].code}`);
            await sleep(Number(process.env.DEMO_JOB_DELAY ?? 400));
            sets[i].lastCheck = new Date();
          }
          await vehicle.save();
          return `Sprawdzono ${sets.length} ${sets.length === 1 ? 'komplet' : 'komplety'}.`;
        },
      },
      fleetReview: {
        label: 'Przegląd floty',
        global: true,
        background: true,
        input: {
          depth: { type: 'select', label: 'Zakres', options: { quick: 'Szybki', full: 'Pełny' }, required: true, default: 'quick' },
          note: { type: 'text', label: 'Notatka do przeglądu', visibleIf: { depth: ['full'] } },
        },
        run: async (_none, _input, ctx) => {
          const ids = (await Vehicle.find({ deletedAt: null }, { _id: 1 }).lean()).map((v) => v._id);
          for (let i = 0; i < ids.length; i++) {
            if (await ctx.job?.cancelled()) return `Przerwano po ${i} z ${ids.length}.`;
            await ctx.job?.progress(i, ids.length);
            await sleep(Number(process.env.DEMO_JOB_DELAY ?? 400) / 4);
          }
          return `Przejrzano ${ids.length} pojazdów.`;
        },
      },
      transfer: {
        label: 'Przenieś do innej firmy',
        input: { companyId: { type: 'ref', resource: 'companies', label: 'Nowy właściciel', required: true } },
        run: async (vehicle, { companyId }) => {
          vehicle.companyId = String(companyId);
          await vehicle.save();
          return 'Pojazd przeniesiony.';
        },
      },
    },
  });

  kit.defineResource('requests', {
    model: Request,
    label: { one: 'Zgłoszenie', many: 'Zgłoszenia serwisowe' },
    title: (r) => r.subject,
    fields: {
      subject: { type: 'text', label: 'Temat', required: true },
      companyId: { type: 'ref', resource: 'companies', label: 'Firma', required: true },
      vehicleId: { type: 'ref', resource: 'vehicles', label: 'Pojazd' },
      message: { type: 'textarea', label: 'Treść' },
      status: { type: 'select', label: 'Status', options: { pending: 'Oczekuje', approved: 'Przyjęte', rejected: 'Odrzucone' }, readOnly: true },
      decidedAt: { type: 'datetime', label: 'Decyzja', readOnly: true },
      createdAt: { type: 'datetime', label: 'Wysłano', readOnly: true },
    },
    list: { columns: ['subject', 'companyId', 'status', 'createdAt'], sort: '-createdAt' },
    search: ['subject', 'message'],
    filters: { status: true, companyId: true },
    access: { create: false },
    actions: {
      approve: {
        label: 'Przyjmij',
        bulk: true,
        visible: (r) => r.status === 'pending',
        run: async (r) => {
          r.status = 'approved';
          r.decidedAt = new Date();
          await r.save();
          return 'Zgłoszenie przyjęte.';
        },
      },
      reject: {
        label: 'Odrzuć',
        danger: true,
        confirm: 'Firma dostanie informację o odrzuceniu. Kontynuować?',
        visible: (r) => r.status === 'pending',
        run: async (r) => {
          r.status = 'rejected';
          r.decidedAt = new Date();
          await r.save();
          return 'Zgłoszenie odrzucone.';
        },
      },
    },
    menu: { order: 5 },
  });

  kit.defineSettings('company', {
    label: 'Dane operatora',
    description: 'Pokazywane w stopce strony i w wiadomościach do firm.',
    fields: {
      name: { type: 'text', label: 'Nazwa', required: true },
      phone: { type: 'phone', label: 'Telefon' },
      email: { type: 'email', label: 'E-mail kontaktowy' },
      defaultValidityDays: { type: 'number', label: 'Ważność nowego konta', unit: 'dni', integer: true, min: 1, max: 3650 },
      registrationOpen: { type: 'toggle', label: 'Rejestracja otwarta' },
    },
    defaults: { name: 'Flota Demo', defaultValidityDays: 365, registrationOpen: true },
    public: ['name', 'phone', 'email', 'registrationOpen'],
  });

  kit.defineMetric('pending-requests', {
    label: 'Zgłoszenia do decyzji',
    value: () => Request.countDocuments({ status: 'pending' }),
    link: { resource: 'requests', filter: { status: 'pending' } },
    attention: true,
    ttl: 5,
  });
  kit.defineMetric('companies', { label: 'Aktywne firmy', value: () => Company.countDocuments({ status: 'active' }), link: { resource: 'companies', filter: { status: 'active' } }, ttl: 5 });
  kit.defineMetric('tyres', {
    label: 'Opony łącznie',
    unit: 'kg',
    ttl: 5,
    value: async () => (await Vehicle.aggregate([{ $match: { deletedAt: null } }, { $group: { _id: null, sum: { $sum: '$mass.tyres' } } }]))[0]?.sum ?? 0,
  });

  return kit;
}

function createApp(kit = createKit()) {
  const app = express();
  app.set('trust proxy', 1);
  app.use('/smtailor', kit.router());
  app.use('/admin', serveAdmin({ api: '/smtailor', title: 'Flota (demo)' }));
  // Obrazek do pokazu pola „Zdjęcie” (bez zewnętrznych adresów).
  app.get('/demo/van.svg', (_req, res) => {
    res.type('image/svg+xml').send('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100"><rect width="160" height="100" fill="#e0e7ff"/><rect x="18" y="34" width="96" height="40" rx="6" fill="#6366f1"/><path d="M114 44h18l12 14v16h-30z" fill="#818cf8"/><circle cx="44" cy="76" r="10" fill="#1e1b4b"/><circle cx="124" cy="76" r="10" fill="#1e1b4b"/></svg>');
  });
  app.get('/', (_req, res) => res.redirect('/admin/'));
  return { app, kit };
}

module.exports = { createApp, createKit, Company, Vehicle, Request };
