// Rysowanie strony bez przeglądarki (0.9): komponenty serwera (Next.js, Remix, zwykłe renderToString).
// Nie ma tu kontekstu ani hooków Reacta — moduł da się wczytać w komponencie serwera. Strona dla odwiedzających
// powstaje wtedy w całości na serwerze (zero dodatkowego JavaScriptu), a `SiteProvider` z `@smtailor/site-kit/react`
// jest potrzebny tylko w podglądzie edytora SMTailor.
import type { ReactElement } from 'react';
import type { BlockContext, ResolvedContent, Site } from './define.js';

/** Atrybuty elementu z własnymi kolorami: zmienne CSS i `data-smtailor-colors` z ustawionymi rolami. */
export function colorProps(look: { vars: Record<string, string>; colors: Partial<Record<string, string>> }): {
  'data-smtailor-colors'?: string;
  style?: Record<string, string>;
} {
  const roles = Object.keys(look.colors);
  if (!roles.length) return {};
  const style: Record<string, string> = { ...look.vars };
  if (look.colors.background) style.backgroundColor = look.colors.background;
  if (look.colors.text) style.color = look.colors.text;
  return { 'data-smtailor-colors': roles.join(' '), style };
}

export interface StaticSectionsProps {
  site: Site;
  /** Treść połączona z definicjami: `site.resolve(opublikowanaTreść)`. */
  content: ResolvedContent;
  /** Identyfikator strony z sekcjami. */
  page: string;
  /** Dodatki aplikacji dla wariantów z biblioteki (jak `blockContext` w `SiteProvider`). */
  blockContext?: Partial<BlockContext>;
}

/**
 * Sekcje strony w kolejności ustawionej w SMTailor — to samo, co `Sections`, ale bez `SiteProvider`: do
 * komponentów serwera. Ukryte sekcje są pominięte. Komponent sekcji dostaje `content` (całą treść), więc
 * teksty ekranów bierze z `content.screens`, bez `useScreen`.
 *
 * ```jsx
 * const content = site.resolve(await opublikowanaTresc());
 * return <StaticSections site={site} content={content} page="home" />;
 * ```
 */
export function StaticSections({ site, content, page, blockContext }: StaticSectionsProps): ReactElement {
  if (!site.page(page)?.sections) throw new Error(`Strona „${page}” nie ma sekcji (ma screen albo jej nie ma).`);
  const items = (content.pages[page]?.sections || []).filter((item) => !item.hidden);
  return (
    <>
      {items.map((instance, index) => {
        const def = site.section(instance.type);
        if (!def) return null;
        const variant = site.sectionVariant(instance);
        if (variant) {
          const Block = variant.block.Component;
          const colors = site.blockColors(content.theme, { kind: 'section', type: instance.type }, instance.style);
          return (
            <div key={instance.id} className="smtailor-section" data-section-type={instance.type} data-block-type={variant.type}>
              <Block id={instance.id} data={variant.data} colors={colors} context={{ ...(blockContext || {}), preview: false }} />
            </div>
          );
        }
        const Render = def.render;
        const look = site.sectionCss(content.theme, instance.style, instance.type);
        return (
          <div key={instance.id} className="smtailor-section" data-section-type={instance.type} {...colorProps(look)}>
            <Render id={instance.id} data={instance.data} page={page} preview={false} content={content} heading={index === 0 ? 'h1' : 'h2'} />
          </div>
        );
      })}
    </>
  );
}
