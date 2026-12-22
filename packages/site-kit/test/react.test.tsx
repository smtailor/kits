import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { defineScreen, defineSection, defineSite, field } from '../src/index.js';
import { resetPreviewFlag, Sections, SiteProvider, usePreview, useScreen, useTheme } from '../src/react.js';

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
  assert.match(html, /data-smtailor-section="hero-1"/);
  assert.match(html, /data-preview="true"/);
  resetPreviewFlag(null);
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
