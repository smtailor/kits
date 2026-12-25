import type { ComponentType } from 'react';
import { checkFields, defaultValues, field, fieldsJson, safeColor, sanitizeValues, type FieldJson, type FieldMap } from './fields.js';
import { COLOR_ROLES, DEFAULT_PREVIEW_ORIGINS, KIT_VERSION, SITE_CONTRACT, type ColorRole } from './protocol.js';

const TYPE_NAME = /^[a-z][a-z0-9-]{0,59}$/;
const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/;
const SECTION_ID = /^[A-Za-z0-9_-]{1,60}$/;
const MAX_SECTIONS = 60;

export type Values = Record<string, any>;

/**
 * Role elementów strony ze słownika SMTailor: po co element jest na stronie, niezależnie od wyglądu
 * (np. `header`, `hero`, `faq`, `cta`, `footer`). Elementy tej samej roli to wymienne wyglądy.
 */
export const SECTION_ROLES = [
  'header',
  'hero',
  'promo',
  'text',
  'features',
  'offer',
  'gallery',
  'stats',
  'testimonials',
  'faq',
  'products',
  'sale-products',
  'product',
  'product-search',
  'product-filters',
  'product-categories',
  'product-page',
  'cart',
  'cart-button',
  'delivery',
  'legal',
  'form',
  'cta',
  'map',
  'contact',
  'footer',
] as const;
export type SectionRole = (typeof SECTION_ROLES)[number];

/** Cztery kolory elementu, z których wariant wylicza wszystkie swoje barwy. */
export interface BlockColors {
  background: string;
  text: string;
  accent: string;
  surface: string;
}

/** To, co wariant dostaje od aplikacji poza treścią (`SiteProvider blockContext`). */
export interface BlockContext {
  /** Strona jest w podglądzie edytora SMTailor. */
  preview: boolean;
  /** Koszyk aplikacji do odnośnika koszyka w nagłówku; brak — bez koszyka. */
  cart?: { count: number; href: string };
  /** Dowolne dodatki aplikacji. */
  [key: string]: unknown;
}

export interface BlockProps {
  /** Identyfikator elementu na stronie (sekcji albo `screen-<rodzaj>`). */
  id: string;
  /** Treść wariantu zapisana w SMTailor (pola zna biblioteka, nie site-kit). */
  data: Values;
  colors: BlockColors;
  context: BlockContext;
}

/** Jeden wariant z biblioteki: wygląd elementu o danej roli. */
export interface BlockDef {
  role: string;
  name?: string;
  Component: ComponentType<BlockProps>;
  /** Treść na start, gdy wariant nie ma jeszcze zapisanej własnej. */
  defaults?: () => Values;
}

/**
 * Biblioteka wariantów (wyglądów z edytora stron SMTailor), którą aplikacja podaje w `defineSite({ blocks })`.
 * site-kit jej nie zawiera — dostaje ją aplikacja jako osobną paczkę.
 */
export interface BlockLibrary {
  name: string;
  version: string;
  /** CSS wszystkich wariantów (wstrzykiwany raz do <head>). */
  css: string;
  types: Record<string, BlockDef>;
}

/** Wybrany w SMTailor wygląd elementu z biblioteki: typ wariantu i jego treść. */
export interface VariantValue {
  type: string;
  data: Values;
}

/** Wariant, który strona umie narysować: jest w bibliotece i ma tę samą rolę co element. */
export interface ResolvedVariant extends VariantValue {
  block: BlockDef;
}

const VARIANT_TYPE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/;
const ROLE_FIELD_KEY = /^[a-zA-Z][a-zA-Z0-9_-]{0,59}$/;
const MAX_VARIANT_CHARS = 200000;
const BLOCK_COLOR_DEFAULTS: BlockColors = { background: '#ffffff', text: '#111111', accent: '#111111', surface: '#f5f5f5' };

/** Wariant z zapisanej treści: tylko granice (typ, obiekt, rozmiar) — pól wariantu site-kit nie zna. */
function cleanVariant(raw: unknown): VariantValue | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const { type, data } = raw as { type?: unknown; data?: unknown };
  if (typeof type !== 'string' || !VARIANT_TYPE.test(type)) return undefined;
  if (data === undefined || data === null) return { type, data: {} };
  if (typeof data !== 'object' || Array.isArray(data)) return undefined;
  try {
    if (JSON.stringify(data).length > MAX_VARIANT_CHARS) return undefined;
  } catch {
    return undefined;
  }
  return { type, data: data as Values };
}

/** Role kolorów elementu → pola kolorów wyglądu, które element zmienia (np. `{ accent: 'buttonColor' }`). */
export type ColorMap = Partial<Record<ColorRole, string>>;

export interface SectionProps<D extends Values = Values> {
  /** Identyfikator sekcji na stronie (stały między zapisami). */
  id: string;
  /** Wartości pól sekcji: z SMTailor albo domyślne. */
  data: D;
  /** Identyfikator strony, na której jest sekcja. */
  page: string;
  /** Strona jest w podglądzie edytora SMTailor (dane przykładowe zamiast prawdziwych). */
  preview: boolean;
  /**
   * Znacznik tytułu sekcji (0.10): `h1` w pierwszej widocznej sekcji strony, `h2` w pozostałych — dzięki temu
   * każda podstrona ma dokładnie jeden nagłówek główny, jakkolwiek klient ułoży sekcje:
   * `const Title = heading; <Title>{data.title}</Title>`.
   */
  heading: 'h1' | 'h2';
  /**
   * Cała treść strony połączona z definicjami (0.9) — teksty ekranów (`content.screens`) i wygląd bez hooków,
   * więc ten sam komponent sekcji działa w `Sections` i w `StaticSections` (komponenty serwera).
   */
  content: ResolvedContent;
}

export interface SectionDef<D extends Values = Values> {
  /** Nazwa typu sekcji, np. `text`, `contact-form`. */
  type: string;
  /** Nazwa w bibliotece sekcji w SMTailor. */
  label: string;
  description?: string;
  /** Grupa w bibliotece sekcji, np. „Nagłówki”, „Treść”, „Aplikacja”. */
  category?: string;
  /** Komponent aplikacji: sekcja z logiką w kodzie (formularz, liczby konta). W SMTailor edytuje się jej teksty i wygląd. */
  app?: boolean;
  /**
   * Czy sekcja może mieć własne kolory (SMTailor: „Kolory” sekcji). Domyślnie tak, gdy wygląd ma `sectionColors`.
   * `false` dla sekcji, które nie biorą kolorów z wyglądu (np. mapa, osadzony film). Mapa ról (np.
   * `{ accent: 'menuColor' }`) zmienia, które pole wyglądu zmienia dana rola w tej sekcji.
   */
  colors?: boolean | ColorMap;
  /**
   * Rola sekcji ze słownika SMTailor (`SECTION_ROLES`), np. `hero`, `faq`, `cta`. W SMTailor widać ją jako
   * etykietę, a sekcję z rolą można zamienić na inny wygląd tej samej roli z biblioteki („Zmień wygląd”),
   * gdy strona podaje bibliotekę wariantów (`defineSite({ blocks })`).
   */
  role?: SectionRole;
  /**
   * Pola puli roli → pola tej sekcji, gdy nazywają się inaczej, np. `{ headline: 'title', lead: 'text',
   * primary: 'button' }` — po tym treść przechodzi na wariant z biblioteki. Pole o tej samej nazwie co
   * w puli nie potrzebuje wpisu.
   */
  roleFields?: Record<string, string>;
  fields: FieldMap;
  render: ComponentType<SectionProps<D>>;
}

