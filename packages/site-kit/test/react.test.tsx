import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { defineScreen, defineSection, defineSite, field } from '../src/index.js';
import { applySiteHead, isPreview, resetPreviewFlag, Sections, SiteProvider, useEditable, usePageTitle, usePreview, usePreviewMode, useScreen, useSiteSettings, useTheme } from '../src/react.js';

const Hero = defineSection({
  type: 'hero',
  label: 'Nagłówek',
  fields: { title: field.text('Tytuł', { default: 'Domyślny' }) },
  render: ({ data, preview }) => <h1 data-preview={String(preview)}>{data.title}</h1>,
});
const login = defineScreen({ type: 'login', label: 'Logowanie', fields: { title: field.text('Tytuł', { default: 'Zaloguj się' }) } });
const site = defineSite({
  name: 'Render',
  theme: { fields: { accent: field.color('Akcent', { default: '#111111' }) } },
  sections: [Hero],
  screens: [login],
  pages: [
    { id: 'start', path: '/', title: 'Start', sections: [{ type: 'hero' }] },
    { id: 'login', path: '/login', title: 'Logowanie', screen: 'login' },
  ],
});

function Login() {
  const texts = useScreen<{ title: string }>('login');
  const theme = useTheme<{ accent: string }>();
  return <p>{texts.title} {theme.accent} {String(usePreview())}</p>;
}

test('bez adresu treści: wartości domyślne od razu', () => {
  resetPreviewFlag(false);
  const html = renderToStaticMarkup(
    <SiteProvider site={site}>
      <Sections page="start" />
      <Login />
    </SiteProvider>,
  );
  assert.match(html, /<div class="smtailor-section" data-section-type="hero"><h1 data-preview="false">Domyślny<\/h1><\/div>/);
  assert.match(html, /<p>Zaloguj się #111111 false<\/p>/);
});

test('z adresem treści i bez pamięci: najpierw fallback', () => {
  resetPreviewFlag(false);
  const html = renderToStaticMarkup(
    <SiteProvider site={site} contentUrl="https://api.example.com/smtailor/site" fallback={<span>Ładowanie</span>}>
      <Login />
    </SiteProvider>,
  );
  assert.equal(html, '<span>Ładowanie</span>');
});

test('podgląd: sekcje z oznaczeniem do wyboru w edytorze', () => {
  resetPreviewFlag(true);
  const html = renderToStaticMarkup(
    <SiteProvider site={site} contentUrl="https://api.example.com/smtailor/site">
      <Sections page="start" />
    </SiteProvider>,
  );
  assert.match(html, /data-smtailor-area="section:start:hero-1"/);
  assert.match(html, /data-smtailor-label="Nagłówek"/);
  assert.match(html, /data-preview="true"/);
  resetPreviewFlag(null);
});

test('podgląd zostaje po pełnym przeładowaniu podstrony w ramce (pamięć sesji)', () => {
  const store = new Map<string, string>();
  const frame = (search: string) => ({
    parent: {},
    location: { search },
    sessionStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) },
  });
  const g = globalThis as { window?: unknown };
  const before = g.window;
  try {
    // Zwykłe wejście w ramce (np. osadzona strona): to nie podgląd.
    g.window = frame('');
    (g.window as { parent: unknown }).parent = {};
    resetPreviewFlag(null);
    assert.equal(isPreview(), false);
    // Edytor otwiera stronę z parametrem…
    g.window = frame('?smtailor-preview=1');
    resetPreviewFlag(null);
    assert.equal(isPreview(), true);
    // …a po kliknięciu odnośnika strona ładuje się od nowa, już bez parametru.
    g.window = frame('');
    resetPreviewFlag(null);
    assert.equal(isPreview(), true);
    // Poza ramką pamięć sesji nie włącza podglądu.
    const top: { parent?: unknown } = frame('');
    top.parent = top;
    g.window = top;
    resetPreviewFlag(null);
    assert.equal(isPreview(), false);
  } finally {
    g.window = before;
    resetPreviewFlag(null);
  }
});

