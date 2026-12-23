export interface ListQuery {
  q?: string;
  page: number;
  pageSize: number;
  sort?: string;
  view: 'active' | 'trash';
  filters: Record<string, string | Record<string, string>>;
  ids?: string[];
  /** Rekordy powiązane z innym rekordem: `parent[pole]=id` (zakładka „related”). */
  parent?: { field: string; id: string };
}

/**
 * Odczyt parametrów listy z adresu, niezależnie od parsera zapytań Express 4/5.
 * `filter[rocznik]=2019`, `filter[dataWprowadzenia][gte]=2020-01-01`, `sort=-marka`, `page=2`.
 */
export function parseListQuery(url: string, defaults: { pageSize: number; maxPageSize?: number }): ListQuery {
  const queryString = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
  const params = new URLSearchParams(queryString);
  const filters: ListQuery['filters'] = {};
  const maxPageSize = defaults.maxPageSize ?? 100;

  for (const [key, value] of params) {
    const match = /^filter\[([^\]]+)\](?:\[([a-z]+)\])?$/.exec(key);
    if (!match) continue;
    const [, name, op] = match;
    if (op) {
      const current = filters[name];
      const obj = typeof current === 'object' && current ? current : {};
      obj[op] = value;
      filters[name] = obj;
    } else {
      filters[name] = value;
    }
  }

  const page = Math.max(1, Math.floor(Number(params.get('page')) || 1));
  const requestedSize = Math.floor(Number(params.get('pageSize')) || defaults.pageSize);
  const pageSize = Math.min(maxPageSize, Math.max(1, requestedSize));
  const q = params.get('q')?.trim() || undefined;
  const sort = params.get('sort')?.trim() || undefined;
  const view = params.get('view') === 'trash' ? 'trash' : 'active';
  const idsRaw = params.get('ids');
  const ids = idsRaw ? idsRaw.split(',').map((s) => s.trim()).filter(Boolean).slice(0, maxPageSize) : undefined;

  let parent: ListQuery['parent'];
  for (const [key, value] of params) {
    const match = /^parent\[([^\]]+)\]$/.exec(key);
    if (match && value.trim()) parent = { field: match[1], id: value.trim() };
  }

  return { q, page, pageSize, sort, view, filters, ...(ids ? { ids } : {}), ...(parent ? { parent } : {}) };
}