export interface ScreenDef {
  /** Nazwa ekranu, np. `login`. */
  type: string;
  label: string;
  description?: string;
  /** Ekran wspólny dla wszystkich stron (np. menu i stopka). */
  global?: boolean;
  /**
   * Czy ekran może mieć własne kolory (SMTailor: „Kolory” ekranu) — jak `colors` sekcji. Kolory dostaje element
   * z `useEditable({ kind: 'screen', screen })`. Domyślnie tak, gdy wygląd ma `sectionColors`.
   */
  colors?: boolean | ColorMap;
  /** Rola ekranu ze słownika SMTailor (`SECTION_ROLES`), np. `header`, `footer` — jak `role` sekcji. */
  role?: SectionRole;
  /** Pola puli roli → pola tego ekranu, gdy nazywają się inaczej — jak `roleFields` sekcji. */
  roleFields?: Record<string, string>;
  /**
   * Dawna nazwa ekranu, po którym ten przejął pola (np. „Menu i stopka” rozdzielone na nagłówek i stopkę).
   * Dopóki ekran nie ma własnej zapisanej treści, bierze wartości pól o tych samych kluczach z treści zapisanej
   * pod dawną nazwą (a kolory — gdy nie ma też własnych) — opublikowana strona nie traci treści po zmianie w kodzie.
   */
  from?: string;
  fields: FieldMap;
}

export interface ThemeDef {
  fields: FieldMap;
  /** Zmienne CSS strony z wartości wyglądu, np. `{ '--accent': values.accent }`. */
  css?: (values: Values) => Record<string, string | number | null | undefined>;
  /**
   * Własne kolory pojedynczej sekcji (jak w edytorze stron SMTailor): rola → pole koloru wyglądu, którego
   * wartość sekcja zmienia. Sekcja z własnym kolorem dostaje zmienne CSS z `css` policzone z tym kolorem,
   * a przy tle i tekście także `background-color` i `color`. Role: background (tło sekcji), text (nagłówki
   * i treść), accent (przyciski i wyróżnienia), surface (karty).
   *
   * ```js
   * sectionColors: { background: 'background', text: 'text', accent: 'buttonColor', surface: 'surface' }
   * ```
   */
  sectionColors?: Partial<Record<ColorRole, string>>;
}

export interface PageSectionDef {
  type: string;
  data?: Values;
}

export interface PageDef {
  /** Identyfikator strony w treści (stały, np. `doradztwo`). */
  id: string;
  /** Adres w aplikacji, np. `/doradztwo`. Fragmenty `:nazwa` pasują do dowolnej wartości. */
  path: string;
  title: string;
  /** Grupa na liście stron w SMTailor, np. „Usługi”, „Konto”. */
  group?: string;
  /** Strona z jednym ekranem aplikacji (logika w kodzie, teksty w SMTailor). */
  screen?: string;
  /** Strona z sekcji, które klient układa w SMTailor. Tu sekcje na start. */
  sections?: PageSectionDef[];
  /** Adres do podglądu w edytorze, gdy `path` ma fragmenty `:nazwa`. */
  previewPath?: string;
  /**
   * Tytuł i opis tej podstrony w wyszukiwarce na start (0.9). Właściciel zmienia je w SMTailor („Ustawienia
   * strony” → „Ta podstrona”). Pusty tytuł — podstrona ma tytuł z ustawień strony.
   */
  meta?: PageMetaDef;
  /** Adresy tej samej podstrony w innych wersjach językowych (0.9), np. `{ en: '/en/solutions' }`. */
  alternates?: Record<string, string>;
  /**
   * `false` — podstrona nie dla wyszukiwarek (0.10): logowanie, konto, koszyk, zamówienie. Dostaje `noindex`
   * i nie trafia do mapy strony. Domyślnie każda podstrona jest dla wyszukiwarek.
   */
  index?: boolean;
}

/** Tytuł i opis podstrony w wyszukiwarce. */
export interface PageMetaDef {
  title?: string;
  description?: string;
}

/** Wersja językowa strony (0.9): kod (`pl`, `en`, `pt-br`), nazwa w SMTailor i adres strony głównej w tym języku. */
export interface LanguageDef {
  code: string;
  label: string;
  path: string;
}

/** Wartości na start dla ustawień strony (SMTailor: „Ustawienia strony”). */
export interface SiteSettingsDef {
  /** Tytuł w karcie przeglądarki. Domyślnie nazwa strony (`name`). */
  title?: string;
  /** Opis dla wyszukiwarek. */
  description?: string;
}

/** To, co strona wpisuje do nagłówka dokumentu: tytuł karty, opis i ikona. */
export interface SiteHead {
  title: string;
  description: string;
  /** Adres ikony z ustawień strony; pusty — zostaje ikona wbudowana w aplikację. */
  icon: string;
  /** Zdjęcie przy udostępnianiu linku (0.10); puste — bez zdjęcia. */
  image: string;
  /** Czy właściciel pozwala wyszukiwarkom pokazywać stronę (0.10). */
  indexing: boolean;
  /** Kod weryfikacyjny Google Search Console (0.10); pusty — bez znacznika. */
  googleVerification: string;
}

export interface SiteDef {
  name: string;
  /**
   * Ustawienia strony — te same w każdej aplikacji: tytuł, opis i ikona w karcie przeglądarki. Właściciel
   * zmienia je w SMTailor („Ustawienia strony”), a `SiteProvider` wpisuje do dokumentu. Tu można podać
   * wartości na start; `false` — aplikacja sama pilnuje tytułu i ikony (blok znika z SMTailor).
   */
  settings?: false | SiteSettingsDef;
  /**
   * Biblioteka wariantów — wyglądów z edytora stron SMTailor. Z nią element z rolą (`role`) można w SMTailor
   * zamienić na inny wygląd tej samej roli („Zmień wygląd”), a strona rysuje wybrany wariant zamiast własnego
   * komponentu: `Sections` robi to samo, ekran używa `useScreenVariant`.
   */
  blocks?: BlockLibrary | null;
  theme?: ThemeDef;
  sections?: SectionDef<any>[];
  screens?: ScreenDef[];
  pages: PageDef[];
  /**
   * Wersje językowe (0.9). Każdy język ma własny opis strony (`defineSite` z tym samym `languages` i innym
   * `language`): te same sekcje i ekrany, a strony z adresami i treścią na start w tym języku. Treść z SMTailor
   * jest zapisana osobno dla każdego języka; wygląd i ustawienia strony są wspólne. Edytor SMTailor pokazuje
   * wybór języka i przechodzi pod `path` wybranej wersji.
   */
  languages?: LanguageDef[];
  /** Język tego opisu — jeden z `languages`. */
  language?: string;
  /**
   * Adresy edytora, który może pokazywać podgląd strony (postMessage). `*` zastępuje subdomenę albo port.
   * Domyślnie SMTailor: https://smtailor.com i https://*.smtailor.com.
   */
  previewOrigins?: string[];
  /**
   * Stare adresy (0.11): adres, pod którym kiedyś była podstrona → adres, pod którym jest teraz, np.
   * `{ '/czesci': '/konfigurator' }`. Serwer strony odpowiada na stary adres przekierowaniem na stałe (301),
   * więc wyszukiwarka przenosi pozycję na nowy adres, a zapisane odnośniki działają. Nowy adres to adres
   * w tej stronie (`/…`) albo pełny adres `https://…`.
   */
  redirects?: Record<string, string>;
}

