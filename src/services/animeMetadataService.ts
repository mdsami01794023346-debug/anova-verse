// Anime Metadata Enrichment Service
// Priority order: 1. AniList API -> 2. Jikan API (MyAnimeList) -> 3. Kitsu API -> Clean empty state

export interface AnimeMetadata {
  anilistId?: string;
  malId?: string;
  title: string;
  englishTitle?: string;
  romajiTitle?: string;
  poster: string;
  banner: string;
  description: string;
  genres: string[];
  episodesCount?: number;
  rating?: string;
  type?: string;
  status?: string;
  studio?: string;
  source?: 'anilist' | 'jikan' | 'kitsu' | 'fallback';
}

const CACHE_KEY = 'anova_anime_metadata_cache_v6';
const MEMORY_CACHE = new Map<string, AnimeMetadata>();
const METADATA_INFLIGHT = new Map<string, Promise<AnimeMetadata | null>>();
const FAILED_IMAGE_URLS = new Set<string>();

export function markImageUrlFailed(url?: string): void {
  if (!url || typeof url !== 'string') return;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:')) return;
  FAILED_IMAGE_URLS.add(trimmed);
  for (const [k, meta] of MEMORY_CACHE.entries()) {
    if (meta.poster === trimmed) {
      MEMORY_CACHE.delete(k);
    }
  }
}

export function isFailedImageUrl(url?: string): boolean {
  if (!url || typeof url !== 'string') return false;
  return FAILED_IMAGE_URLS.has(url.trim());
}

// Load initial persistent cache from localStorage and purge stale v3/v4/v5 keys
if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem('anova_anime_metadata_cache_v3');
    localStorage.removeItem('anova_anime_metadata_cache_v4');
    localStorage.removeItem('anova_anime_metadata_cache_v5');
    const stored = localStorage.getItem(CACHE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      Object.entries(parsed).forEach(([k, v]) => {
        const meta = v as AnimeMetadata;
        if (meta && meta.poster && !String(meta.poster).toLowerCase().startsWith('data:image/svg')) {
          MEMORY_CACHE.set(k, meta);
        }
      });
    }
  } catch (_) {}
}

const saveCacheToStorage = () => {
  if (typeof window === 'undefined') return;
  try {
    const obj: Record<string, AnimeMetadata> = {};
    const entries = Array.from(MEMORY_CACHE.entries()).slice(-600);
    entries.forEach(([k, v]) => {
      if (v?.poster && !String(v.poster).toLowerCase().startsWith('data:image/svg')) {
        obj[k] = v;
      }
    });
    localStorage.setItem(CACHE_KEY, JSON.stringify(obj));
  } catch (_) {}
};

/**
 * Check if image URL is invalid, broken, or contains ToonStream / ST branding logos
 */
export function isInvalidImage(url?: string): boolean {
  if (!url || typeof url !== 'string') return true;
  if (isFailedImageUrl(url)) return true;
  const lower = url.toLowerCase().trim();
  if (!lower || lower.length < 8) return true;

  // Reject generated SVG placeholders so cards/details recover real artwork
  if (lower.startsWith('data:image/svg')) return true;

  // Unsplash placeholders or broken dummy filenames
  if (
    lower.includes('images.unsplash.com') ||
    lower.includes('photo-1578632767115-351597cf2477') ||
    lower.includes('photo-15') ||
    lower.includes('photo-16') ||
    lower.includes('bx11111') ||
    lower.includes('bx131083') ||
    lower.includes('dynamic.jpg')
  ) {
    return true;
  }

  // Default / generic branding logo or broken placeholder
  const isLogo = (
    lower.includes('/st.png') ||
    lower.includes('/st.jpg') ||
    lower.includes('/st.webp') ||
    lower.includes('st-logo') ||
    lower.includes('toonstream-logo') ||
    lower.includes('/logo.png') ||
    lower.includes('cropped-') ||
    lower.includes('favicon') ||
    lower.includes('default-poster') ||
    lower.includes('placeholder') ||
    lower.includes('noimg')
  );
  if (isLogo) return true;

  return false;
}

/**
 * Clean anime title for accurate API searching
 */
export function cleanTitleForMetadataSearch(rawTitle: string): string {
  if (!rawTitle) return '';
  let cleaned = String(rawTitle)
    .replace(/^toonstream-/i, '')
    .replace(/^moviebox-/i, '')
    .replace(/^anikoto-/i, '')
    .replace(/\b\d+x\d+\b/gi, '') // Remove season x episode like 1x4
    .replace(/\bSeason\s*\d+\b/gi, '')
    .replace(/\bEpisode\s*\d+\b/gi, '')
    .replace(/-\s*toonstream.*$/i, '')
    .replace(/-\s*anova.*$/i, '')
    .replace(/\b(hindi|english|sub|dub|dubbed)\b/gi, '')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned;
}

