import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buttonStyle, defineScreen, defineSection, defineSite, defineTheme, field, fill, KIT_VERSION, languageContent, lines, originAllowed, paragraphs, safeHref, SiteDefinitionError, sliceContent } from '../src/index.js';

const Text = () => null;

const text = defineSection({
  type: 'text',
  label: 'Tekst',
  fields: {
    title: field.text('Tytuł', { default: 'Witaj' }),
    body: field.textarea('Treść', { default: 'A\n\nB' }),
    tone: field.select('Tło', [['plain', 'Zwykłe'], ['soft', 'Delikatne']], { group: 'layout' }),
    button: field.link('Przycisk', { default: { label: 'Kontakt', href: '/kontakt' } }),
    files: field.list('Pliki', {
      itemLabel: 'Plik',
      titleKey: 'name',
      fields: { name: field.text('Nazwa', { default: 'Plik' }), url: field.href('Adres') },
      default: [{ name: 'Umowa', url: '/umowa.pdf' }],
    }),
  },
  render: Text,
});

const login = defineScreen({ type: 'login', label: 'Logowanie', fields: { title: field.text('Tytuł', { default: 'Witaj ponownie' }), remember: field.toggle('Pokaż „Zapamiętaj mnie”', { default: true }) } });

const theme = defineTheme({
  fields: { accent: field.color('Kolor główny', { default: '#222222' }), logo: field.image('Logo', { default: { url: '/logo.png', alt: 'Logo' } }) },
  css: (v) => ({ '--accent': v.accent, '--bad': 'red;}', nope: 'x', '--empty': '' }),
});

const site = defineSite({
  name: 'Test',
  theme,
  sections: [text],
  screens: [login],
  pages: [
    { id: 'start', path: '/', title: 'Start', sections: [{ type: 'text' }, { type: 'text', data: { title: 'Drugi' } }] },
    { id: 'login', path: '/login', title: 'Logowanie', screen: 'login' },
    { id: 'record', path: '/rekord/:id', title: 'Rekord', screen: 'login', previewPath: '/rekord/1' },
  ],
});