/** Wygląd jednej sekcji ustawiony w SMTailor. */
export interface SectionStyle {
  /** Własne kolory sekcji (#RRGGBB) dla ról z `theme.sectionColors`. */
  colors?: Partial<Record<ColorRole, string>>;
}

export interface SectionInstance {
  id: string;
  type: string;
  data: Values;
  hidden?: boolean;
  style?: SectionStyle;
  /** Wygląd z biblioteki wybrany w SMTailor zamiast własnego komponentu sekcji. */
  variant?: VariantValue;
}

/** Treść strony zapisana w aplikacji (szkic albo opublikowana). */
export interface SiteContent {
  contract?: string;
  theme?: Values;
  pages?: Record<string, { sections?: unknown[] }>;
  screens?: Record<string, Values>;
  /** Własne kolory ekranów (rodzaj ekranu → wygląd). */
  screenStyles?: Record<string, SectionStyle>;
  /** Ustawienia strony: tytuł, opis, ikona (pola z `manifest.settings`). */
  settings?: Values;
  /** Wyglądy ekranów wybrane z biblioteki (rodzaj ekranu → wariant). */
  screenVariants?: Record<string, unknown>;
  /** Tytuł i opis podstron w wyszukiwarce (0.9): id strony → `{ title, description }`. */
  pageMeta?: Record<string, unknown>;
  /**
   * Strona z wersjami językowymi (0.9): strony, ekrany, ich wygląd i opisy podstron osobno dla każdego języka
   * (kod języka → treść). `theme` i `settings` zostają wspólne.
   */
  languages?: Record<string, LanguageContent>;
}

/** Część treści zapisana osobno w każdym języku. */
export interface LanguageContent {
  pages?: Record<string, { sections?: unknown[] }>;
  screens?: Record<string, Values>;
  screenStyles?: Record<string, SectionStyle>;
  screenVariants?: Record<string, unknown>;
  pageMeta?: Record<string, unknown>;
}

/** Klucze treści, które strona z wersjami językowymi trzyma osobno dla każdego języka. */
export const LANGUAGE_CONTENT_KEYS = ['pages', 'screens', 'screenStyles', 'screenVariants', 'pageMeta'] as const;

/** Treść połączona z definicjami: każde pole ma wartość, nieznane sekcje i pola są pominięte. */
export interface ResolvedContent {
  theme: Values;
  pages: Record<string, { sections: SectionInstance[] }>;
  screens: Record<string, Values>;
  /** Tylko ekrany z własnymi kolorami. */
  screenStyles: Record<string, SectionStyle>;
  /** Ustawienia strony (puste, gdy strona ma `settings: false`). */
  settings: Values;
  /** Tylko ekrany z wyglądem wybranym z biblioteki. */
  screenVariants: Record<string, VariantValue>;
  /** Tytuł i opis każdej podstrony w wyszukiwarce (puste, gdy strona ma `settings: false`). */
  pageMeta: Record<string, { title: string; description: string }>;
}

export interface SiteManifest {
  contract: string;
  kit: { name: string; version: string };
  name: string;
  /** `sectionColors`: role kolorów sekcji → pole wyglądu (tylko gdy strona pozwala na kolory sekcji). */
  theme: { fields: FieldJson[]; defaults: Values; sectionColors?: Partial<Record<ColorRole, string>> };
  /** Ustawienia strony (0.7): pola do edycji w SMTailor. Brak — strona ich nie obsługuje (starsza biblioteka albo `settings: false`). */
  settings?: { fields: FieldJson[]; defaults: Values };
  /**
   * `colors`: czy sekcja albo ekran może mieć własne kolory; `colorFields`: role, które w tym elemencie zmieniają
   * inne pola wyglądu niż `theme.sectionColors` (gdy element ma własną mapę).
   */
  /** `role`, `roleFields` (0.8): rola elementu ze słownika SMTailor i pola puli roli → pola elementu. */
  sections: {
    type: string;
    label: string;
    description?: string;
    category?: string;
    app: boolean;
    colors: boolean;
    colorFields?: ColorMap;
    role?: string;
    roleFields?: Record<string, string>;
    fields: FieldJson[];
    defaults: Values;
  }[];
  /** `from` (0.8): dawna nazwa ekranu, z której ekran bierze zapisaną treść, dopóki nie ma własnej. */
  screens: {
    type: string;
    label: string;
    description?: string;
    global: boolean;
    colors: boolean;
    colorFields?: ColorMap;
    role?: string;
    roleFields?: Record<string, string>;
    from?: string;
    fields: FieldJson[];
    defaults: Values;
  }[];
  /** Warianty (0.8), które strona umie narysować — z biblioteki podanej w `defineSite({ blocks })`. */
  blocks?: { name: string; version: string; types: { type: string; role: string }[] };
  /**
   * `meta` (0.9): tytuł i opis podstrony w wyszukiwarce na start — jest, gdy stronę da się tak opisać
   * (ma ustawienia strony). `alternates` (0.9): adresy tej podstrony w innych językach.
   */
  pages: {
    id: string;
    path: string;
    title: string;
    group?: string;
    kind: 'sections' | 'screen';
    screen?: string;
    previewPath: string;
    sections?: SectionInstance[];
    meta?: { title: string; description: string };
    alternates?: Record<string, string>;
  }[];
  /** Wersje językowe (0.9): język tego opisu i wszystkie języki strony z adresem strony głównej. */
  language?: string;
  languages?: LanguageDef[];
}

