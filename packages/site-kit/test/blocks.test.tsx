// Role elementów i warianty z biblioteki: opis, treść, wybór wariantu, kolory, odnośniki.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { defineScreen, defineSection, defineSite, field, SECTION_ROLES, SiteDefinitionError, type BlockLibrary, type BlockProps } from '../src/index.js';
import { blockLinkPath, resetPreviewFlag, Sections, SiteProvider, useEditable, useScreen, useScreenVariant } from '../src/react.js';

// Mała biblioteka testowa: dwa nagłówki i baner (w aplikacji podaje ją osobna paczka).
const library: BlockLibrary = {
  name: 'test-blocks',
  version: '1.0.0',
  css: '.tb{display:block}',
  types: {
    'header.bar': {
      role: 'header',
      name: 'Pasek',
      defaults: () => ({ brand: 'Marka', menu: [{ label: 'Oferta', href: '/oferta' }] }),
      Component: ({ id, data, colors, context }: BlockProps) => (
        <header id={id} className="tb" style={{ background: colors.background, color: colors.text }}>
          <a href="/">{data.brand}</a>
          {(data.menu || []).map((item: { label: string; href: string }) => (
            <a key={item.href} href={item.href}>
              {item.label}
            </a>
          ))}
          {context.cart ? <a href={context.cart.href}>Koszyk {context.cart.count}</a> : null}
          <i data-preview={String(context.preview)} data-accent={colors.accent} data-surface={colors.surface} />
        </header>
      ),
    },
    'hero.split': {
      role: 'hero',
      Component: ({ id, data, colors }: BlockProps) => (
        <section id={id} style={{ background: colors.background }}>
          <h2>{data.headline}</h2>
        </section>
      ),
    },
  },
};

const Hero = defineSection({
  type: 'banner',
  label: 'Baner',
  role: 'hero',
  roleFields: { headline: 'title', primary: 'button' },
  fields: { title: field.text('Tytuł', { default: 'Własny baner' }), button: field.link('Przycisk', { default: { label: 'Dalej', href: '/dalej' } }) },
  render: ({ data }) => <h1>{data.title}</h1>,
});
const Plain = defineSection({ type: 'plain', label: 'Zwykła', fields: { title: field.text('Tytuł', { default: 'Bez roli' }) }, render: ({ data }) => <p>{data.title}</p> });
const header = defineScreen({ type: 'header', label: 'Nagłówek', global: true, role: 'header', roleFields: { brand: 'brandName' }, fields: { brandName: field.text('Nazwa', { default: 'Sklep' }) } });
const footer = defineScreen({ type: 'footer', label: 'Stopka', global: true, role: 'footer', fields: { text: field.text('Tekst', { default: 'Stopka' }) } });

const theme = {
  fields: { bg: field.color('Tło', { default: '#fafafa' }), ink: field.color('Tekst', { default: '#222222' }), brand: field.color('Akcent', { default: '#0044cc' }), menuBg: field.color('Tło menu', { default: '#101010' }) },
  css: (v: Record<string, string>) => ({ '--bg': v.bg, '--ink': v.ink, '--brand': v.brand, '--menu': v.menuBg }),
  sectionColors: { background: 'bg', text: 'ink', accent: 'brand' },
};
const pages = [{ id: 'start', path: '/', title: 'Start', sections: [{ type: 'banner' }, { type: 'plain' }] }];

const make = (blocks?: BlockLibrary | null) => defineSite({ name: blocks ? 'Warianty' : 'Bez biblioteki', theme, blocks, sections: [Hero, Plain], screens: [header, footer], pages });
const site = make(library);
const bare = make();

function Header() {
  const variant = useScreenVariant('header');
  const texts = useScreen<{ brandName: string }>('header');
  const area = useEditable({ kind: 'screen', screen: 'header' });
  if (variant) return variant;
  return <header {...area}>{texts.brandName}</header>;
}

/** Strona z zapisaną treścią (jak po pobraniu z aplikacji): treść leży w pamięci przeglądarki. */
function withStored<T>(name: string, content: unknown, run: () => T): T {
  const store = new Map<string, string>([[`smtailor-site:${name}`, JSON.stringify(content)]]);
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: () => {}, removeItem: () => {} };
  try {
    return run();
  } finally {
    delete (globalThis as any).localStorage;
  }
}
const URL_ = 'https://api.example.com/smtailor/site';