test('wersja w kodzie zgadza się z package.json', () => {
  assert.equal(KIT_VERSION, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
});

test('treść domyślna z pól i z sekcji strony', () => {
  const content = site.resolve(null);
  assert.equal(content.theme.accent, '#222222');
  assert.deepEqual(content.theme.logo, { url: '/logo.png', alt: 'Logo' });
  assert.equal(content.screens.login.title, 'Witaj ponownie');
  assert.equal(content.screens.login.remember, true);
  const sections = content.pages.start.sections;
  assert.deepEqual(sections.map((s) => s.id), ['text-1', 'text-2']);
  assert.equal(sections[1].data.title, 'Drugi');
  assert.equal(sections[0].data.tone, 'plain');
  assert.deepEqual(sections[0].data.files, [{ id: 'i1', name: 'Umowa', url: '/umowa.pdf' }]);
  assert.equal(content.pages.login, undefined);
});

test('zapisana treść: typy pól, bezpieczne adresy, nieznane sekcje pominięte', () => {
  const content = site.resolve({
    theme: { accent: 'red', logo: { url: 'javascript:alert(1)', alt: 'x' } },
    screens: { login: { title: 'Zaloguj', remember: 'tak', extra: 1 } },
    pages: {
      start: {
        sections: [
          { id: 'a', type: 'text', data: { title: 5, tone: 'soft', button: { label: 'Idź', href: 'javascript:alert(1)', bg: '#FF0000' }, files: [{ id: 'f', name: 'X', url: 'https://example.com/x.pdf' }, { id: 'f', name: 'Y' }] } },
          { id: 'a', type: 'text', hidden: true },
          { id: 'b', type: 'unknown' },
          'zły wpis',
        ],
      },
    },
  });
  assert.equal(content.theme.accent, '');
  assert.equal(content.theme.logo.url, '');
  assert.equal(content.screens.login.title, 'Zaloguj');
  assert.equal(content.screens.login.remember, true);
  assert.equal('extra' in content.screens.login, false);
  const [first, second] = content.pages.start.sections;
  assert.equal(content.pages.start.sections.length, 2);
  assert.equal(first.data.title, 'Witaj');
  assert.equal(first.data.tone, 'soft');
  assert.deepEqual(first.data.button, { label: 'Idź', href: '', bg: '#ff0000' });
  assert.deepEqual(first.data.files.map((f: any) => f.id), ['f', 'fx']);
  assert.equal(first.data.files[1].url, '');
  assert.equal(second.id, 'ax');
  assert.equal(second.hidden, true);
});

test('pusta lista sekcji zostaje pusta (klient usunął wszystkie)', () => {
  assert.deepEqual(site.resolve({ pages: { start: { sections: [] } } }).pages.start.sections, []);
});

test('opis dla SMTailor', () => {
  const manifest = site.manifest();
  assert.equal(manifest.contract, 'smtailor.site/1');
  assert.equal(manifest.sections[0].fields.find((f) => f.key === 'files')?.itemDefaults?.name, 'Plik');
  assert.equal(manifest.sections[0].fields.find((f) => f.key === 'tone')?.group, 'layout');
  assert.deepEqual(manifest.pages.map((p) => [p.id, p.kind, p.previewPath]), [
    ['start', 'sections', '/'],
    ['login', 'screen', '/login'],
    ['record', 'screen', '/rekord/1'],
  ]);
  assert.equal(manifest.pages[0].sections?.length, 2);
  assert.deepEqual(manifest.screens[0].defaults, { title: 'Witaj ponownie', remember: true });
  assert.doesNotThrow(() => JSON.stringify(manifest));
});

test('ustawienia strony: stałe pola w opisie, wartości na start, nagłówek dokumentu', () => {
  const manifest = site.manifest();
  assert.deepEqual(manifest.settings?.fields.map((f) => [f.key, f.type]), [
    ['title', 'text'],
    ['description', 'textarea'],
    ['favicon', 'image'],
    ['socialImage', 'image'],
    ['indexing', 'toggle'],
    ['googleVerification', 'text'],
  ]);
  const blank = { title: 'Test', description: '', favicon: { url: '', alt: '' }, socialImage: { url: '', alt: '' }, indexing: true, googleVerification: '' };
  assert.deepEqual(manifest.settings?.defaults, blank);
  assert.deepEqual(site.resolve(null).settings, blank);

  // Bez ustawień: nazwa strony, bez opisu i bez własnej ikony (zostaje wbudowana w aplikację).
  assert.deepEqual(site.head(null), { title: 'Test', description: '', icon: '', image: '', indexing: true, googleVerification: '' });
  const settings = site.resolve({ settings: { title: '  Sklep   z komputerami ', description: 'Komputery\nz gwarancją.', favicon: { url: 'https://cdn.example.com/ikona.png', alt: '' }, obce: 1 } }).settings;
  assert.deepEqual(Object.keys(settings), ['title', 'description', 'favicon', 'socialImage', 'indexing', 'googleVerification']);
  assert.deepEqual(site.head(settings), { title: 'Sklep z komputerami', description: 'Komputery z gwarancją.', icon: 'https://cdn.example.com/ikona.png', image: '', indexing: true, googleVerification: '' });
  assert.equal(site.head(settings, ' Koszyk ').title, 'Koszyk · Sklep z komputerami');
  assert.equal(site.head(settings, 'Sklep z komputerami').title, 'Sklep z komputerami');
  // Wyczyszczony tytuł wraca do nazwy strony; adres ikony inny niż http(s) albo ścieżka jest odrzucany.
  assert.equal(site.head({ title: '', favicon: { url: 'javascript:alert(1)' } }).title, 'Test');
  assert.equal(site.head({ favicon: { url: 'javascript:alert(1)' } }).icon, '');

  const own = defineSite({ name: 'Własne', settings: { title: 'Tytuł na start', description: 'Opis na start' }, screens: [login], pages: [{ id: 'login', path: '/', title: 'Logowanie', screen: 'login' }] });
  assert.deepEqual(own.head(null), { title: 'Tytuł na start', description: 'Opis na start', icon: '', image: '', indexing: true, googleVerification: '' });

  // settings: false — aplikacja sama pilnuje tytułu i ikony; bloku nie ma w opisie ani w treści.
  const off = defineSite({ name: 'Bez', settings: false, screens: [login], pages: [{ id: 'login', path: '/', title: 'Logowanie', screen: 'login' }] });
  assert.equal(off.manifest().settings, undefined);
  assert.deepEqual(off.resolve({ settings: { title: 'X' } }).settings, {});
  assert.throws(() => defineSite({ name: 'Zły', settings: 'tak' as any, screens: [login], pages: [{ id: 'login', path: '/', title: 'Logowanie', screen: 'login' }] }), /settings: podaj/);
});

test('strona dla adresu', () => {
  assert.equal(site.pageForPath('/')?.id, 'start');
  assert.equal(site.pageForPath('/login/')?.id, 'login');
  assert.equal(site.pageForPath('/login?x=1')?.id, 'login');
  assert.equal(site.pageForPath('/rekord/abc')?.id, 'record');
  assert.equal(site.pageForPath('/inne'), undefined);
});

test('zmienne CSS bez wstrzyknięć', () => {
  assert.deepEqual(site.css(site.resolve(null).theme), { '--accent': '#222222', '--bad': 'red' });
});

test('błędy opisu strony są zebrane', () => {
  assert.throws(
    () =>
      defineSite({
        name: '',
        sections: [defineSection({ type: 'Zła', label: '', fields: {}, render: Text }), { ...text, fields: { '1x': field.text('A'), s: field.select('B', ['a'], { default: 'z' }) } }],
        screens: [],
        pages: [
          { id: 'a', path: 'bez-ukosnika', title: 'A', sections: [{ type: 'brak' }] },
          { id: 'b', path: '/b', title: 'B', screen: 'brak' },
          { id: 'c', path: '/c/:id', title: 'C', sections: [] },
        ],
      }),
    (error: unknown) => {
      assert.ok(error instanceof SiteDefinitionError);
      const text = error.problems.join('\n');
      for (const part of ['name:', 'sections.Zła', 'sections.text.1x', 'sections.text.s: wartości domyślnej', 'pages.a: path', 'pages.a: nie ma sekcji „brak”', 'pages.b: nie ma ekranu', 'pages.c: adres z :fragmentem']) {
        assert.ok(text.includes(part), `brak problemu: ${part}\n${text}`);
      }
      return true;
    },
  );
});

test('adresy edytora do podglądu', () => {
  const patterns = ['https://smtailor.com', 'https://*.smtailor.com', 'http://localhost:*'];
  assert.ok(originAllowed('https://smtailor.com', patterns));
  assert.ok(originAllowed('https://app.smtailor.com', patterns));
  assert.ok(originAllowed('http://localhost:8081', patterns));
  assert.ok(!originAllowed('https://smtailor.com.evil.pl', patterns));
  assert.ok(!originAllowed('https://evilsmtailor.com', patterns));
  assert.ok(!originAllowed('http://smtailor.com', patterns));
  assert.ok(!originAllowed('null', patterns));
});

test('pomocnicze: fill, paragraphs, lines, safeHref', () => {
  assert.equal(fill('Dzień dobry, {name}{x}!', { name: 'Anna' }), 'Dzień dobry, Anna!');
  assert.deepEqual(paragraphs('A\n\n  \nB\nC\n\n'), ['A', 'B\nC']);
  assert.deepEqual(lines(' a \n\nb'), ['a', 'b']);
  assert.deepEqual(buttonStyle({ bg: '#2457F5', fg: '#ffffff' }), { backgroundColor: '#2457f5', borderColor: '#2457f5', color: '#ffffff' });
  assert.deepEqual(buttonStyle({ fg: '#000000' }), { color: '#000000' });
  assert.equal(buttonStyle({ bg: 'red; position: fixed' }), undefined, 'tylko kolory #rrggbb');
  assert.equal(buttonStyle(null), undefined);
  assert.equal(safeHref('//evil.pl'), '');
  assert.equal(safeHref('mailto:a@b.pl'), 'mailto:a@b.pl');
  assert.equal(safeHref(' /kontakt '), '/kontakt');
});

test('kolory sekcji: role z wyglądu, czyste wartości, zmienne CSS sekcji', () => {
  const colorful = defineSite({
    name: 'Kolory',
    theme: defineTheme({
      fields: {
        bg: field.color('Tło', { default: '#ffffff' }),
        ink: field.color('Tekst', { default: '#111111' }),
        button: field.color('Przyciski'),
        logo: field.image('Logo'),
      },
      css: (v) => ({ '--bg': v.bg, '--ink': v.ink, '--button': v.button, '--button-text': v.button ? '#ffffff' : '' }),
      sectionColors: { background: 'bg', text: 'ink', accent: 'button' },
    }),
    sections: [text, defineSection({ type: 'map', label: 'Mapa', colors: false, fields: {}, render: Text })],
    pages: [{ id: 'start', path: '/', title: 'Start', sections: [{ type: 'text' }, { type: 'map' }] }],
  });
  const manifest = colorful.manifest();
  assert.deepEqual(manifest.theme.sectionColors, { background: 'bg', text: 'ink', accent: 'button' });
  assert.deepEqual(manifest.sections.map((s) => [s.type, s.colors]), [['text', true], ['map', false]]);
  // Bez kolorów sekcji w wyglądzie żadna sekcja ich nie ma.
  assert.equal(site.manifest().theme.sectionColors, undefined);
  assert.equal(site.manifest().sections[0].colors, false);

  const resolved = colorful.resolve({
    pages: {
      start: {
        sections: [
          { id: 'a', type: 'text', style: { colors: { background: '#000000', accent: 'red', surface: '#123456', text: '#FAFAFA' } } },
          { id: 'b', type: 'map', style: { colors: { background: '#000000' } } },
          { id: 'c', type: 'text', style: { colors: {} } },
        ],
      },
    },
  });
  const [a, b, c] = resolved.pages.start.sections;
  // Tylko #RRGGBB i tylko role z wyglądu; sekcja bez kolorów i pusty styl — bez stylu.
  assert.deepEqual(a.style, { colors: { background: '#000000', text: '#fafafa' } });
  assert.equal(b.style, undefined);
  assert.equal(c.style, undefined);

  const look = colorful.sectionCss(resolved.theme, { colors: { accent: '#ff0000', background: '#000000' } });
  assert.deepEqual(look.colors, { background: '#000000', accent: '#ff0000' });
  assert.deepEqual(look.vars, { '--bg': '#000000', '--button': '#ff0000', '--button-text': '#ffffff' });
  assert.deepEqual(colorful.sectionCss(resolved.theme, undefined), { vars: {}, colors: {} });

  assert.throws(
    () => defineSite({ name: 'Zła', theme: { fields: { logo: field.image('Logo') }, sectionColors: { background: 'logo', glow: 'logo' } as any }, pages: [{ id: 'a', path: '/', title: 'A', sections: [] }] }),
    (error: SiteDefinitionError) =>
      error.problems.some((p) => p.includes('sectionColors.background')) && error.problems.some((p) => p.includes('sectionColors.glow')),
  );
});

test('kolory ekranów i własna mapa ról elementu', () => {
  const theme = defineTheme({
    fields: {
      bg: field.color('Tło', { default: '#ffffff' }),
      ink: field.color('Tekst', { default: '#111111' }),
      button: field.color('Przyciski', { default: '#222222' }),
      menu: field.color('Menu', { default: '#333333' }),
    },
    css: (v) => ({ '--bg': v.bg, '--ink': v.ink, '--button': v.button, '--menu': v.menu }),
    sectionColors: { background: 'bg', text: 'ink', accent: 'button' },
  });
  const colorful = defineSite({
    name: 'Ekrany',
    theme,
    sections: [text, defineSection({ type: 'promo', label: 'Promo', colors: { accent: 'menu' }, fields: {}, render: Text })],
    screens: [
      defineScreen({ type: 'layout', label: 'Menu', colors: { accent: 'menu' }, fields: {} }),
      defineScreen({ type: 'login', label: 'Logowanie', fields: {} }),
      defineScreen({ type: 'raw', label: 'Surowy', colors: false, fields: {} }),
    ],
    pages: [{ id: 'start', path: '/', title: 'Start', sections: [{ type: 'text' }] }],
  });
  const manifest = colorful.manifest();
  assert.deepEqual(
    manifest.screens.map((s) => [s.type, s.colors, s.colorFields]),
    [
      ['layout', true, { accent: 'menu' }],
      ['login', true, undefined],
      ['raw', false, undefined],
    ],
  );
  assert.deepEqual(manifest.sections.find((s) => s.type === 'promo')?.colorFields, { accent: 'menu' });
  assert.equal(manifest.sections.find((s) => s.type === 'text')?.colorFields, undefined);

  const resolved = colorful.resolve({
    screenStyles: {
      layout: { colors: { accent: '#FF0000', glow: '#000000' } },
      raw: { colors: { background: '#000000' } },
      login: { colors: { background: 'black' } },
      brak: { colors: { background: '#000000' } },
    },
  } as any);
  // Tylko ekrany z kolorami, tylko #RRGGBB i tylko znane role.
  assert.deepEqual(resolved.screenStyles, { layout: { colors: { accent: '#ff0000' } } });
  assert.deepEqual(colorful.resolve(null).screenStyles, {});

  // Akcent menu zmienia pole „menu”, nie „button”.
  assert.deepEqual(colorful.screenCss(resolved.theme, 'layout', resolved.screenStyles.layout), { vars: { '--menu': '#ff0000' }, colors: { accent: '#ff0000' } });
  assert.deepEqual(colorful.screenCss(resolved.theme, 'login', { colors: { accent: '#ff0000' } }).vars, { '--button': '#ff0000' });
  assert.deepEqual(colorful.screenCss(resolved.theme, 'raw', { colors: { accent: '#ff0000' } }), { vars: {}, colors: {} });
  assert.deepEqual(colorful.sectionCss(resolved.theme, { colors: { accent: '#ff0000' } }, 'promo').vars, { '--menu': '#ff0000' });
  assert.deepEqual(colorful.sectionCss(resolved.theme, { colors: { accent: '#ff0000' } }).vars, { '--button': '#ff0000' });

  // Ekran z własną mapą ma kolory także wtedy, gdy wygląd nie ma sectionColors.
  const own = defineSite({
    name: 'Bez kolorów sekcji',
    theme: { fields: theme.fields, css: theme.css },
    screens: [defineScreen({ type: 'layout', label: 'Menu', colors: { accent: 'menu' }, fields: {} }), defineScreen({ type: 'login', label: 'Logowanie', fields: {} })],
    pages: [{ id: 'login', path: '/login', title: 'Logowanie', screen: 'login' }],
  });
  assert.deepEqual(own.manifest().screens.map((s) => [s.type, s.colors]), [['layout', true], ['login', false]]);

  assert.throws(
    () =>
      defineSite({
        name: 'Zła',
        theme,
        screens: [defineScreen({ type: 'layout', label: 'Menu', colors: { accent: 'brak', glow: 'menu' } as any, fields: {} })],
        pages: [{ id: 'a', path: '/', title: 'A', screen: 'layout' }],
      }),
    (error: SiteDefinitionError) => error.problems.some((p) => p.includes('screens.layout.colors.accent')) && error.problems.some((p) => p.includes('screens.layout.colors.glow')),
  );
});

test('klucze elementów podglądu', async () => {
  const { targetKey, parseTargetKey } = await import('../src/index.js');
  assert.equal(targetKey({ kind: 'section', page: 'start', id: 'text-1' }), 'section:start:text-1');
  assert.equal(targetKey({ kind: 'screen', screen: 'layout' }), 'screen:layout');
  assert.deepEqual(parseTargetKey('section:start:text-1'), { kind: 'section', page: 'start', id: 'text-1' });
  assert.deepEqual(parseTargetKey('screen:layout'), { kind: 'screen', screen: 'layout' });
  assert.equal(parseTargetKey('section:start'), null);
  assert.equal(parseTargetKey(''), null);
});

// ── 0.9: wersje językowe, tytuł i opis podstrony, wycinek treści ────────────────────────────────────────────

const LANGS = [
  { code: 'pl', label: 'Polski', path: '/pl' },
  { code: 'en', label: 'English', path: '/en' },
];
const langHero = defineSection({ type: 'hero', label: 'Nagłówek', fields: { title: field.text('Tytuł', { default: 'Tytuł' }) }, render: () => null });
const langMenu = defineScreen({ type: 'menu', label: 'Menu', global: true, fields: { start: field.text('Start', { default: 'Start' }) } });
const langSite = (language: 'pl' | 'en') =>
  defineSite({
    name: 'Języki',
    languages: LANGS,
    language,
    sections: [langHero],
    screens: [langMenu],
    pages: [
      {
        id: 'home',
        path: `/${language}`,
        title: language === 'pl' ? 'Strona główna' : 'Home',
        sections: [{ type: 'hero', data: { title: language === 'pl' ? 'Dzień dobry' : 'Hello' } }],
        meta: { title: language === 'pl' ? 'Języki — strona główna' : 'Languages — home', description: language === 'pl' ? 'Opis po polsku' : 'English description' },
        alternates: language === 'pl' ? { en: '/en' } : { pl: '/pl' },
      },
    ],
  });

test('wersje językowe: opis ma język, listę języków i adresy podstron w innych językach', () => {
  const manifest = langSite('pl').manifest();
  assert.equal(manifest.language, 'pl');
  assert.deepEqual(manifest.languages, LANGS);
  assert.deepEqual(manifest.pages[0].alternates, { en: '/en' });
  assert.deepEqual(manifest.pages[0].meta, { title: 'Języki — strona główna', description: 'Opis po polsku' });
  assert.equal(langSite('en').language, 'en');
  // Strona w jednym języku nie ma tych pól.
  const plain = defineSite({ name: 'Jedna', sections: [langHero], pages: [{ id: 'home', path: '/', title: 'Start', sections: [{ type: 'hero' }] }] });
  assert.equal(plain.language, null);
  assert.equal(plain.manifest().language, undefined);
  assert.equal(plain.manifest().languages, undefined);
});

test('wersje językowe: treść każdego języka osobno, wygląd i ustawienia wspólne', () => {
  const content = {
    settings: { title: 'Wspólny tytuł' },
    // Treść zapisana „po staremu” (bez języków) nie dotyczy strony z językami.
    pages: { home: { sections: [{ id: 'hero-1', type: 'hero', data: { title: 'Stara treść' } }] } },
    languages: {
      pl: { pages: { home: { sections: [{ id: 'hero-1', type: 'hero', data: { title: 'Zmienione po polsku' } }] } }, screens: { menu: { start: 'Początek' } } },
    },
  };
  const pl = langSite('pl').resolve(content);
  assert.equal(pl.pages.home.sections[0].data.title, 'Zmienione po polsku');
  assert.equal(pl.screens.menu.start, 'Początek');
  assert.equal(pl.settings.title, 'Wspólny tytuł');
  const en = langSite('en').resolve(content);
  assert.equal(en.pages.home.sections[0].data.title, 'Hello');
  assert.equal(en.screens.menu.start, 'Start');
  assert.equal(en.settings.title, 'Wspólny tytuł');
});

test('wersje językowe: błędy w opisie', () => {
  const base = { name: 'Błędy', sections: [langHero], pages: [{ id: 'home', path: '/', title: 'Start', sections: [{ type: 'hero' }] }] };
  assert.throws(() => defineSite({ ...base, languages: LANGS }), /language: podaj język tego opisu/);
  assert.throws(() => defineSite({ ...base, languages: LANGS, language: 'de' }), /nie ma języka „de”/);
  assert.throws(() => defineSite({ ...base, language: 'pl' }), /język ma sens tylko razem z languages/);
  assert.throws(() => defineSite({ ...base, languages: [{ code: 'PL', label: 'Polski', path: '/pl' }], language: 'PL' }), /kodem języka/);
  assert.throws(
    () => defineSite({ ...base, languages: LANGS, language: 'pl', pages: [{ ...base.pages[0], alternates: { de: '/de' } }] }),
    /alternates\.de: nie ma takiego języka/,
  );
  assert.throws(() => defineSite({ ...base, settings: false, pages: [{ ...base.pages[0], meta: { title: 'X' } }] }), /settings: false sama pilnuje tytułów/);
});

test('tytuł i opis podstrony: wartości na start, zmiana w SMTailor, pierwszeństwo przed ustawieniami strony', () => {
  const site = langSite('pl');
  const start = site.resolve(null);
  assert.deepEqual(start.pageMeta.home, { title: 'Języki — strona główna', description: 'Opis po polsku' });
  assert.deepEqual(site.pageHead(start, 'home'), { title: 'Języki — strona główna', description: 'Opis po polsku', icon: '', image: '', indexing: true, googleVerification: '' });
  // Tytuł podany wprost (np. nazwa produktu) wygrywa z tytułem podstrony i dostaje nazwę strony.
  assert.equal(site.pageHead(start, 'home', 'Koszyk').title, 'Koszyk · Języki');
  // Nieznana podstrona: ustawienia strony.
  assert.equal(site.pageHead(start, 'brak').title, 'Języki');
  const changed = site.resolve({
    settings: { title: 'Sklep', description: 'Opis strony', favicon: { url: 'https://cdn.example.com/i.png', alt: '' } },
    languages: { pl: { pageMeta: { home: { title: '  Nowy   tytuł ', description: '' } } } },
  });
  // Pusty opis podstrony to świadomy wybór: bierze opis strony.
  assert.deepEqual(site.pageHead(changed, 'home'), { title: 'Nowy tytuł', description: 'Opis strony', icon: 'https://cdn.example.com/i.png', image: '', indexing: true, googleVerification: '' });
  // Wartość z kodu przechodzi co do znaku (długi opis, twarda spacja); z edytora — bez łamań linii i podwójnych spacji.
  const long = `Opis\u00a0z twardą spacją ${'x'.repeat(600)}`;
  const exact = defineSite({ name: 'Dokładna', sections: [langHero], pages: [{ id: 'home', path: '/', title: 'Start', sections: [{ type: 'hero' }], meta: { title: 'Tytuł  z kodu', description: long } }] });
  assert.deepEqual(exact.resolve(null).pageMeta.home, { title: 'Tytuł  z kodu', description: long });
  assert.equal(exact.resolve({ pageMeta: { home: { description: 'Z\u00a0edytora\n  dwie   linie' } } }).pageMeta.home.description, 'Z\u00a0edytora dwie linie');
  // Strona bez opisów podstron: tytuł z ustawień.
  const plain = defineSite({ name: 'Jedna', sections: [langHero], pages: [{ id: 'home', path: '/', title: 'Start', sections: [{ type: 'hero' }] }] });
  assert.deepEqual(plain.resolve(null).pageMeta.home, { title: '', description: '' });
  assert.equal(plain.pageHead(plain.resolve(null), 'home').title, 'Jedna');
  // settings: false — strona sama pilnuje nagłówka, opisów podstron nie ma.
  const own = defineSite({ name: 'Własna', settings: false, sections: [langHero], pages: [{ id: 'home', path: '/', title: 'Start', sections: [{ type: 'hero' }] }] });
  assert.deepEqual(own.resolve(null).pageMeta, {});
  assert.equal(own.manifest().pages[0].meta, undefined);
});

test('sliceContent: wycinek dla jednej podstrony i języka', () => {
  const content = {
    contract: 'smtailor.site/1',
    theme: { accent: '#112233' },
    settings: { title: 'Wspólny' },
    languages: {
      pl: {
        pages: { home: { sections: [] }, oferta: { sections: [] } },
        screens: { menu: { start: 'Początek' }, stopka: { nota: 'x' } },
        pageMeta: { home: { title: 'A' }, oferta: { title: 'B' } },
      },
      en: { pages: { home: { sections: [] } } },
    },
  };
  assert.deepEqual(sliceContent(content, { language: 'pl', pages: ['home'], screens: ['menu'] }), {
    contract: 'smtailor.site/1',
    theme: { accent: '#112233' },
    settings: { title: 'Wspólny' },
    languages: { pl: { pages: { home: { sections: [] } }, screens: { menu: { start: 'Początek' } }, pageMeta: { home: { title: 'A' } } } },
  });
  // Bez listy ekranów — wszystkie ekrany języka; język bez treści — pusty wycinek.
  assert.deepEqual(sliceContent(content, { language: 'pl', pages: [] })?.languages?.pl.screens, content.languages.pl.screens);
  assert.deepEqual(sliceContent(content, { language: 'de', pages: ['home'] }), { contract: 'smtailor.site/1', theme: { accent: '#112233' }, settings: { title: 'Wspólny' }, languages: { de: {} } });
  // Strona bez języków.
  assert.deepEqual(sliceContent({ theme: { a: 1 }, pages: { a: { sections: [] }, b: { sections: [] } } }, { pages: ['b'] }), { theme: { a: 1 }, pages: { b: { sections: [] } } });
  assert.equal(sliceContent(null), null);
  assert.deepEqual(languageContent(content, 'en'), { pages: { home: { sections: [] } } });
  assert.deepEqual(languageContent(content, 'toString'), {});
});

test('stare adresy: sprawdzone przy definicji strony', () => {
  const login = defineScreen({ type: 'login', label: 'Logowanie', fields: { title: field.text('Tytuł', { default: 'Zaloguj się' }) } });
  const pages = [{ id: 'start', path: '/', title: 'Start', screen: 'login' }, { id: 'wpis', path: '/blog/:slug', title: 'Wpis', screen: 'login', previewPath: '/blog/demo' }, { id: 'kontakt', path: '/kontakt', title: 'Kontakt', screen: 'login' }];
  const good = defineSite({ name: 'Strona', screens: [login], pages, redirects: { '/napisz/': '/kontakt', '/blog/stary-wpis': '/blog/nowy-wpis', '/sklep': 'https://sklep.example/' } });
  assert.deepEqual(good.redirects, { '/napisz': '/kontakt', '/blog/stary-wpis': '/blog/nowy-wpis', '/sklep': 'https://sklep.example/' });
  assert.deepEqual(defineSite({ name: 'Strona', screens: [login], pages }).redirects, {});
  assert.throws(
    () => defineSite({ name: 'Strona', screens: [login], pages, redirects: { '/kontakt': '/', 'napisz': '/kontakt', '/a?b=1': '/kontakt', '/stary': 'kontakt', '/petla': '/petla', '/zly': '//inna.example' } }),
    (error: SiteDefinitionError) =>
      error.problems.length === 6 &&
      error.problems[0] === 'redirects["/kontakt"]: pod tym adresem jest podstrona — stary adres nie może być adresem strony' &&
      error.problems[1]!.startsWith('redirects["napisz"]: stary adres zaczyna się od „/”') &&
      error.problems[3] === 'redirects["/stary"]: nowy adres to „/…” albo pełny adres https://…' &&
      error.problems[4] === 'redirects["/petla"]: stary i nowy adres są takie same',
  );
});