function Menu() {
  const area = useEditable({ kind: 'screen', screen: 'login' });
  return <nav {...area}>{usePreviewMode()}</nav>;
}

test('useEditable: atrybuty tylko w podglądzie', () => {
  resetPreviewFlag(true);
  const inPreview = renderToStaticMarkup(<SiteProvider site={site}><Menu /></SiteProvider>);
  assert.equal(inPreview, '<nav data-smtailor-area="screen:login" data-smtailor-label="Logowanie">edit</nav>');
  resetPreviewFlag(false);
  const live = renderToStaticMarkup(<SiteProvider site={site}><Menu /></SiteProvider>);
  assert.equal(live, '<nav>browse</nav>');
  resetPreviewFlag(null);
});

test('sekcja z własnymi kolorami: zmienne CSS i tło na sekcji', () => {
  resetPreviewFlag(false);
  const colorful = defineSite({
    name: 'Kolory',
    theme: {
      fields: { bg: field.color('Tło', { default: '#ffffff' }), accent: field.color('Akcent', { default: '#111111' }) },
      css: (v) => ({ '--bg': v.bg, '--accent': v.accent }),
      sectionColors: { background: 'bg', accent: 'accent' },
    },
    sections: [Hero],
    pages: [{ id: 'start', path: '/', title: 'Start', sections: [{ type: 'hero' }] }],
  });
  const html = renderToStaticMarkup(
    <SiteProvider site={colorful}>
      <Sections page="start" />
    </SiteProvider>,
  );
  assert.match(html, /<div class="smtailor-section" data-section-type="hero"><h1/);
  // Treść z edytora: jak przy podglądzie — resolve() z treścią.
  const resolved = colorful.resolve({ pages: { start: { sections: [{ id: 'x', type: 'hero', style: { colors: { background: '#000000' } } }] } } });
  const look = colorful.sectionCss(resolved.theme, resolved.pages.start.sections[0].style);
  assert.deepEqual(look, { vars: { '--bg': '#000000' }, colors: { background: '#000000' } });
});

test('useEditable: kolory ekranu na elemencie, także poza podglądem', () => {
  const colorful = defineSite({
    name: 'Kolory ekranów',
    theme: {
      fields: { bg: field.color('Tło', { default: '#ffffff' }), menu: field.color('Menu', { default: '#111111' }) },
      css: (v) => ({ '--bg': v.bg, '--menu': v.menu }),
      sectionColors: { background: 'bg' },
    },
    screens: [defineScreen({ type: 'layout', label: 'Menu', colors: { accent: 'menu' }, fields: {} })],
    pages: [{ id: 'start', path: '/', title: 'Start', screen: 'layout' }],
  });
  const store = new Map<string, string>();
  store.set('smtailor-site:Kolory ekranów', JSON.stringify({ screenStyles: { layout: { colors: { background: '#000000', accent: '#ff0000' } } } }));
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: () => {}, removeItem: () => {} };
  try {
    const Nav = () => <nav {...useEditable({ kind: 'screen', screen: 'layout' })}>x</nav>;
    resetPreviewFlag(false);
    const live = renderToStaticMarkup(<SiteProvider site={colorful} contentUrl="https://api.example.com/smtailor/site"><Nav /></SiteProvider>);
    assert.equal(live, '<nav data-smtailor-colors="background accent" style="--bg:#000000;--menu:#ff0000;background-color:#000000">x</nav>');
    resetPreviewFlag(true);
    // W podglądzie treść przychodzi z edytora: bez niej — bez kolorów, z atrybutami do zaznaczania.
    const inPreview = renderToStaticMarkup(<SiteProvider site={colorful}><Nav /></SiteProvider>);
    assert.equal(inPreview, '<nav data-smtailor-area="screen:layout" data-smtailor-label="Menu">x</nav>');
  } finally {
    delete (globalThis as any).localStorage;
    resetPreviewFlag(null);
  }
});