test('role: lista 26 kluczy ze słownika SMTailor', () => {
  assert.equal(SECTION_ROLES.length, 26);
  assert.equal(new Set(SECTION_ROLES).size, 26);
  for (const role of ['header', 'hero', 'faq', 'cta', 'product-page', 'cart-button', 'footer']) assert.ok((SECTION_ROLES as readonly string[]).includes(role), role);
});

test('opis: role, mapa pól i warianty biblioteki', () => {
  const manifest = site.manifest();
  const banner = manifest.sections.find((s) => s.type === 'banner')!;
  assert.equal(banner.role, 'hero');
  assert.deepEqual(banner.roleFields, { headline: 'title', primary: 'button' });
  const plain = manifest.sections.find((s) => s.type === 'plain')!;
  assert.equal('role' in plain, false);
  assert.equal('roleFields' in plain, false);
  assert.equal(manifest.screens.find((s) => s.type === 'header')!.role, 'header');
  assert.deepEqual(manifest.screens.find((s) => s.type === 'header')!.roleFields, { brand: 'brandName' });
  assert.equal(manifest.screens.find((s) => s.type === 'footer')!.role, 'footer');
  assert.deepEqual(manifest.blocks, { name: 'test-blocks', version: '1.0.0', types: [{ type: 'header.bar', role: 'header' }, { type: 'hero.split', role: 'hero' }] });
  assert.doesNotThrow(() => JSON.stringify(manifest));
  // Bez biblioteki: role są, wariantów nie ma.
  const plainManifest = bare.manifest();
  assert.equal('blocks' in plainManifest, false);
  assert.equal(plainManifest.sections.find((s) => s.type === 'banner')!.role, 'hero');
});

test('opis: literówka w roli i mapa na nieistniejące pole to błąd', () => {
  const broken = () =>
    defineSite({
      name: 'Błędy',
      blocks: { name: '', version: '1', css: '', types: { 'x y': { role: '', Component: null as any }, ok: { role: 'hero', Component: 'div' as any } } },
      sections: [
        defineSection({ type: 'a', label: 'A', role: 'heros' as any, fields: { title: field.text('T') }, render: () => null }),
        defineSection({ type: 'b', label: 'B', role: 'hero', roleFields: { headline: 'tytul' }, fields: { title: field.text('T') }, render: () => null }),
        defineSection({ type: 'c', label: 'C', roleFields: { headline: 'title' }, fields: { title: field.text('T') }, render: () => null }),
      ],
      screens: [defineScreen({ type: 'top', label: 'Góra', role: 'heder' as any, from: 'top', fields: {} })],
      pages: [{ id: 'start', path: '/', title: 'Start', sections: [{ type: 'a' }] }],
    });
  assert.throws(broken, (error: unknown) => {
    assert.ok(error instanceof SiteDefinitionError);
    const text = error.problems.join('\n');
    assert.match(text, /sections\.a\.role: nieznana rola „heros”/);
    assert.match(text, /sections\.b\.roleFields\.headline: element nie ma pola „tytul”/);
    assert.match(text, /sections\.c\.roleFields: mapa pól ma sens tylko razem z role/);
    assert.match(text, /screens\.top\.role: nieznana rola „heder”/);
    assert.match(text, /screens\.top\.from:/);
    assert.match(text, /blocks\.name:/);
    assert.match(text, /blocks\.types\.x y: niepoprawna nazwa wariantu/);
    assert.match(text, /blocks\.types\.x y\.role:/);
    assert.match(text, /blocks\.types\.x y\.Component:/);
    assert.match(text, /blocks\.types\.ok\.Component:/);
    return true;
  });
});