function titlesMatchClosely(query: string, ...candidates: (string | undefined)[]): boolean {
  const normQ = String(query || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const qTokens = normQ.split(' ').filter((w) => w.length >= 2);
  if (qTokens.length === 0) return false;
  for (const cand of candidates) {
    if (!cand) continue;
    const normC = String(cand).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!normC) continue;
    if (normC === normQ || normC.replace(/\s+/g, '') === normQ.replace(/\s+/g, '')) return true;
    const cTokens = new Set(normC.split(' ').filter((w) => w.length >= 2));
    const overlap = qTokens.filter((w) => cTokens.has(w)).length;
    if (overlap >= Math.ceil(qTokens.length * 0.7)) return true;
  }
  return false;
}

/**
 * Synchronously get cached metadata if available (exact normalized title or AniList ID key)
 */
export function getCachedMetadata(rawTitle: string, optionalAnilistId?: string | number): AnimeMetadata | null {
  const idStr = optionalAnilistId !== undefined && optionalAnilistId !== null ? String(optionalAnilistId).trim() : '';
  if (idStr && /^\d+$/.test(idStr)) {
    const byId = MEMORY_CACHE.get(`id:${idStr}`);
    if (byId && !isInvalidImage(byId.poster)) return byId;
  }
  if (!rawTitle) return null;
  const rawKey = rawTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (rawKey && MEMORY_CACHE.has(rawKey)) {
    const hit = MEMORY_CACHE.get(rawKey)!;
    if (!isInvalidImage(hit.poster)) return hit;
  }
  return null;
}

/**
 * Fetch anime metadata hierarchically: Backend (/api/anime-metadata: AniList ID/Search -> Jikan -> Kitsu) -> Client Fallbacks
 * Strictly rejects mismatched candidates so an anime never inherits a different show's poster/title.
 */
