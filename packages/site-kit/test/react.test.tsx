import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { defineScreen, defineSection, defineSite, field } from '../src/index.js';
import { resetPreviewFlag, Sections, SiteProvider, useEditable, usePreview, usePreviewMode, useScreen, useTheme } from '../src/react.js';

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

test('nieznany ekran i strona bez sekcji to błąd programisty', () => {
  resetPreviewFlag(false);
  const Bad = () => {
    useScreen('brak');
    return null;
  };
  assert.throws(() => renderToStaticMarkup(<SiteProvider site={site}><Bad /></SiteProvider>), /Nie ma ekranu „brak”/);
  assert.throws(() => renderToStaticMarkup(<SiteProvider site={site}><Sections page="login" /></SiteProvider>), /nie ma sekcji/);
});