test('treść: wariant sekcji i ekranu zostaje w zapisie, zły kształt odpada', () => {
  const stored = {
    pages: {
      start: {
        sections: [
          { id: 'a', type: 'banner', data: { title: 'Mój' }, variant: { type: 'hero.split', data: { headline: 'Z biblioteki', extra: { deep: [1, 2] } } } },
          { id: 'b', type: 'plain', variant: { type: 'hero.split', data: { headline: 'Sekcja bez roli' } } },
          { id: 'c', type: 'banner', variant: { type: 'zły typ!', data: {} } },
          { id: 'd', type: 'banner', variant: { type: 'hero.split', data: ['lista'] } },
          { id: 'e', type: 'banner', variant: { type: 'hero.split', data: { big: 'x'.repeat(210000) } } },
          { id: 'f', type: 'banner', variant: { type: 'hero.other' } },
        ],
      },
    },
    screenVariants: { header: { type: 'header.bar', data: { brand: 'Inna' } }, footer: 'zły wpis', nieznany: { type: 'header.bar', data: {} } },
  };
  for (const s of [site, bare]) {
    const content = s.resolve(stored);
    const [a, b, c, d, e, f] = content.pages.start.sections;
    assert.deepEqual(a.variant, { type: 'hero.split', data: { headline: 'Z biblioteki', extra: { deep: [1, 2] } } });
    assert.equal(a.data.title, 'Mój', 'własna treść sekcji zostaje obok wariantu');
    assert.deepEqual(b.variant, { type: 'hero.split', data: { headline: 'Sekcja bez roli' } }, 'treść wariantu zostaje, nawet gdy sekcja go nie narysuje');
    assert.equal(c.variant, undefined);
    assert.equal(d.variant, undefined);
    assert.equal(e.variant, undefined);
    assert.deepEqual(f.variant, { type: 'hero.other', data: {} }, 'typ spoza biblioteki zostaje w zapisie');
    assert.deepEqual(content.screenVariants, { header: { type: 'header.bar', data: { brand: 'Inna' } } });
  }
  assert.deepEqual(site.resolve(null).screenVariants, {});
  assert.equal(site.resolve(null).pages.start.sections[0].variant, undefined);
});

test('wybór wariantu: biblioteka ma typ i rola się zgadza; inaczej własny wygląd', () => {
  const pick = (variant: unknown, type = 'banner') => site.sectionVariant({ type, variant: variant as any });
  assert.equal(pick({ type: 'hero.split', data: { headline: 'X' } })?.type, 'hero.split');
  assert.equal(pick({ type: 'hero.split', data: { headline: 'X' } })?.block, library.types['hero.split']);
  assert.equal(pick({ type: 'header.bar', data: {} }), null, 'wariant innej roli');
  assert.equal(pick({ type: 'hero.other', data: {} }), null, 'typ spoza biblioteki');
  assert.equal(pick({ type: 'toString', data: {} }), null, 'nazwa z prototypu obiektu to nie wariant');
  assert.equal(pick({ type: 'hero.split', data: {} }, 'plain'), null, 'sekcja bez roli');
  assert.equal(pick(undefined), null);
  assert.equal(bare.sectionVariant({ type: 'banner', variant: { type: 'hero.split', data: {} } }), null, 'strona bez biblioteki');
  assert.equal(bare.blocks, null);
  assert.equal(site.blocks, library);

  assert.equal(site.screenVariant('header', { type: 'header.bar', data: { brand: 'A' } })?.data.brand, 'A');
  assert.deepEqual(site.screenVariant('header', { type: 'header.bar', data: {} })?.data, { brand: 'Marka', menu: [{ label: 'Oferta', href: '/oferta' }] }, 'pusta treść: wartości na start z biblioteki');
  assert.equal(site.screenVariant('footer', { type: 'header.bar', data: {} }), null, 'stopka nie rysuje nagłówka');
  assert.equal(site.screenVariant('nieznany', { type: 'header.bar', data: {} }), null);
  assert.equal(bare.screenVariant('header', { type: 'header.bar', data: {} }), null);
});