export async function fetchAnimeMetadata(rawTitle: string, optionalAnilistId?: string | number): Promise<AnimeMetadata | null> {
  const cleanQuery = cleanTitleForMetadataSearch(rawTitle);
  const numericId =
    optionalAnilistId !== undefined && optionalAnilistId !== null && /^\d+$/.test(String(optionalAnilistId).trim())
      ? String(optionalAnilistId).trim()
      : '';

  if ((!cleanQuery || cleanQuery.length < 2) && !numericId) return null;

  const exactRawKey = (rawTitle || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const existing = getCachedMetadata(rawTitle, numericId);
  if (existing && existing.poster && !isInvalidImage(existing.poster)) {
    return existing;
  }

  const dedupeKey = `${numericId ? `id:${numericId}:` : ''}${exactRawKey || cleanQuery.toLowerCase()}`;
  const inflight = METADATA_INFLIGHT.get(dedupeKey);
  if (inflight) return inflight;

  const task = (async (): Promise<AnimeMetadata | null> => {
    // 0. Priority 0: Unified backend /api/anime-metadata (cached + AniList ID/Search -> Jikan -> Kitsu)
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7500);
      const qs = new URLSearchParams();
      if (cleanQuery || rawTitle) qs.set('title', cleanQuery || rawTitle);
      if (numericId) qs.set('id', numericId);

      const res = await fetch(`/api/anime-metadata?${qs.toString()}`, {
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
      if (res.ok) {
        const json = await res.json();
        const d = json?.data;
        const poster = d?.poster || '';
        const banner = d?.banner || poster;
        const titleMatched = !cleanQuery || titlesMatchClosely(rawTitle, d?.title, d?.englishTitle, d?.romajiTitle, cleanQuery);
        if (d && poster && !isInvalidImage(poster) && (numericId || titleMatched)) {
          const parsedScore = d.score && Number(d.score) > 0
            ? String(d.score)
            : (d.rating && !String(d.rating).includes('N/A') ? String(d.rating) : '');
          const result: AnimeMetadata = {
            anilistId: d.anilistId || numericId || undefined,
            malId: d.malId || undefined,
            title: d.title || rawTitle,
            englishTitle: d.englishTitle || d.title || '',
            romajiTitle: d.romajiTitle || '',
            poster,
            banner: banner && !isInvalidImage(banner) ? banner : poster,
            description: (d.description || '').trim() || `Watch ${d.title || rawTitle} on Anova in HD.`,
            genres: Array.isArray(d.genres)
              ? d.genres
              : typeof d.genres === 'string'
                ? d.genres.split(',').map((g: string) => g.trim()).filter(Boolean)
                : [],
            episodesCount: d.episodesCount || d.episodes ? Number(d.episodesCount || d.episodes) || undefined : undefined,
            rating: parsedScore || undefined,
            type: d.type || 'TV',
            status: d.status || 'Ongoing',
            studio: (Array.isArray(d.studios) ? d.studios[0] : d.studio) || 'Anova',
            source: (json?.source as any) || 'anilist',
          };
          if (exactRawKey) MEMORY_CACHE.set(exactRawKey, result);
          if (numericId) MEMORY_CACHE.set(`id:${numericId}`, result);
          saveCacheToStorage();
          return result;
        }
      }
    } catch (_) {}

    // 1. Priority 1: Kitsu API (High-speed, zero rate limit, guaranteed 200 CDN assets)
    try {
      const res = await fetch(`https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(cleanQuery)}&page[limit]=1`);
      if (res.ok) {
        const json = await res.json();
        const anime = json.data?.[0]?.attributes;
        if (anime) {
          const poster = anime.posterImage?.large || anime.posterImage?.original || anime.posterImage?.medium || '';
          const banner = anime.coverImage?.large || anime.coverImage?.original || poster;
          const title = anime.canonicalTitle || anime.titles?.en || cleanQuery;

        if (poster && !isInvalidImage(poster) && titlesMatchClosely(rawTitle, anime.canonicalTitle, anime.titles?.en, anime.titles?.en_jp)) {
          const result: AnimeMetadata = {
            title,
            englishTitle: anime.titles?.en || '',
            romajiTitle: anime.canonicalTitle || '',
            poster,
            banner: banner && !isInvalidImage(banner) ? banner : poster,
            description: (anime.synopsis || '').trim() || `Watch ${title} on Anova in HD with sub and dub.`,
            genres: [],
            episodesCount: anime.episodeCount || undefined,
            rating: anime.averageRating ? (parseFloat(anime.averageRating) / 10).toFixed(1) : '8.8',
            type: anime.showType === 'movie' ? 'Movie' : 'TV',
            status: anime.status === 'finished' ? 'Completed' : 'Ongoing',
            studio: 'Anova',
            source: 'kitsu'
          };

          if (exactRawKey) MEMORY_CACHE.set(exactRawKey, result);
          saveCacheToStorage();
          return result;
        }
      }
    }
  } catch (err) {
    console.warn('[Kitsu Metadata Fetch Error]:', err);
  }

  // 2. Priority 2: AniList GraphQL API
  try {
    const query = `
      query ($search: String) {
        Media (search: $search, type: ANIME, sort: SEARCH_MATCH) {
          id
          title { english romaji native }
          format
          status
          description(asHtml: false)
          episodes
          coverImage { extraLarge large medium }
          bannerImage
          genres
          averageScore
          meanScore
          studios(isMain: true) { nodes { name } }
        }
      }
    `;
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ query, variables: { search: cleanQuery } })
    });

    if (res.ok) {
      const json = await res.json();
      const media = json.data?.Media;
      if (media && (media.coverImage?.extraLarge || media.coverImage?.large)) {
        let desc = media.description || '';
        desc = desc.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').trim();

        const poster = media.coverImage?.extraLarge || media.coverImage?.large || media.coverImage?.medium || '';
        const banner = media.bannerImage || poster;
        const title = media.title?.english || media.title?.romaji || cleanQuery;

        if (poster && !isInvalidImage(poster) && titlesMatchClosely(rawTitle, media.title?.english, media.title?.romaji)) {
          const result: AnimeMetadata = {
            title,
            englishTitle: media.title?.english || '',
            romajiTitle: media.title?.romaji || '',
            poster,
            banner,
            description: desc || `Watch ${title} on Anova in HD with sub and dub.`,
            genres: media.genres || [],
            episodesCount: media.episodes || undefined,
            rating: media.averageScore ? (media.averageScore / 10).toFixed(1) : (media.meanScore ? (media.meanScore / 10).toFixed(1) : '8.5'),
            type: media.format === 'MOVIE' ? 'Movie' : (media.format === 'OVA' ? 'OVA' : (media.format === 'ONA' ? 'ONA' : 'TV')),
            status: media.status === 'FINISHED' ? 'Completed' : 'Ongoing',
            studio: media.studios?.nodes?.[0]?.name || 'Anova',
            source: 'anilist'
          };

          if (exactRawKey) MEMORY_CACHE.set(exactRawKey, result);
          saveCacheToStorage();
          return result;
        }
      }
    }
  } catch (err) {
    console.warn('[AniList Metadata Fetch Error]:', err);
  }

  // 3. Priority 3: Jikan API (MyAnimeList)
  try {
    const res = await fetch(`https://api.jikan.moe/v4/anime?q=${encodeURIComponent(cleanQuery)}&limit=1`);
    if (res.ok) {
      const json = await res.json();
      const anime = json.data?.[0];
      if (anime) {
        const poster = anime.images?.jpg?.large_image_url || anime.images?.webp?.large_image_url || '';
        const banner = anime.trailer?.images?.maximum_image_url || poster;
        const title = anime.title_english || anime.title || cleanQuery;

        if (poster && !isInvalidImage(poster) && titlesMatchClosely(rawTitle, anime.title_english, anime.title)) {
          const result: AnimeMetadata = {
            title,
            englishTitle: anime.title_english || '',
            romajiTitle: anime.title || '',
            poster,
            banner,
            description: (anime.synopsis || '').trim() || `Watch ${title} on Anova.`,
            genres: anime.genres?.map((g: any) => g.name) || [],
            episodesCount: anime.episodes || undefined,
            rating: anime.score ? String(anime.score) : '8.5',
            type: anime.type === 'Movie' ? 'Movie' : (anime.type === 'OVA' ? 'OVA' : 'TV'),
            status: anime.status === 'Finished Airing' ? 'Completed' : 'Ongoing',
            studio: anime.studios?.[0]?.name || 'Anova',
            source: 'jikan'
          };

          if (exactRawKey) MEMORY_CACHE.set(exactRawKey, result);
          saveCacheToStorage();
          return result;
        }
      }
    }
    } catch (err) {
      console.warn('[Jikan Metadata Fetch Error]:', err);
    }

    return null;
  })();

  METADATA_INFLIGHT.set(dedupeKey, task);
  try {
    return await task;
  } finally {
    METADATA_INFLIGHT.delete(dedupeKey);
  }
}