export class SiteDefinitionError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Opis strony ma błędy:\n- ${problems.join('\n- ')}`);
    this.name = 'SiteDefinitionError';
    this.problems = problems;
  }
}

/** Rola elementu i mapa pól puli: znana rola, a w mapie tylko pola, które element ma. */
function checkRole(at: string, element: { role?: unknown; roleFields?: unknown; fields?: FieldMap }, problems: string[]) {
  const { role, roleFields } = element;
  if (role !== undefined && !(SECTION_ROLES as readonly string[]).includes(role as string)) {
    problems.push(`${at}.role: nieznana rola „${String(role)}” (znane: ${SECTION_ROLES.join(', ')})`);
  }
  if (roleFields === undefined) return;
  if (!roleFields || typeof roleFields !== 'object' || Array.isArray(roleFields)) {
    problems.push(`${at}.roleFields: podaj { polePuli: 'poleElementu' }`);
    return;
  }
  if (role === undefined) problems.push(`${at}.roleFields: mapa pól ma sens tylko razem z role`);
  for (const [pool, own] of Object.entries(roleFields as Record<string, unknown>)) {
    if (!ROLE_FIELD_KEY.test(pool)) problems.push(`${at}.roleFields.${pool}: niepoprawna nazwa pola puli`);
    if (typeof own !== 'string' || !Object.prototype.hasOwnProperty.call(element.fields || {}, own)) {
      problems.push(`${at}.roleFields.${pool}: element nie ma pola „${String(own)}”`);
    }
  }
}

/**
 * Pola ustawień strony — stałe, te same w każdej aplikacji (programista podaje najwyżej wartości na start).
 * Dzięki temu SMTailor pokazuje „Ustawienia strony” aplikacji tak samo jak zwykłej strony.
 */
export function siteSettingsFields(def: Pick<SiteDef, 'name' | 'settings'>): FieldMap {
  const own = def.settings && typeof def.settings === 'object' ? def.settings : {};
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    title: field.text('Tytuł strony', { default: text(own.title) || text(def.name), help: 'Nazwa w karcie przeglądarki i w wynikach wyszukiwania.' }),
    description: field.textarea('Opis strony', { default: text(own.description), help: 'Jedno lub dwa zdania dla wyszukiwarek (do ok. 160 znaków).' }),
    favicon: field.image('Ikona strony (w karcie przeglądarki)', { help: 'Kwadratowy obrazek, np. logo. Bez niego strona pokazuje ikonę wbudowaną w aplikację.' }),
    socialImage: field.image('Zdjęcie przy udostępnianiu linku', { help: 'Pokazuje się, gdy ktoś wyśle link do strony na Facebooku, Messengerze albo WhatsAppie. Najlepiej poziome, 1200 × 630.' }),
    indexing: field.toggle('Strona widoczna w wyszukiwarkach', { default: true, help: 'Wyłącz, jeśli strona nie jest jeszcze gotowa — Google i inne wyszukiwarki nie będą jej pokazywać.' }),
    googleVerification: field.text('Kod weryfikacyjny Google', {
      help: 'Z Google Search Console (sposób „Tag HTML”): sam kod albo cały znacznik. Potwierdza, że strona jest Twoja, i pozwala zgłosić mapę strony.',
    }),
  };
}

/** Kod weryfikacyjny wpisany przez właściciela: sam kod albo cały znacznik `<meta … content="kod">`. */
export function verificationCode(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  const fromTag = /content\s*=\s*["']([^"']+)["']/i.exec(text);
  const code = (fromTag ? fromTag[1]! : text).replace(/^google-site-verification[=:]\s*/i, '').trim();
  return /^[A-Za-z0-9_-]{6,200}$/.test(code) ? code : '';
}

/** Skrót tekstu do opisu podstrony: do `max` znaków, ucięty na granicy słowa. */
export function summarize(parts: string[], max = 155): string {
  const text = parts
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' ')
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.!?–—-]+$/, '')}…`;
}

/** Sekcja strony: pola do edycji w SMTailor i komponent, który ją rysuje. */
export function defineSection<D extends Values = Values>(def: SectionDef<D>): SectionDef<D> {
  return def;
}

/** Ekran aplikacji: logika zostaje w kodzie, a teksty i wygląd edytuje się w SMTailor (`useScreen`). */
export function defineScreen(def: ScreenDef): ScreenDef {
  return def;
}

/** Wygląd strony: kolory, czcionka, logo… i zmienne CSS z nich. */
export function defineTheme(def: ThemeDef): ThemeDef {
  return def;
}