test('kolory wariantu: z wyglądu strony, z własną mapą elementu i własnymi kolorami na wierzchu', () => {
  const content = site.resolve({ theme: { brand: '#ff0000' } });
  // Sekcja: role z theme.sectionColors; `surface` nie ma pola w wyglądzie — wartość domyślna.
  assert.deepEqual(site.blockColors(content.theme, { kind: 'section', type: 'banner' }), { background: '#fafafa', text: '#222222', accent: '#ff0000', surface: '#f5f5f5' });
  assert.deepEqual(site.blockColors(content.theme, { kind: 'section', type: 'banner' }, { colors: { background: '#000000', surface: '#333333' } }), {
    background: '#000000',
    text: '#222222',
    accent: '#ff0000',
    surface: '#f5f5f5',
  });
  // Ekran z własną mapą ról: tło z innego pola wyglądu.
  const mapped = defineSite({
    name: 'Mapa',
    theme,
    blocks: library,
    screens: [defineScreen({ type: 'header', label: 'Nagłówek', role: 'header', colors: { background: 'menuBg' }, fields: {} })],
    pages: [{ id: 'start', path: '/', title: 'Start', screen: 'header' }],
  });
  const look = mapped.resolve({ screenStyles: { header: { colors: { text: '#eeeeee', accent: 'nie kolor' } } } });
  assert.deepEqual(mapped.blockColors(look.theme, { kind: 'screen', type: 'header' }, look.screenStyles.header), { background: '#101010', text: '#eeeeee', accent: '#0044cc', surface: '#f5f5f5' });
  // Strona bez kolorów w wyglądzie: same wartości domyślne.
  const plain = defineSite({ name: 'Bez kolorów', sections: [Hero], pages: [{ id: 'start', path: '/', title: 'Start', sections: [{ type: 'banner' }] }] });
  assert.deepEqual(plain.blockColors({}, { kind: 'section', type: 'banner' }), { background: '#ffffff', text: '#111111', accent: '#111111', surface: '#f5f5f5' });
});

test('Sections: wariant zamiast komponentu sekcji; bez biblioteki i przy złej roli — własny wygląd', () => {
  resetPreviewFlag(false);
  const stored = {
    pages: {
      start: {
        sections: [
          { id: 'a', type: 'banner', data: { title: 'Mój baner' }, style: { colors: { background: '#000000' } }, variant: { type: 'hero.split', data: { headline: 'Z biblioteki' } } },
          { id: 'b', type: 'banner', data: { title: 'Zła rola' }, variant: { type: 'header.bar', data: {} } },
          { id: 'c', type: 'plain', variant: { type: 'hero.split', data: { headline: 'Nie dla mnie' } } },
        ],
      },
    },
  };
  const page = (s: typeof site) => (
    <SiteProvider site={s} contentUrl={URL_}>
      <Sections page="start" />
    </SiteProvider>
  );
  const html = withStored('Warianty', stored, () => renderToStaticMarkup(page(site)));
  assert.match(html, /<div class="smtailor-section" data-section-type="banner" data-block-type="hero\.split"><section id="a" style="background:#000000"><h2>Z biblioteki<\/h2><\/section><\/div>/);
  assert.doesNotMatch(html, /Mój baner/);
  assert.match(html, /<h1>Zła rola<\/h1>/);
  assert.match(html, /<p>Bez roli<\/p>/);
  assert.doesNotMatch(html, /Nie dla mnie/);

  const own = withStored('Bez biblioteki', stored, () => renderToStaticMarkup(page(bare)));
  assert.match(own, /<h1>Mój baner<\/h1>/);
  assert.doesNotMatch(own, /data-block-type|Z biblioteki/);
  // Bez wariantu w treści strona z biblioteką rysuje się jak przedtem.
  assert.equal(renderToStaticMarkup(<SiteProvider site={site}><Sections page="start" /></SiteProvider>), renderToStaticMarkup(<SiteProvider site={bare}><Sections page="start" /></SiteProvider>));
  resetPreviewFlag(null);
});