/**
 * Enrich an anime object with missing description/genres/artwork without ever overwriting
 * its own genuine title, valid poster, or valid banner.
 */
export async function enrichAnimeWithMetadata(anime: any): Promise<any> {
  if (!anime) return anime;

  const rawTitle = String(anime.title || '').trim();
  const hasRealTitle = Boolean(
    rawTitle &&
    !rawTitle.startsWith('Anime #') &&
    !rawTitle.startsWith('Title #') &&
    rawTitle !== 'Unknown Title'
  );
  const cleanTitle = cleanTitleForMetadataSearch(rawTitle);

  const posterInvalid = isInvalidImage(anime.poster);
  const bannerInvalid = isInvalidImage(anime.banner);
  const descriptionHasToonstream = !anime.description || anime.description.toLowerCase().includes('toonstream');

  if (!posterInvalid && !bannerInvalid && !descriptionHasToonstream && anime.genres?.length > 0) {
    return anime;
  }

  let meta = getCachedMetadata(rawTitle);
  if (!meta && cleanTitle) {
    meta = await fetchAnimeMetadata(rawTitle);
  }

  if (meta) {
    const safeTitle = hasRealTitle ? rawTitle : (meta.title || cleanTitle || rawTitle);
    const resolvedPoster = !posterInvalid
      ? anime.poster
      : (!isInvalidImage(meta.poster) ? meta.poster : '');
    const resolvedBanner = !bannerInvalid
      ? anime.banner
      : (!isInvalidImage(meta.banner)
          ? meta.banner
          : (!posterInvalid ? anime.poster : (!isInvalidImage(meta.poster) ? meta.poster : '')));

    return {
      ...anime,
      title: safeTitle,
      poster: resolvedPoster,
      banner: resolvedBanner,
      description: (!descriptionHasToonstream && anime.description)
        ? anime.description
        : (meta.description || anime.description?.replace(/toonstream/gi, 'Anova') || `Watch ${safeTitle} on Anova.`),
      genres: (anime.genres && anime.genres.length > 0) ? anime.genres : (meta.genres || []),
      episodes: anime.episodes || anime.episodesCount || meta.episodesCount || 12,
      rating: anime.rating || meta.rating,
      type: anime.type || meta.type || 'TV',
      status: anime.status || meta.status || 'Ongoing',
      studio: anime.studio || meta.studio || 'Anova'
    };
  }

  const cleanDesc = (anime.description || '').replace(/toonstream/gi, 'Anova');
  const cleanStudio = (anime.studio || '').replace(/toonstream/gi, 'Anova');

  return {
    ...anime,
    title: hasRealTitle ? rawTitle : (cleanTitle || rawTitle),
    poster: !posterInvalid ? anime.poster : '',
    banner: !bannerInvalid ? anime.banner : (!posterInvalid ? anime.poster : ''),
    description: cleanDesc || `Watch ${rawTitle} on Anova.`,
    studio: cleanStudio || 'Anova'
  };
}
