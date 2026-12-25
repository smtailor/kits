import type { ComponentType } from 'react';
import { checkFields, defaultValues, field, fieldsJson, safeColor, sanitizeValues, type FieldJson, type FieldMap } from './fields.js';
import { COLOR_ROLES, DEFAULT_PREVIEW_ORIGINS, KIT_VERSION, SITE_CONTRACT, type ColorRole } from './protocol.js';

const TYPE_NAME = /^[a-z][a-z0-9-]{0,59}$/;
const SECTION_ID = /^[A-Za-z0-9_-]{1,60}$/;
const MAX_SECTIONS = 60;

export type Values = Record<string, any>;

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
}

export interface SiteDef {
  name: string;
  /**
   * Ustawienia strony — te same w każdej aplikacji: tytuł, opis i ikona w karcie przeglądarki. Właściciel
   * zmienia je w SMTailor („Ustawienia strony”), a `SiteProvider` wpisuje do dokumentu. Tu można podać
   * wartości na start; `false` — aplikacja sama pilnuje tytułu i ikony (blok znika z SMTailor).
   */
  settings?: false | SiteSettingsDef;
  theme?: ThemeDef;
  sections?: SectionDef<any>[];
  screens?: ScreenDef[];
  pages: PageDef[];
  /**
   * Adresy edytora, który może pokazywać podgląd strony (postMessage). `*` zastępuje subdomenę albo port.
   * Domyślnie SMTailor: https://smtailor.com i https://*.smtailor.com.
   */
  previewOrigins?: string[];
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
}

/** Treść połączona z definicjami: każde pole ma wartość, nieznane sekcje i pola są pominięte. */
export interface ResolvedContent {
  theme: Values;
  pages: Record<string, { sections: SectionInstance[] }>;
  screens: Record<string, Values>;
  /** Tylko ekrany z własnymi kolorami. */
  screenStyles: Record<string, SectionStyle>;
  /** Ustawienia strony (puste, gdy strona ma `settings: false`). */
  settings: Values;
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
  sections: { type: string; label: string; description?: string; category?: string; app: boolean; colors: boolean; colorFields?: ColorMap; fields: FieldJson[]; defaults: Values }[];
  screens: { type: string; label: string; description?: string; global: boolean; colors: boolean; colorFields?: ColorMap; fields: FieldJson[]; defaults: Values }[];
  pages: { id: string; path: string; title: string; group?: string; kind: 'sections' | 'screen'; screen?: string; previewPath: string; sections?: SectionInstance[] }[];
}

export class SiteDefinitionError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Opis strony ma błędy:\n- ${problems.join('\n- ')}`);
    this.name = 'SiteDefinitionError';
    this.problems = problems;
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
  };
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
  /** Opis dla SMTailor: pola sekcji, ekranów i wyglądu, strony i ich sekcje na start. */
  manifest(): SiteManifest;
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
    screens.set(screen.type, screen);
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
    pages.set(page.id, page);
  }
  if (!pages.size) problems.push('pages: podaj co najmniej jedną stronę');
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
      const item = raw as { id?: unknown; type?: unknown; data?: unknown; hidden?: unknown; style?: unknown };
      const section = typeof item.type === 'string' ? sections.get(item.type) : undefined;
      if (!section) continue;
      let id = typeof item.id === 'string' && SECTION_ID.test(item.id) ? item.id : `${section.type}-${out.length + 1}`;
      while (seen.has(id)) id = `${id}x`;
      seen.add(id);
      const style = sectionStyle(section, item.style);
      out.push({
        id,
        type: section.type,
        data: sanitizeValues(section.fields, item.data),
        ...(item.hidden === true ? { hidden: true } : {}),
        ...(style ? { style } : {}),
      });
    }
    return out;
  };

  const site: Site = {
    name: def.name,
    def,
    previewOrigins,
    section: (type) => sections.get(type),
    screen: (type) => screens.get(type),
    page: (id) => pages.get(id),
    pageForPath(path) {
      const clean = String(path || '/').split(/[?#]/)[0] || '/';
      return patterns.find(({ pattern }) => pattern.test(clean))?.page;
    },
    resolve(content) {
      const raw = content && typeof content === 'object' ? content : {};
      const out: ResolvedContent = {
        theme: sanitizeValues(themeFields, raw.theme),
        pages: {},
        screens: {},
        screenStyles: {},
        settings: settingsFields ? sanitizeValues(settingsFields, raw.settings) : {},
      };
      for (const page of pages.values()) {
        if (page.sections) out.pages[page.id] = { sections: resolveSections(page, raw.pages?.[page.id]?.sections) };
      }
      for (const screen of screens.values()) {
        out.screens[screen.type] = sanitizeValues(screen.fields, raw.screens?.[screen.type]);
        const style = styleFor(screenMaps.get(screen.type) || EMPTY, raw.screenStyles?.[screen.type]);
        if (style) out.screenStyles[screen.type] = style;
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
    head(settings, pageTitle) {
      const values = settingsFields ? sanitizeValues(settingsFields, settings) : {};
      const line = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
      const base = line(values.title, 120) || def.name;
      const page = line(pageTitle, 120);
      const icon = values.favicon && typeof values.favicon === 'object' ? String((values.favicon as { url?: unknown }).url || '') : '';
      return { title: page && page !== base ? `${page} · ${base}` : base, description: line(values.description, 300), icon };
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
        })),
      };
    },
  };
  return site;
}