test('useScreenVariant: element wariantu z kontekstem aplikacji albo null', () => {
  resetPreviewFlag(false);
  const stored = { theme: { brand: '#ff0000' }, screenStyles: { header: { colors: { background: '#123456' } } }, screenVariants: { header: { type: 'header.bar', data: { brand: 'PlayAgain', menu: [{ label: 'Komputery', href: '/komputery' }] } } } };
  const html = withStored('Warianty', stored, () =>
    renderToStaticMarkup(
      <SiteProvider site={site} contentUrl={URL_} blockContext={() => ({ cart: { count: 3, href: '/koszyk' }, preview: true })}>
        <Header />
      </SiteProvider>,
    ),
  );
  assert.equal(
    html,
    '<div class="smtailor-block" data-block-type="header.bar" style="display:contents"><header id="screen-header" class="tb" style="background:#123456;color:#222222"><a href="/">PlayAgain</a><a href="/komputery">Komputery</a><a href="/koszyk">Koszyk 3</a><i data-preview="false" data-accent="#ff0000" data-surface="#f5f5f5"></i></header></div>',
  );
  // Kontekst jako obiekt, bez koszyka.
  const noCart = withStored('Warianty', stored, () => renderToStaticMarkup(<SiteProvider site={site} contentUrl={URL_} blockContext={{}}><Header /></SiteProvider>));
  assert.doesNotMatch(noCart, /Koszyk/);
  // Bez wybranego wariantu, przy wariancie innej roli i bez biblioteki: własny nagłówek.
  assert.equal(renderToStaticMarkup(<SiteProvider site={site}><Header /></SiteProvider>), '<header>Sklep</header>');
  const wrongRole = withStored('Warianty', { screenVariants: { header: { type: 'hero.split', data: {} } } }, () => renderToStaticMarkup(<SiteProvider site={site} contentUrl={URL_}><Header /></SiteProvider>));
  assert.equal(wrongRole, '<header>Sklep</header>');
  const noLibrary = withStored('Bez biblioteki', stored, () => renderToStaticMarkup(<SiteProvider site={bare} contentUrl={URL_}><Header /></SiteProvider>));
  assert.match(noLibrary, /^<header data-smtailor-colors="background" style="[^"]*">Sklep<\/header>$/);
  assert.throws(() => renderToStaticMarkup(<SiteProvider site={site}>{(() => { const Bad = () => useScreenVariant('nie-ma'); return <Bad />; })()}</SiteProvider>), /Nie ma ekranu „nie-ma”/);
  resetPreviewFlag(null);
});

test('odnośniki w wariancie: adres tej samej strony idzie przez navigate', () => {
  assert.equal(blockLinkPath({ href: '/koszyk' }), '/koszyk');
  assert.equal(blockLinkPath({ href: '/komputery?gpu=rtx#lista' }), '/komputery?gpu=rtx#lista');
  assert.equal(blockLinkPath({ href: 'https://sklep.example.com/kontakt' }, 'https://sklep.example.com'), '/kontakt');
  assert.equal(blockLinkPath({ href: 'https://sklep.example.com.zly.example/kontakt' }, 'https://sklep.example.com'), null);
  assert.equal(blockLinkPath({ href: 'https://inna.example.com/kontakt' }, 'https://sklep.example.com'), null);
  assert.equal(blockLinkPath({ href: '//inna.example.com/x' }), null);
  assert.equal(blockLinkPath({ href: '#sekcja' }), null);
  assert.equal(blockLinkPath({ href: 'mailto:kontakt@example.com' }), null);
  assert.equal(blockLinkPath({ href: '/plik.pdf', download: true }), null);
  assert.equal(blockLinkPath({ href: '/koszyk', target: '_blank' }), null);
  assert.equal(blockLinkPath({ href: '/koszyk', target: '_self' }), '/koszyk');
  assert.equal(blockLinkPath({ href: '' }), null);

  // Kliknięcie w elemencie wariantu (bez przeglądarki: obsługa kliknięcia wywołana wprost).
  resetPreviewFlag(false);
  const went: string[] = [];
  let element: ReactElement<{ onClick: (event: unknown) => void }> | null = null;
  const Capture = () => {
    element = useScreenVariant('header') as typeof element;
    return element;
  };
  const stored = { screenVariants: { header: { type: 'header.bar', data: { brand: 'X' } } } };
  const render = (navigate?: (path: string) => void) => withStored('Warianty', stored, () => renderToStaticMarkup(<SiteProvider site={site} contentUrl={URL_} navigate={navigate}><Capture /></SiteProvider>));
  const click = (attrs: Record<string, string> | null, extra: Record<string, unknown> = {}) => {
    let prevented = false;
    const link = attrs ? { getAttribute: (name: string) => attrs[name] ?? null, hasAttribute: (name: string) => name in attrs } : null;
    element!.props.onClick({ defaultPrevented: false, button: 0, target: { closest: () => link }, preventDefault: () => { prevented = true; }, ...extra });
    return prevented;
  };
  render((path) => went.push(path));
  assert.ok(element);
  assert.equal(click({ href: '/koszyk' }), true);
  assert.equal(click({ href: 'https://inna.example.com/' }), false);
  assert.equal(click({ href: '/nowa-karta' }, { ctrlKey: true }), false, 'z klawiszem — nowa karta przeglądarki');
  assert.equal(click({ href: '/prawy' }, { button: 1 }), false);
  assert.equal(click({ href: '/obsluzone' }, { defaultPrevented: true }), false);
  assert.equal(click(null), false, 'kliknięcie poza odnośnikiem');
  assert.deepEqual(went, ['/koszyk']);
  // Strona bez navigate: odnośnik zostaje przeglądarce.
  render();
  assert.equal(click({ href: '/koszyk' }), false);
  resetPreviewFlag(null);
});