function pathPattern(path: string) {
  const parts = path
    .replace(/\/+$/, '')
    .split('/')
    .map((part) => (part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  return new RegExp(`^${parts.join('/') || ''}/?$`);
}

export interface Site {
  readonly name: string;
  readonly def: SiteDef;
  readonly previewOrigins: string[];
  /** Stare adresy → nowe (0.11), sprawdzone: do tras przekierowań w aplikacji (`Object.entries(site.redirects)`). */
  readonly redirects: Record<string, string>;
  section(type: string): SectionDef<any> | undefined;
  screen(type: string): ScreenDef | undefined;
  page(id: string): PageDef | undefined;
  /** Strona dla adresu (np. z routera). */
  pageForPath(path: string): PageDef | undefined;
  /** Treść połączona z definicjami i wartościami domyślnymi. */
  resolve(content?: SiteContent | null): ResolvedContent;
  /** Zmienne CSS wyglądu. */
  css(theme: Values): Record<string, string>;
  /**
   * Wygląd sekcji z własnymi kolorami: zmienne CSS, które różnią się od zmiennych strony, i role ustawione
   * w sekcji. Bez własnych kolorów — puste.
   */
  sectionCss(theme: Values, style?: SectionStyle, type?: string): { vars: Record<string, string>; colors: Partial<Record<ColorRole, string>> };
  /** To samo dla ekranu aplikacji (kolory z `screenStyles`). */
  screenCss(theme: Values, type: string, style?: SectionStyle): { vars: Record<string, string>; colors: Partial<Record<ColorRole, string>> };
  /** Tytuł karty, opis i ikona z ustawień strony; `pageTitle` — tytuł bieżącej podstrony („Koszyk · Sklep”). */
  head(settings?: Values | null, pageTitle?: string | null): SiteHead;
  /**
   * To samo dla podstrony (0.9): jej tytuł i opis z SMTailor mają pierwszeństwo przed ustawieniami strony.
   * Tytuł i opis podane wprost (`pageTitle`, `pageDescription`, np. nazwa i opis produktu) wygrywają z podstroną.
   * Od 0.10 każda podstrona ma własny tytuł i opis także wtedy, gdy właściciel ich nie wpisał: tytuł
   * „Nazwa podstrony · Tytuł strony”, opis z początku treści podstrony.
   */
  pageHead(content: ResolvedContent, pageId?: string | null, pageTitle?: string | null, pageDescription?: string | null): SiteHead;
  /** Język tego opisu (strona z wersjami językowymi) albo null. */
  readonly language: string | null;
  /** Wersje językowe strony; pusta lista — strona w jednym języku. */
  readonly languages: LanguageDef[];
  /** Biblioteka wariantów strony (`defineSite({ blocks })`) albo null. */
  readonly blocks: BlockLibrary | null;
  /**
   * Wariant sekcji do narysowania: jest w bibliotece strony i ma tę samą rolę co sekcja. Inaczej null —
   * sekcja rysuje się po swojemu.
   */
  sectionVariant(instance: Pick<SectionInstance, 'type' | 'variant'>): ResolvedVariant | null;
  /** To samo dla ekranu (wariant z `screenVariants`). */
  screenVariant(type: string, variant?: VariantValue | null): ResolvedVariant | null;
  /**
   * Cztery kolory elementu dla wariantu: kolory strony z pól wyglądu (mapa ról elementu), a na wierzchu
   * własne kolory sekcji albo ekranu. Rola bez pola w wyglądzie ma wartość domyślną.
   */
  blockColors(theme: Values, element: { kind: 'section' | 'screen'; type: string }, style?: SectionStyle): BlockColors;
  /** Opis dla SMTailor: pola sekcji, ekranów i wyglądu, strony i ich sekcje na start. */
  manifest(): SiteManifest;
}

/** Część treści w danym języku (strona z wersjami językowymi); bez niej pusta — strona pokaże treść na start. */
export function languageContent(content: SiteContent | null | undefined, language: string): LanguageContent {
  const all = content && typeof content === 'object' && content.languages && typeof content.languages === 'object' ? content.languages : null;
  const own = all && Object.prototype.hasOwnProperty.call(all, language) ? all[language] : null;
  return own && typeof own === 'object' && !Array.isArray(own) ? own : {};
}

/**
 * Wycinek treści dla jednej podstrony — do przekazania z serwera do przeglądarki (`SiteProvider initialContent`),
 * żeby strona nie niosła treści wszystkich podstron i języków. Zostają: wygląd, ustawienia strony, wybrane strony
 * (`pages`) i ekrany (`screens`; bez listy — wszystkie) w języku `language` (albo całej strony bez języków).
 */
export function sliceContent(
  content: SiteContent | null | undefined,
  options: { language?: string | null; pages?: string[]; screens?: string[] } = {},
): SiteContent | null {
  if (!content || typeof content !== 'object') return null;
  const source: LanguageContent = options.language ? languageContent(content, options.language) : content;
  const pick = <T,>(bag: Record<string, T> | undefined, keys: string[] | undefined): Record<string, T> | undefined => {
    if (!bag || typeof bag !== 'object') return undefined;
    if (!keys) return bag;
    const out: Record<string, T> = {};
    for (const key of keys) if (Object.prototype.hasOwnProperty.call(bag, key)) out[key] = bag[key];
    return out;
  };
  const part: LanguageContent = {
    pages: pick(source.pages, options.pages),
    screens: pick(source.screens, options.screens),
    screenStyles: pick(source.screenStyles, options.screens),
    screenVariants: pick(source.screenVariants, options.screens),
    pageMeta: pick(source.pageMeta, options.pages),
  };
  for (const key of Object.keys(part) as (keyof LanguageContent)[]) if (part[key] === undefined) delete part[key];
  const shared: SiteContent = {
    ...(content.contract ? { contract: content.contract } : {}),
    ...(content.theme ? { theme: content.theme } : {}),
    ...(content.settings ? { settings: content.settings } : {}),
  };
  return options.language ? { ...shared, languages: { [options.language]: part } } : { ...shared, ...part };
}

/**
 * Opis strony aplikacji.
 *
 * ```js
 * export const site = defineSite({
 *   name: 'eKomis',
 *   theme,
 *   sections: [hero, text, contactForm],
 *   screens: [login, layout],
 *   pages: [
 *     { id: 'doradztwo', path: '/doradztwo', title: 'Doradztwo', sections: [{ type: 'hero' }, { type: 'text' }] },
 *     { id: 'login', path: '/login', title: 'Logowanie', screen: 'login' },
 *   ],
 * });
 * ```
 */
/**
 * Czy treść rysuje choć jeden wygląd z biblioteki wariantów (`defineSite({ blocks })`). Wtedy strona potrzebuje
 * CSS biblioteki: przeglądarka dokłada go do `<head>`, serwer strony (0.11) podaje go od razu w HTML.
 */
export function usesBlocks(site: Site, content: ResolvedContent): boolean {
  if (!site.blocks) return false;
  if (Object.keys(content.screenVariants).some((type) => site.screenVariant(type, content.screenVariants[type]))) return true;
  return Object.values(content.pages).some((page) => page.sections.some((section) => section.variant && site.sectionVariant(section)));
}

export function defineSite(def: SiteDef): Site {
  const problems: string[] = [];
  if (!def || typeof def !== 'object') throw new SiteDefinitionError(['defineSite potrzebuje opisu strony']);
  if (!def.name) problems.push('name: podaj nazwę strony');

  const sections = new Map<string, SectionDef<any>>();
  for (const section of def.sections || []) {
    const at = `sections.${section?.type}`;
    if (!section || !TYPE_NAME.test(section.type || '')) {
      problems.push(`${at}: type ma składać się z małych liter, cyfr i myślników`);
      continue;
    }
    if (sections.has(section.type)) problems.push(`${at}: sekcja jest zdefiniowana dwa razy`);
    if (!section.label) problems.push(`${at}: podaj label`);
    if (typeof section.render !== 'function' && typeof section.render !== 'object') problems.push(`${at}: podaj render (komponent React)`);
    checkFields(at, section.fields || {}, problems);
    checkRole(at, section, problems);
    sections.set(section.type, section);
  }

  const screens = new Map<string, ScreenDef>();
  for (const screen of def.screens || []) {
    const at = `screens.${screen?.type}`;
    if (!screen || !TYPE_NAME.test(screen.type || '')) {
      problems.push(`${at}: type ma składać się z małych liter, cyfr i myślników`);
      continue;
    }
    if (screens.has(screen.type)) problems.push(`${at}: ekran jest zdefiniowany dwa razy`);
    if (!screen.label) problems.push(`${at}: podaj label`);
    checkFields(at, screen.fields || {}, problems);
    checkRole(at, screen, problems);
    if (screen.from !== undefined && (!TYPE_NAME.test(String(screen.from)) || screen.from === screen.type)) {
      problems.push(`${at}.from: podaj dawną nazwę ekranu (małe litery, cyfry i myślniki), inną niż obecna`);
    }
    screens.set(screen.type, screen);
  }

  // Biblioteka wariantów: tylko kształt — treść i wygląd wariantów są sprawą biblioteki.
  const blocks = def.blocks ?? null;
  if (blocks !== null) {
    if (typeof blocks !== 'object' || Array.isArray(blocks)) problems.push('blocks: podaj bibliotekę wariantów { name, version, css, types } albo pomiń');
    else {
      if (!blocks.name || typeof blocks.name !== 'string') problems.push('blocks.name: podaj nazwę biblioteki');
      if (!blocks.version || typeof blocks.version !== 'string') problems.push('blocks.version: podaj wersję biblioteki');
      if (typeof blocks.css !== 'string') problems.push('blocks.css: podaj CSS wariantów (może być pusty)');
      if (!blocks.types || typeof blocks.types !== 'object' || Array.isArray(blocks.types)) problems.push('blocks.types: podaj warianty { typ: { role, Component } }');
      else {
        for (const [type, block] of Object.entries(blocks.types)) {
          const at = `blocks.types.${type}`;
          if (!VARIANT_TYPE.test(type)) problems.push(`${at}: niepoprawna nazwa wariantu`);
          if (!block || typeof block !== 'object') problems.push(`${at}: podaj { role, Component }`);
          else {
            if (!block.role || typeof block.role !== 'string') problems.push(`${at}.role: podaj rolę wariantu`);
            if (!block.Component || (typeof block.Component !== 'function' && typeof block.Component !== 'object')) problems.push(`${at}.Component: podaj komponent React`);
          }
        }
      }
    }
  }

  const themeFields = def.theme?.fields || {};
  checkFields('theme', themeFields, problems);
  if (def.settings !== undefined && def.settings !== false && (typeof def.settings !== 'object' || def.settings === null)) {
    problems.push('settings: podaj { title, description } albo false');
  }
  const settingsFields = def.settings === false ? null : siteSettingsFields(def);
  const colorMap = (at: string, raw: unknown): ColorMap => {
    const out: ColorMap = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const [role, key] of Object.entries(raw as Record<string, unknown>)) {
      if (!(COLOR_ROLES as readonly string[]).includes(role)) problems.push(`${at}.${role}: nieznana rola (${COLOR_ROLES.join(', ')})`);
      else if (themeFields[key as string]?.type !== 'color') problems.push(`${at}.${role}: „${key}” ma być polem koloru wyglądu`);
      else out[role as ColorRole] = key as string;
    }
    return out;
  };
  const sectionColors = colorMap('theme.sectionColors', def.theme?.sectionColors);
  const hasSectionColors = Object.keys(sectionColors).length > 0;
  // Mapa ról elementu: mapa strony z własnymi zmianami; `colors: false` — bez kolorów.
  const mapOf = (at: string, colors: boolean | ColorMap | undefined): ColorMap => {
    if (colors === false) return {};
    const own = typeof colors === 'object' ? colorMap(`${at}.colors`, colors) : {};
    return { ...sectionColors, ...own };
  };
  const sectionMaps = new Map<string, ColorMap>([...sections.values()].map((s) => [s.type, mapOf(`sections.${s.type}`, s.colors)]));
  const screenMaps = new Map<string, ColorMap>([...screens.values()].map((s) => [s.type, mapOf(`screens.${s.type}`, s.colors)]));

  // Wersje językowe: lista języków i język tego opisu.
  const languages: LanguageDef[] = [];
  const languageCodes = new Set<string>();
  if (def.languages !== undefined) {
    if (!Array.isArray(def.languages) || !def.languages.length) problems.push('languages: podaj listę języków [{ code, label, path }] albo pomiń');
    else {
      for (const item of def.languages) {
        const at = `languages.${item?.code}`;
        if (!item || typeof item !== 'object' || !LANGUAGE_CODE.test(String(item.code || ''))) {
          problems.push(`${at}: code ma być kodem języka małymi literami, np. pl, en, pt-br`);
          continue;
        }
        if (languageCodes.has(item.code)) problems.push(`${at}: język jest podany dwa razy`);
        if (!item.label || typeof item.label !== 'string') problems.push(`${at}: podaj label (nazwę języka)`);
        if (typeof item.path !== 'string' || !item.path.startsWith('/')) problems.push(`${at}: path (strona główna w tym języku) ma zaczynać się od /`);
        languageCodes.add(item.code);
        languages.push({ code: item.code, label: String(item.label || item.code), path: String(item.path || '/') });
      }
    }
    if (!def.language) problems.push('language: podaj język tego opisu (jeden z languages)');
    else if (!languageCodes.has(def.language)) problems.push(`language: nie ma języka „${def.language}” w languages`);
  } else if (def.language !== undefined) {
    problems.push('language: język ma sens tylko razem z languages');
  }
  const language = languages.length && def.language && languageCodes.has(def.language) ? def.language : null;

  const pages = new Map<string, PageDef>();
  const paths = new Set<string>();
  for (const page of def.pages || []) {
    const at = `pages.${page?.id}`;
    if (!page || !TYPE_NAME.test(page.id || '')) {
      problems.push(`${at}: id ma składać się z małych liter, cyfr i myślników`);
      continue;
    }
    if (pages.has(page.id)) problems.push(`${at}: strona jest zdefiniowana dwa razy`);
    if (typeof page.path !== 'string' || !page.path.startsWith('/')) problems.push(`${at}: path ma zaczynać się od /`);
    else if (paths.has(page.path)) problems.push(`${at}: adres ${page.path} ma już inna strona`);
    else paths.add(page.path);
    if (!page.title) problems.push(`${at}: podaj title`);
    if (page.screen && page.sections) problems.push(`${at}: strona ma albo screen, albo sections`);
    if (!page.screen && !page.sections) problems.push(`${at}: podaj screen (ekran aplikacji) albo sections (sekcje)`);
    if (page.screen && !screens.has(page.screen)) problems.push(`${at}: nie ma ekranu „${page.screen}”`);
    for (const section of page.sections || []) {
      if (!sections.has(section?.type)) problems.push(`${at}: nie ma sekcji „${section?.type}”`);
    }
    if (page.path?.includes('/:') && !page.previewPath) problems.push(`${at}: adres z :fragmentem potrzebuje previewPath do podglądu`);
    if (page.meta !== undefined) {
      if (!page.meta || typeof page.meta !== 'object' || Array.isArray(page.meta)) problems.push(`${at}.meta: podaj { title, description }`);
      else if (def.settings === false) problems.push(`${at}.meta: strona z settings: false sama pilnuje tytułów — usuń meta`);
      else {
        for (const key of ['title', 'description'] as const) {
          if (page.meta[key] !== undefined && typeof page.meta[key] !== 'string') problems.push(`${at}.meta.${key}: podaj tekst`);
        }
      }
    }
    if (page.index !== undefined && typeof page.index !== 'boolean') problems.push(`${at}.index: podaj true albo false`);
    if (page.alternates !== undefined) {
      if (!page.alternates || typeof page.alternates !== 'object' || Array.isArray(page.alternates)) problems.push(`${at}.alternates: podaj { kodJęzyka: '/adres' }`);
      else {
        for (const [code, path] of Object.entries(page.alternates)) {
          if (!languageCodes.has(code)) problems.push(`${at}.alternates.${code}: nie ma takiego języka w languages`);
          if (typeof path !== 'string' || !path.startsWith('/')) problems.push(`${at}.alternates.${code}: adres ma zaczynać się od /`);
        }
      }
    }
    pages.set(page.id, page);
  }
  if (!pages.size) problems.push('pages: podaj co najmniej jedną stronę');
  const redirects: Record<string, string> = {};
  for (const [from, to] of Object.entries(def.redirects || {})) {
    const old = from.length > 1 ? from.replace(/\/+$/, '') : from;
    if (!/^\/[^?#\s]+$/.test(old) || old.includes(':')) problems.push(`redirects["${from}"]: stary adres zaczyna się od „/” i nie ma parametrów ani „?”`);
    else if (typeof to !== 'string' || !(/^\/(?!\/)[^\s]*$/.test(to) || /^https?:\/\/[^\s]+$/i.test(to))) problems.push(`redirects["${from}"]: nowy adres to „/…” albo pełny adres https://…`);
    else if (to.split(/[?#]/)[0] === old) problems.push(`redirects["${from}"]: stary i nowy adres są takie same`);
    else if ([...pages.values()].some((page) => !page.path.includes(':') && (page.path.length > 1 ? page.path.replace(/\/+$/, '') : page.path) === old)) problems.push(`redirects["${from}"]: pod tym adresem jest podstrona — stary adres nie może być adresem strony`);
    else redirects[old] = to;
  }
  if (problems.length) throw new SiteDefinitionError(problems);

  const patterns = [...pages.values()].map((page) => ({ page, pattern: pathPattern(page.path) }));
  const previewOrigins = def.previewOrigins?.length ? [...def.previewOrigins] : [...DEFAULT_PREVIEW_ORIGINS];

  const defaultSections = (page: PageDef): SectionInstance[] =>
    (page.sections || []).map((s, index) => ({ id: `${s.type}-${index + 1}`, type: s.type, data: sanitizeValues(sections.get(s.type)!.fields, s.data) }));

  const EMPTY: ColorMap = {};
  const hasRoles = (map: ColorMap | undefined) => Boolean(map && Object.keys(map).length);
  const ownMap = (colors: boolean | ColorMap | undefined) => (typeof colors === 'object' ? { ...colors } : undefined);

  // Tylko kolory #RRGGBB i tylko role, które element obsługuje.
  const styleFor = (map: ColorMap, raw: unknown): SectionStyle | undefined => {
    if (!hasRoles(map) || !raw || typeof raw !== 'object') return undefined;
    const colors = (raw as { colors?: unknown }).colors;
    if (!colors || typeof colors !== 'object') return undefined;
    const clean: Partial<Record<ColorRole, string>> = {};
    for (const role of Object.keys(map) as ColorRole[]) {
      const value = safeColor((colors as Record<string, unknown>)[role]);
      if (value) clean[role] = value;
    }
    return Object.keys(clean).length ? { colors: clean } : undefined;
  };
  const sectionStyle = (section: SectionDef<any>, raw: unknown) => styleFor(sectionMaps.get(section.type) || EMPTY, raw);

  // Zmienne CSS, które różnią się od zmiennych strony, gdy pola wyglądu z mapy mają kolory elementu.
  const cssFor = (theme: Values, style: SectionStyle | undefined, map: ColorMap) => {
    const colors = style?.colors || {};
    const overrides: Values = {};
    const used: Partial<Record<ColorRole, string>> = {};
    for (const role of Object.keys(map) as ColorRole[]) {
      const value = safeColor(colors[role]);
      if (!value) continue;
      overrides[map[role]!] = value;
      used[role] = value;
    }
    if (!Object.keys(used).length) return { vars: {}, colors: {} };
    const base = site.css(theme);
    const next = site.css({ ...theme, ...overrides });
    const vars: Record<string, string> = {};
    for (const [key, value] of Object.entries(next)) if (base[key] !== value) vars[key] = value;
    return { vars, colors: used };
  };

  const resolveSections = (page: PageDef, stored: unknown): SectionInstance[] => {
    if (!Array.isArray(stored)) return defaultSections(page);
    const seen = new Set<string>();
    const out: SectionInstance[] = [];
    for (const raw of stored.slice(0, MAX_SECTIONS)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as { id?: unknown; type?: unknown; data?: unknown; hidden?: unknown; style?: unknown; variant?: unknown };
      const section = typeof item.type === 'string' ? sections.get(item.type) : undefined;
      if (!section) continue;
      let id = typeof item.id === 'string' && SECTION_ID.test(item.id) ? item.id : `${section.type}-${out.length + 1}`;
      while (seen.has(id)) id = `${id}x`;
      seen.add(id);
      const style = sectionStyle(section, item.style);
      const variant = cleanVariant(item.variant);
      out.push({
        id,
        type: section.type,
        data: sanitizeValues(section.fields, item.data),
        ...(item.hidden === true ? { hidden: true } : {}),
        ...(style ? { style } : {}),
        ...(variant ? { variant } : {}),
      });
    }
    return out;
  };

  // Wariant do narysowania: element ma rolę, biblioteka ma ten typ i jest on tej samej roli.
  const usableVariant = (role: string | undefined, variant: VariantValue | null | undefined): ResolvedVariant | null => {
    if (!role || !blocks || !variant) return null;
    const block = Object.prototype.hasOwnProperty.call(blocks.types, variant.type) ? blocks.types[variant.type] : undefined;
    if (!block || block.role !== role) return null;
    const data = variant.data && Object.keys(variant.data).length ? variant.data : block.defaults ? block.defaults() : {};
    return { type: variant.type, data, block };
  };
  const roleJson = (element: { role?: string; roleFields?: Record<string, string> }) => ({
    ...(element.role ? { role: element.role } : {}),
    ...(element.role && element.roleFields && Object.keys(element.roleFields).length ? { roleFields: { ...element.roleFields } } : {}),
  });

  // Tytuł i opis podstrony: zapisane w SMTailor, a bez nich wartości na start z opisu strony.
  // Wartość z kodu przechodzi bez zmian (strona przenoszona na site-kit zachowuje tytuły i opisy co do znaku);
  // wartość z edytora traci tylko łamania linii i powtórzone spacje. Twarde spacje zostają.
  const metaLine = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/[ \t\r\n]+/g, ' ').trim().slice(0, max) : '');
  const pageMeta = (page: PageDef, stored: unknown) => {
    const saved = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
    const pick = (key: 'title' | 'description', max: number) =>
      typeof saved[key] === 'string' ? metaLine(saved[key], max) : typeof page.meta?.[key] === 'string' ? (page.meta[key] as string) : '';
    return { title: pick('title', 300), description: pick('description', 1000) };
  };

  // Strona główna: adres `/` albo strona główna tego języka.
  const trimSlash = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path) || '/';
  const homePath = trimSlash(language ? languages.find((item) => item.code === language)?.path || '/' : '/');
  const isHome = (page: PageDef) => trimSlash(page.path) === homePath;
  // Początek treści podstrony (dłuższe teksty sekcji albo ekranu) — opis dla wyszukiwarek, gdy właściciel go nie wpisał.
  const pageSummary = (page: PageDef, content: ResolvedContent): string => {
    const texts: string[] = [];
    const collect = (fields: FieldMap, data: Values | undefined) => {
      for (const [key, item] of Object.entries(fields)) {
        const value = data?.[key];
        if (item.type === 'textarea' && typeof value === 'string' && value.trim()) texts.push(value);
      }
    };
    if (page.sections) {
      for (const instance of content.pages?.[page.id]?.sections || []) {
        if (instance.hidden) continue;
        const section = sections.get(instance.type);
        if (section) collect(section.fields, instance.data);
        if (texts.join(' ').length > 200) break;
      }
    } else if (page.screen) {
      const screen = screens.get(page.screen);
      if (screen) collect(screen.fields, content.screens?.[page.screen]);
    }
    return summarize(texts);
  };

  const site: Site = {
    name: def.name,
    def,
    previewOrigins,
    redirects,
    section: (type) => sections.get(type),
    screen: (type) => screens.get(type),
    page: (id) => pages.get(id),
    pageForPath(path) {
      const clean = String(path || '/').split(/[?#]/)[0] || '/';
      return patterns.find(({ pattern }) => pattern.test(clean))?.page;
    },
    resolve(content) {
      const whole = content && typeof content === 'object' ? content : {};
      // Strona z wersjami językowymi: strony i ekrany tego języka; wygląd i ustawienia są wspólne.
      const raw: LanguageContent = language ? languageContent(whole, language) : whole;
      const out: ResolvedContent = {
        theme: sanitizeValues(themeFields, whole.theme),
        pages: {},
        screens: {},
        screenStyles: {},
        settings: settingsFields ? sanitizeValues(settingsFields, whole.settings) : {},
        screenVariants: {},
        pageMeta: {},
      };
      const rawScreens: Record<string, unknown> = raw.screens && typeof raw.screens === 'object' ? raw.screens : {};
      const rawStyles: Record<string, unknown> = raw.screenStyles && typeof raw.screenStyles === 'object' ? raw.screenStyles : {};
      const rawVariants: Record<string, unknown> = raw.screenVariants && typeof raw.screenVariants === 'object' ? raw.screenVariants : {};
      const rawMeta: Record<string, unknown> = raw.pageMeta && typeof raw.pageMeta === 'object' ? raw.pageMeta : {};
      for (const page of pages.values()) {
        if (page.sections) out.pages[page.id] = { sections: resolveSections(page, raw.pages?.[page.id]?.sections) };
        if (settingsFields) out.pageMeta[page.id] = pageMeta(page, rawMeta[page.id]);
      }
      for (const screen of screens.values()) {
        // Ekran bez własnej zapisanej treści bierze ją spod dawnej nazwy (`from`); kolory też, gdy nie ma własnych.
        const has = (bag: Record<string, unknown>) => bag[screen.type] !== undefined && bag[screen.type] !== null;
        const own = has(rawScreens) || !screen.from;
        out.screens[screen.type] = sanitizeValues(screen.fields, rawScreens[own ? screen.type : screen.from!]);
        const style = styleFor(screenMaps.get(screen.type) || EMPTY, rawStyles[own || has(rawStyles) ? screen.type : screen.from!]);
        if (style) out.screenStyles[screen.type] = style;
        const variant = cleanVariant(rawVariants[screen.type]);
        if (variant) out.screenVariants[screen.type] = variant;
      }
      return out;
    },
    css(theme) {
      const vars = def.theme?.css ? def.theme.css(theme) : {};
      return Object.fromEntries(
        Object.entries(vars || {})
          .filter(([key, value]) => key.startsWith('--') && value !== null && value !== undefined && value !== '')
          .map(([key, value]) => [key, String(value).replace(/[;{}<>]/g, '')]),
      );
    },
    sectionCss(theme, style, type) {
      return cssFor(theme, style, type ? sectionMaps.get(type) || EMPTY : sectionColors);
    },
    screenCss(theme, type, style) {
      return cssFor(theme, style, screenMaps.get(type) || EMPTY);
    },
    blocks,
    sectionVariant(instance) {
      return usableVariant(sections.get(instance?.type)?.role, instance?.variant);
    },
    screenVariant(type, variant) {
      return usableVariant(screens.get(type)?.role, variant);
    },
    blockColors(theme, element, style) {
      const own = (element.kind === 'section' ? sectionMaps.get(element.type) : screenMaps.get(element.type)) || EMPTY;
      // Element bez własnych kolorów (`colors: false`) i tak dostaje kolory strony.
      const map = hasRoles(own) ? own : sectionColors;
      const set = styleFor(own, style)?.colors || {};
      const out: BlockColors = { ...BLOCK_COLOR_DEFAULTS };
      for (const role of COLOR_ROLES) {
        const key = map[role];
        const value = set[role] || safeColor(key ? theme?.[key] : undefined);
        if (value) out[role] = value;
      }
      return out;
    },
    language,
    languages,
    pageHead(content, pageId, pageTitle, pageDescription) {
      const page = pageId ? pages.get(pageId) : undefined;
      const meta = pageId ? content?.pageMeta?.[pageId] : undefined;
      const direct = typeof pageTitle === 'string' && pageTitle.trim() !== '';
      const home = page ? isHome(page) : true;
      // Tytuł (0.10): podany wprost (np. nazwa produktu) → tytuł podstrony z SMTailor albo z kodu → nazwa
      // podstrony z opisu strony (każda podstrona ma własny tytuł) → tytuł strony (strona główna).
      const own = direct ? '' : meta?.title || '';
      const base = site.head(content?.settings, direct ? pageTitle : own || home || !page ? null : page.title);
      const given = typeof pageDescription === 'string' ? pageDescription.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
      // Opis: podany wprost → opis podstrony → strona główna: opis strony, inne: początek treści podstrony.
      const summary = page && content ? pageSummary(page, content) : '';
      // Każda podstrona ma własny opis (0.11): gdy nie ma czego streścić (formularz, lista) albo tytuł podano wprost
      // bez opisu (produkt, wpis) — „Nazwa — opis”, a nie ten sam opis co strona główna.
      const label = direct ? pageTitle!.replace(/\s+/g, ' ').trim() : home || !page ? '' : meta?.title || page.title;
      const named = direct && label !== (meta?.title || page?.title || '');
      const withLabel = (text: string) => (text && label ? summarize([`${label} — ${text}`]) : text);
      let description: string;
      if (given) description = given;
      else if (named) description = withLabel(meta?.description || summary || base.description);
      else if (meta?.description) description = meta.description;
      else if (home) description = base.description || summary;
      else description = summary || withLabel(base.description);
      return { ...base, title: own || base.title, description };
    },
    head(settings, pageTitle) {
      const values = settingsFields ? sanitizeValues(settingsFields, settings) : {};
      const line = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
      const base = line(values.title, 120) || def.name;
      const page = line(pageTitle, 120);
      const url = (value: unknown) => (value && typeof value === 'object' ? String((value as { url?: unknown }).url || '') : '');
      return {
        title: page && page !== base ? `${page} · ${base}` : base,
        description: line(values.description, 300),
        icon: url(values.favicon),
        image: url(values.socialImage),
        indexing: values.indexing !== false,
        googleVerification: verificationCode(values.googleVerification),
      };
    },
    manifest() {
      return {
        contract: SITE_CONTRACT,
        kit: { name: '@smtailor/site-kit', version: KIT_VERSION },
        name: def.name,
        theme: { fields: fieldsJson(themeFields), defaults: defaultValues(themeFields), ...(hasSectionColors ? { sectionColors: { ...sectionColors } } : {}) },
        ...(settingsFields ? { settings: { fields: fieldsJson(settingsFields), defaults: defaultValues(settingsFields) } } : {}),
        sections: [...sections.values()].map((s) => ({
          type: s.type,
          label: s.label,
          ...(s.description ? { description: s.description } : {}),
          ...(s.category ? { category: s.category } : {}),
          app: Boolean(s.app),
          colors: hasRoles(sectionMaps.get(s.type)),
          ...(ownMap(s.colors) && hasRoles(sectionMaps.get(s.type)) ? { colorFields: ownMap(s.colors) } : {}),
          ...roleJson(s),
          fields: fieldsJson(s.fields || {}),
          defaults: defaultValues(s.fields || {}),
        })),
        screens: [...screens.values()].map((s) => ({
          type: s.type,
          label: s.label,
          ...(s.description ? { description: s.description } : {}),
          global: Boolean(s.global),
          colors: hasRoles(screenMaps.get(s.type)),
          ...(ownMap(s.colors) && hasRoles(screenMaps.get(s.type)) ? { colorFields: ownMap(s.colors) } : {}),
          ...roleJson(s),
          ...(s.from ? { from: s.from } : {}),
          fields: fieldsJson(s.fields || {}),
          defaults: defaultValues(s.fields || {}),
        })),
        pages: [...pages.values()].map((page) => ({
          id: page.id,
          path: page.path,
          title: page.title,
          ...(page.group ? { group: page.group } : {}),
          kind: page.screen ? ('screen' as const) : ('sections' as const),
          ...(page.screen ? { screen: page.screen } : { sections: defaultSections(page) }),
          previewPath: page.previewPath || page.path,
          ...(settingsFields ? { meta: pageMeta(page, undefined) } : {}),
          ...(page.alternates && Object.keys(page.alternates).length ? { alternates: { ...page.alternates } } : {}),
        })),
        ...(language ? { language, languages: languages.map((item) => ({ ...item })) } : {}),
        ...(blocks
          ? { blocks: { name: blocks.name, version: blocks.version, types: Object.entries(blocks.types).map(([type, block]) => ({ type, role: block.role })) } }
          : {}),
      };
    },
  };
  return site;
}