// Najmniejszy dokument, jakiego potrzebuje applySiteHead (testy biegną bez przeglądarki).
function fakeDocument(initial: { tag: string; attrs: Record<string, string> }[]) {
  type Node = { tag: string; attrs: Record<string, string>; parentNode: unknown; nextSibling: Node | null; getAttribute(n: string): string | null; setAttribute(n: string, v: string): void; removeAttribute(n: string): void; remove(): void };
  const children: Node[] = [];
  const link = () => children.forEach((node, index) => (node.nextSibling = children[index + 1] || null));
  const head = {
    children,
    appendChild(node: Node) {
      node.remove();
      children.push(node);
      node.parentNode = head;
      link();
    },
    insertBefore(node: Node, before: Node | null) {
      node.remove();
      const at = before ? children.indexOf(before) : -1;
      if (at < 0) children.push(node);
      else children.splice(at, 0, node);
      node.parentNode = head;
      link();
    },
    querySelector: (selector: string) => head.querySelectorAll(selector)[0] || null,
    querySelectorAll(selector: string) {
      if (selector.startsWith('meta')) return children.filter((n) => n.tag === 'meta' && n.attrs.name === 'description');
      return children.filter((n) => n.tag === 'link' && (n.attrs.rel === 'apple-touch-icon' || String(n.attrs.rel || '').split(' ').includes('icon')));
    },
  };
  const createElement = (tag: string): Node => {
    const node: Node = {
      tag,
      attrs: {},
      parentNode: null,
      nextSibling: null,
      getAttribute: (n) => (n in node.attrs ? node.attrs[n] : null),
      setAttribute: (n, v) => void (node.attrs[n] = v),
      removeAttribute: (n) => void delete node.attrs[n],
      remove() {
        const at = children.indexOf(node);
        if (at >= 0) children.splice(at, 1);
        node.parentNode = null;
        link();
      },
    };
    return node;
  };
  for (const item of initial) {
    const node = createElement(item.tag);
    Object.assign(node.attrs, item.attrs);
    head.appendChild(node);
  }
  const doc = { title: 'Z index.html', head, createElement };
  const view = () => children.map((n) => `${n.tag}:${n.attrs.rel || n.attrs.name}=${n.attrs.href || n.attrs.content}`);
  return { doc: doc as unknown as Document, view, title: () => doc.title };
}

