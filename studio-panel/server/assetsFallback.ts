import { getSecretValue } from './secretsStore.js';

export interface NormalizedAssetItem {
  id: string;
  name: string;
  category: string;
  imageUrl: string;
  thumbnailUrl: string;
  path: string;
  metadata: Record<string, unknown>;
}

/**
 * Normalize an asset object coming from MCP or external stock APIs to match
 * the native Rust panel's AssetItem struct (camelCase).
 */
export function normalizeAssetItem(raw: Record<string, unknown>, fallbackCategory = ''): NormalizedAssetItem {
  const url = String(raw.imageUrl || raw.assetUrl || raw.url || raw.download_url || '');
  const thumb = String(raw.thumbnailUrl || raw.thumbnail || raw.preview_url || url);
  const id = String(raw.id || url || Math.random().toString(36).slice(2, 10));
  return {
    id,
    name: String(raw.name || raw.title || id),
    category: String(raw.category || fallbackCategory || 'assets'),
    imageUrl: url,
    thumbnailUrl: thumb,
    path: String(raw.path || raw.local_path || ''),
    metadata: {
      source: raw.source || (raw.metadata as Record<string, unknown> | undefined)?.source || 'unknown',
      license: raw.license || (raw.metadata as Record<string, unknown> | undefined)?.license || '',
      format: raw.format || (raw.metadata as Record<string, unknown> | undefined)?.format || '',
      width: raw.width || (raw.metadata as Record<string, unknown> | undefined)?.width || null,
      height: raw.height || (raw.metadata as Record<string, unknown> | undefined)?.height || null,
    },
  };
}

/**
 * Fallback free asset search (used only if photocraft-mcp does not yet expose search_free_assets).
 * Supports keyless Iconify + Openverse, plus optional Pexels / Pixabay keys from PhotoCraftData/.env.local.
 */
export async function searchFreeAssetsFallback(opts: {
  query: string;
  category?: string;
  source?: string;
  limit?: number;
}): Promise<NormalizedAssetItem[]> {
  const query = opts.query.trim();
  if (!query) return [];
  const limit = Math.min(Math.max(opts.limit ?? 12, 1), 30);
  const category = (opts.category || '').trim().toLowerCase();
  const source = (opts.source || 'all').trim().toLowerCase();
  const results: NormalizedAssetItem[] = [];

  const wantIconify = source === 'all' || source === 'iconify' || category === 'icons';
  const wantOpenverse = source === 'all' || source === 'openverse' || category === 'background' || category === 'people' || category === '';
  const pexelsKey = getSecretValue('PEXELS_API_KEY');
  const pixabayKey = getSecretValue('PIXABAY_API_KEY');
  const wantPexels = (source === 'all' || source === 'pexels') && Boolean(pexelsKey);
  const wantPixabay = (source === 'all' || source === 'pixabay') && Boolean(pixabayKey);

  const tasks: Array<Promise<NormalizedAssetItem[]>> = [];

  if (wantIconify) {
    tasks.push(
      fetch(`https://api.iconify.design/search?query=${encodeURIComponent(query)}&limit=${Math.min(limit, 12)}`, {
        signal: AbortSignal.timeout(5000),
      })
        .then(async (r) => {
          if (!r.ok) return [];
          const data = (await r.json()) as { icons?: string[] };
          return (data.icons || []).map((iconName) => {
            const [prefix, name] = iconName.split(':');
            const svgUrl = prefix && name
              ? `https://api.iconify.design/${encodeURIComponent(prefix)}/${encodeURIComponent(name)}.svg`
              : '';
            return normalizeAssetItem(
              {
                id: `iconify:${iconName}`,
                name: iconName,
                category: 'icons',
                url: svgUrl,
                thumbnailUrl: svgUrl,
                source: 'iconify',
                license: 'Open Source (Iconify)',
                format: 'svg',
              },
              'icons',
            );
          });
        })
        .catch(() => []),
    );
  }

  if (wantOpenverse) {
    tasks.push(
      fetch(`https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&page_size=${Math.min(limit, 10)}`, {
        signal: AbortSignal.timeout(6000),
      })
        .then(async (r) => {
          if (!r.ok) return [];
          const data = (await r.json()) as { results?: Array<Record<string, unknown>> };
          return (data.results || []).map((item) =>
            normalizeAssetItem(
              {
                id: `openverse:${String(item.id || '')}`,
                name: String(item.title || query),
                category: category || 'photo',
                url: String(item.url || ''),
                thumbnailUrl: String(item.thumbnail || item.url || ''),
                source: 'openverse',
                license: String(item.license || 'CC'),
                width: item.width,
                height: item.height,
                format: String(item.filetype || 'image'),
              },
              category || 'photo',
            ),
          );
        })
        .catch(() => []),
    );
  }

  if (wantPexels) {
    tasks.push(
      fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=${Math.min(limit, 10)}`, {
        headers: { Authorization: pexelsKey },
        signal: AbortSignal.timeout(6000),
      })
        .then(async (r) => {
          if (!r.ok) return [];
          const data = (await r.json()) as { photos?: Array<Record<string, unknown>> };
          return (data.photos || []).map((photo) => {
            const src = (photo.src as Record<string, string>) || {};
            return normalizeAssetItem(
              {
                id: `pexels:${String(photo.id || '')}`,
                name: String(photo.alt || query),
                category: category || 'photo',
                url: src.large2x || src.large || src.original || '',
                thumbnailUrl: src.medium || src.small || '',
                source: 'pexels',
                license: 'Pexels License',
                width: photo.width,
                height: photo.height,
                format: 'jpg',
              },
              category || 'photo',
            );
          });
        })
        .catch(() => []),
    );
  }

  if (wantPixabay) {
    tasks.push(
      fetch(
        `https://pixabay.com/api/?key=${encodeURIComponent(pixabayKey)}&q=${encodeURIComponent(query)}&per_page=${Math.min(limit, 10)}&image_type=photo`,
        { signal: AbortSignal.timeout(6000) },
      )
        .then(async (r) => {
          if (!r.ok) return [];
          const data = (await r.json()) as { hits?: Array<Record<string, unknown>> };
          return (data.hits || []).map((hit) =>
            normalizeAssetItem(
              {
                id: `pixabay:${String(hit.id || '')}`,
                name: String(hit.tags || query),
                category: category || 'photo',
                url: String(hit.largeImageURL || hit.webformatURL || ''),
                thumbnailUrl: String(hit.previewURL || hit.webformatURL || ''),
                source: 'pixabay',
                license: 'Pixabay License',
                width: hit.imageWidth,
                height: hit.imageHeight,
                format: 'jpg',
              },
              category || 'photo',
            ),
          );
        })
        .catch(() => []),
    );
  }

  const settled = await Promise.all(tasks);
  for (const list of settled) {
    for (const item of list) {
      if (item.imageUrl && results.length < limit) {
        results.push(item);
      }
    }
  }
  return results;
}