test('ekran po rozdzieleniu: treść spod dawnej nazwy, dopóki nie ma własnej', () => {
  const split = defineSite({
    name: 'Rozdzielony',
    theme: { ...theme, sectionColors: { background: 'bg', text: 'ink' } },
    screens: [
      defineScreen({ type: 'header', label: 'Nagłówek', role: 'header', from: 'layout', fields: { brandName: field.text('Nazwa', { default: 'Sklep' }), menu: field.list('Menu', { itemLabel: 'Pozycja', titleKey: 'label', fields: { label: field.text('Nazwa', { default: 'Pozycja' }) }, default: [{ label: 'Start' }] }) } }),
      defineScreen({ type: 'footer', label: 'Stopka', role: 'footer', from: 'layout', fields: { footerText: field.text('Tekst', { default: 'Stopka' }) } }),
    ],
    pages: [{ id: 'start', path: '/', title: 'Start', screen: 'header' }],
  });
  assert.equal(split.manifest().screens[0].from, 'layout');
  // Stary zapis: jeden ekran „layout” z polami menu i stopki.
  const old = { screens: { layout: { brandName: 'PlayAgain', menu: [{ id: 'm1', label: 'Komputery' }], footerText: '© PlayAgain' } }, screenStyles: { layout: { colors: { background: '#000000' } } } };
  const fromOld = split.resolve(old);
  assert.equal(fromOld.screens.header.brandName, 'PlayAgain');
  assert.deepEqual(fromOld.screens.header.menu, [{ id: 'm1', label: 'Komputery' }]);
  assert.equal('footerText' in fromOld.screens.header, false);
  assert.equal(fromOld.screens.footer.footerText, '© PlayAgain');
  assert.deepEqual(fromOld.screenStyles, { header: { colors: { background: '#000000' } }, footer: { colors: { background: '#000000' } } });
  // Nowy zapis nagłówka wygrywa; stopka dalej ze starego.
  const mixed = split.resolve({ ...old, screens: { ...old.screens, header: { brandName: 'Nowa' } }, screenStyles: { ...old.screenStyles, header: { colors: { text: '#ffffff' } } } });
  assert.equal(mixed.screens.header.brandName, 'Nowa');
  assert.deepEqual(mixed.screens.header.menu, [{ id: 'i1', label: 'Start' }], 'własna treść: brakujące pola z wartości na start, nie ze starego ekranu');
  assert.equal(mixed.screens.footer.footerText, '© PlayAgain');
  assert.deepEqual(mixed.screenStyles.header, { colors: { text: '#ffffff' } });
  assert.deepEqual(mixed.screenStyles.footer, { colors: { background: '#000000' } });
  // Własne kolory bez własnej treści (kolory ustawione zaraz po rozdzieleniu): treść dalej ze starego ekranu.
  const styled = split.resolve({ ...old, screenStyles: { ...old.screenStyles, header: { colors: { background: '#123456' } } } });
  assert.equal(styled.screens.header.brandName, 'PlayAgain');
  assert.deepEqual(styled.screenStyles.header, { colors: { background: '#123456' } });
  // Własna treść bez własnych kolorów: stare kolory już nie wracają (klient mógł je zdjąć).
  const cleared = split.resolve({ ...old, screens: { ...old.screens, footer: { footerText: 'Nowa stopka' } } });
  assert.equal(cleared.screenStyles.footer, undefined);
  assert.deepEqual(cleared.screenStyles.header, { colors: { background: '#000000' } });
  // Bez żadnego zapisu: wartości na start.
  assert.equal(split.resolve(null).screens.header.brandName, 'Sklep');
});