test('ustawienia strony w dokumencie: tytuł, opis, ikona; po wycofaniu wraca to, co wbudowane', () => {
  const builtIn: { tag: string; attrs: Record<string, string> }[] = [
    { tag: 'meta', attrs: { name: 'description', content: 'Opis z kodu' } },
    { tag: 'link', attrs: { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' } },
    { tag: 'link', attrs: { rel: 'stylesheet', href: '/a.css' } },
  ];
  const page = fakeDocument(builtIn);
  const before = page.view();
  const undo = applySiteHead(page.doc, { title: 'Koszyk · Sklep', description: 'Opis właściciela', icon: 'https://cdn.example.com/ikona.png' });
  assert.equal(page.title(), 'Koszyk · Sklep');
  assert.deepEqual(page.view(), [
    'meta:description=Opis właściciela',
    'link:stylesheet=/a.css',
    'link:icon=https://cdn.example.com/ikona.png',
    'link:apple-touch-icon=https://cdn.example.com/ikona.png',
  ]);
  undo();
  assert.deepEqual(page.view(), before);

  // Bez opisu i ikony w ustawieniach nic z wbudowanych rzeczy się nie zmienia; brakujący opis jest dopisywany.
  const plain = fakeDocument(builtIn);
  applySiteHead(plain.doc, { title: 'Sklep', description: '', icon: '' })();
  assert.deepEqual(plain.view(), before);
  const empty = fakeDocument([]);
  const undoEmpty = applySiteHead(empty.doc, { title: 'Sklep', description: 'Opis', icon: '' });
  assert.deepEqual(empty.view(), ['meta:description=Opis']);
  undoEmpty();
  assert.deepEqual(empty.view(), []);
});

test('useSiteSettings i usePageTitle działają wewnątrz SiteProvider', () => {
  resetPreviewFlag(false);
  function Title() {
    usePageTitle('Koszyk');
    return <p>{useSiteSettings<{ title: string }>().title}</p>;
  }
  const html = renderToStaticMarkup(
    <SiteProvider site={site}>
      <Title />
    </SiteProvider>,
  );
  assert.equal(html, '<p>Render</p>');
});

test('nieznany ekran i strona bez sekcji to błąd programisty', () => {
  resetPreviewFlag(false);
  const Bad = () => {
    useScreen('brak');
    return null;
  };
  assert.throws(() => renderToStaticMarkup(<SiteProvider site={site}><Bad /></SiteProvider>), /Nie ma ekranu „brak”/);
  assert.throws(() => renderToStaticMarkup(<SiteProvider site={site}><Sections page="login" /></SiteProvider>), /nie ma sekcji/);
});

// ── 0.9: treść z serwera (Next.js) i strona, która sama wpisuje nagłówek dokumentu ──────────────────────────

test('initialContent: strona od razu rysuje treść z serwera, bez fallbacku i bez pamięci przeglądarki', () => {
  resetPreviewFlag(false);
  const content = { pages: { start: { sections: [{ id: 'hero-1', type: 'hero', data: { title: 'Z serwera' } }] } } };
  const html = renderToStaticMarkup(
    <SiteProvider site={site} contentUrl="https://api.example.com/smtailor/site" initialContent={content} fallback={<span>Ładowanie</span>}>
      <Sections page="start" />
    </SiteProvider>,
  );
  assert.match(html, /<h1 data-preview="false">Z serwera<\/h1>/);
  // null = „serwer nie ma treści”: wartości domyślne od razu, też bez fallbacku.
  const empty = renderToStaticMarkup(
    <SiteProvider site={site} contentUrl="https://api.example.com/smtailor/site" initialContent={null} fallback={<span>Ładowanie</span>}>
      <Sections page="start" />
    </SiteProvider>,
  );
  assert.match(empty, /<h1 data-preview="false">Domyślny<\/h1>/);
});

test('initialContent w podglądzie: pierwsze rysowanie jak na serwerze (bez oznaczeń edytora)', () => {
  // W ramce edytora serwer i tak narysował stronę bez oznaczeń — przeglądarka musi zacząć od tego samego HTML.
  resetPreviewFlag(true);
  const html = renderToStaticMarkup(
    <SiteProvider site={site} initialContent={null}>
      <Sections page="start" />
    </SiteProvider>,
  );
  assert.doesNotMatch(html, /data-smtailor-area/);
  assert.match(html, /<h1 data-preview="false">Domyślny<\/h1>/);
  resetPreviewFlag(false);
});

test('strona z wersjami językowymi rysuje treść swojego języka', () => {
  resetPreviewFlag(false);
  const languages = [
    { code: 'pl', label: 'Polski', path: '/pl' },
    { code: 'en', label: 'English', path: '/en' },
  ];
  const make = (language: string) =>
    defineSite({ name: 'Języki', languages, language, sections: [Hero], pages: [{ id: 'start', path: `/${language}`, title: 'Start', sections: [{ type: 'hero', data: { title: `Start ${language}` } }] }] });
  const content = { languages: { en: { pages: { start: { sections: [{ id: 'hero-1', type: 'hero', data: { title: 'Edited' } }] } } } } };
  const draw = (language: string) =>
    renderToStaticMarkup(
      <SiteProvider site={make(language)} initialContent={content}>
        <Sections page="start" />
      </SiteProvider>,
    );
  assert.match(draw('en'), />Edited</);
  assert.match(draw('pl'), />Start pl</);
});

test('StaticSections: te same sekcje bez SiteProvider (komponenty serwera), ukryte pominięte', async () => {
  const { StaticSections } = await import('../src/static.js');
  const Promo = defineSection({
    type: 'promo',
    label: 'Promocja',
    fields: { title: field.text('Tytuł', { default: 'Promocja' }) },
    // Sekcja bierze tekst ekranu z `content`, bez useScreen.
    render: ({ data, content, preview }) => <h2 data-preview={String(preview)}>{data.title} / {content.screens.login.title}</h2>,
  });
  const themed = defineSite({
    name: 'Statyczna',
    theme: { fields: { bg: field.color('Tło', { default: '#ffffff' }) }, css: (v) => ({ '--bg': v.bg }), sectionColors: { background: 'bg' } },
    sections: [Hero, Promo],
    screens: [login],
    pages: [{ id: 'start', path: '/', title: 'Start', sections: [{ type: 'hero' }, { type: 'promo' }] }],
  });
  const content = themed.resolve({
    pages: {
      start: {
        sections: [
          { id: 'promo-1', type: 'promo', data: { title: 'Zima' }, style: { colors: { background: '#101010' } } },
          { id: 'hero-1', type: 'hero', data: { title: 'Ukryty' }, hidden: true },
          { id: 'hero-2', type: 'hero', data: { title: 'Widoczny' } },
        ],
      },
    },
    screens: { login: { title: 'Wejdź' } },
  });
  const html = renderToStaticMarkup(<StaticSections site={themed} content={content} page="start" />);
  assert.equal(
    html,
    '<div class="smtailor-section" data-section-type="promo" data-smtailor-colors="background" style="--bg:#101010;background-color:#101010"><h2 data-preview="false">Zima / Wejdź</h2></div>'
      + '<div class="smtailor-section" data-section-type="hero"><h1 data-preview="false">Widoczny</h1></div>',
  );
  // Ten sam HTML daje `Sections` w SiteProvider poza podglądem.
  resetPreviewFlag(false);
  const live = renderToStaticMarkup(
    <SiteProvider site={themed} initialContent={{ pages: { start: { sections: content.pages.start.sections } }, screens: { login: { title: 'Wejdź' } } }}>
      <Sections page="start" />
    </SiteProvider>,
  );
  assert.equal(live, html);
  assert.throws(() => renderToStaticMarkup(<StaticSections site={themed} content={content} page="brak" />), /nie ma sekcji/);
});

test('znacznik tytułu sekcji: h1 w pierwszej widocznej sekcji, h2 w pozostałych — tak samo w Sections i StaticSections', async () => {
  const { StaticSections } = await import('../src/static.js');
  const Block = defineSection({
    type: 'blok',
    label: 'Blok',
    fields: { title: field.text('Tytuł', { default: 'Blok' }) },
    render: ({ data, heading: Title }) => <Title>{data.title}</Title>,
  });
  const built = defineSite({ name: 'Nagłówki', sections: [Block], pages: [{ id: 'start', path: '/', title: 'Start', sections: [{ type: 'blok' }] }] });
  const sections = [
    { id: 'b-1', type: 'blok', data: { title: 'Ukryty' }, hidden: true },
    { id: 'b-2', type: 'blok', data: { title: 'Pierwszy' } },
    { id: 'b-3', type: 'blok', data: { title: 'Drugi' } },
  ];
  const expected = '<div class="smtailor-section" data-section-type="blok"><h1>Pierwszy</h1></div><div class="smtailor-section" data-section-type="blok"><h2>Drugi</h2></div>';
  resetPreviewFlag(false);
  const live = renderToStaticMarkup(
    <SiteProvider site={built} initialContent={{ pages: { start: { sections } } }}>
      <Sections page="start" />
    </SiteProvider>,
  );
  assert.equal(live, expected);
  assert.equal(renderToStaticMarkup(<StaticSections site={built} content={built.resolve({ pages: { start: { sections } } })} page="start" />), expected);
});
