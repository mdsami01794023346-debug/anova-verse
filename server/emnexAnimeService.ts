import type { Request, Response } from 'express';

// ==========================================
// EMNEXANIME API OFFICIAL CLIENT & SERVICE
// Documentation: https://developers.emnexanime.site
// Base URL: https://api.emnexanime.site
// GitHub: https://github.com/emnextech/emnexanime-api
// ==========================================

export const EMNEX_BASE_URL = 'https://api.emnexanime.site';

export function getEmnexApiKey(): string {
  return (process.env.EMNEX_API_KEY || '').trim() || 'emnx_175034e439bfbede5fe6acac6f2768727d8299b9cdfc8669';
}

// Legacy Kryzox ID & slug -> real AniList ID map for user history / bookmark backwards compatibility
export const LEGACY_TO_ANILIST_ID: Record<string, string> = {
  '12': '21',        // One Piece
  '11': '1735',      // Naruto Shippuden
  '6436': '16498',   // Attack on Titan
  '15334': '101922', // Demon Slayer
  '11777': '113415', // Jujutsu Kaisen
  '16262': '151807', // Solo Leveling
  '13508': '127720', // Chainsaw Man
  '16467': '154587', // Frieren
  '238': '269',      // Bleach
  '8568': '97940',   // Black Clover
  '8127': '21519',   // Your Name
  '15358': '140501', // Suzume
  '7678': '20954',   // A Silent Voice
  '10832': '106286', // Weathering With You
  'one-piece': '21',
  'naruto': '20',
  'naruto-shippuden': '1735',
  'attack-on-titan': '16498',
  'demon-slayer': '101922',
  'demon-slayer-kimetsu-no-yaiba': '101922',
  'kimetsu-no-yaiba': '101922',
  'jujutsu-kaisen': '113415',
  'solo-leveling': '151807',
  'chainsaw-man': '127720',
  'frieren': '154587',
  'bleach': '269',
  'black-clover': '97940',
  'your-name': '21519',
  'suzume': '140501',
  'a-silent-voice': '20954',
  'weathering-with-you': '106286',
};

export function normalizeEmnexId(rawId: string | number): string {
  const s = String(rawId || '').trim();
  if (!s) return '154587';
  if (LEGACY_TO_ANILIST_ID[s]) return LEGACY_TO_ANILIST_ID[s];
  const lower = s.toLowerCase();
  if (LEGACY_TO_ANILIST_ID[lower]) return LEGACY_TO_ANILIST_ID[lower];
  return s;
}

// In-Memory Metrics & Tracking
interface EmnexServiceStats {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  cacheHits: number;
  cacheMisses: number;
  lastRequestTime: number | null;
  lastLatencyMs: number;
  lastError: string | null;
}

const serviceStats: EmnexServiceStats = {
  totalRequests: 0,
  successfulRequests: 0,
  failedRequests: 0,
  cacheHits: 0,
  cacheMisses: 0,
  lastRequestTime: null,
  lastLatencyMs: 0,
  lastError: null,
};

export function getEmnexServiceStats(): EmnexServiceStats {
  return { ...serviceStats };
}

// In-Memory TTL Cache
interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const emnexCache = new Map<string, CacheEntry<any>>();

function getCached<T>(key: string): T | null {
  const entry = emnexCache.get(key);
  if (!entry) {
    serviceStats.cacheMisses++;
    return null;
  }
  if (Date.now() > entry.expiresAt) {
    emnexCache.delete(key);
    serviceStats.cacheMisses++;
    return null;
  }
  serviceStats.cacheHits++;
  return entry.data as T;
}

function setCached<T>(key: string, data: T, ttlSeconds: number): void {
  // Cap cache size
  if (emnexCache.size > 2000) {
    const oldestKey = emnexCache.keys().next().value;
    if (oldestKey) emnexCache.delete(oldestKey);
  }
  emnexCache.set(key, {
    data,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });
}

export function clearEmnexCache(): void {
  emnexCache.clear();
}

// ==========================================
// CORE API FETCH WRAPPER WITH RETRY & TIMEOUT
// ==========================================
async function emnexFetch<T>(
  endpoint: string,
  options: {
    ttlSeconds?: number;
    signal?: AbortSignal;
    retries?: number;
  } = {}
): Promise<T> {
  const { ttlSeconds = 0, signal, retries = 1 } = options;

  if (ttlSeconds > 0) {
    const hit = getCached<T>(endpoint);
    if (hit) return hit;
  }

  const url = `${EMNEX_BASE_URL}${endpoint}`;
  const apiKey = getEmnexApiKey();
  const headers: Record<string, string> = {
    'User-Agent': 'AnOvA-Cinema/2.0',
    'Accept': 'application/json',
  };
  if (apiKey) {
    headers['x-api-key'] = apiKey;
  }

  let attempt = 0;
  let lastErr: any = null;

  while (attempt <= retries) {
    attempt++;
    const start = performance.now();
    serviceStats.totalRequests++;
    serviceStats.lastRequestTime = Date.now();

    const controller = new AbortController();
    const timeoutTimer = setTimeout(() => controller.abort(), 12000);

    // Link external signal if provided
    const abortHandler = () => controller.abort();
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timeoutTimer);
        throw new Error('Request aborted');
      }
      signal.addEventListener('abort', abortHandler, { once: true });
    }

    try {
      const res = await fetch(url, {
        headers,
        signal: controller.signal,
      });

      const latency = Math.round(performance.now() - start);
      serviceStats.lastLatencyMs = latency;

      if (!res.ok) {
        const errorText = await res.text().catch(() => '');
        let parsedMessage = `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(errorText);
          parsedMessage = parsed.error || parsed.message || parsedMessage;
        } catch (_) {
          if (errorText) parsedMessage = `${parsedMessage}: ${errorText.slice(0, 100)}`;
        }

        // Handle 429 Too Many Requests backoff
        if (res.status === 429 && attempt <= retries) {
          await new Promise((r) => setTimeout(r, 600 * attempt));
          continue;
        }

        throw new Error(parsedMessage);
      }

      const data = (await res.json()) as T;
      serviceStats.successfulRequests++;
      serviceStats.lastError = null;

      if (ttlSeconds > 0) {
        setCached(endpoint, data, ttlSeconds);
      }

      return data;
    } catch (err: any) {
      const latency = Math.round(performance.now() - start);
      serviceStats.lastLatencyMs = latency;
      serviceStats.failedRequests++;
      serviceStats.lastError = err?.message || 'EmnexAnime API fetch error';
      lastErr = err;

      if (signal?.aborted || err?.name === 'AbortError') {
        throw new Error('EmnexAnime request timed out');
      }

      if (attempt <= retries) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
    } finally {
      clearTimeout(timeoutTimer);
      if (signal) {
        signal.removeEventListener('abort', abortHandler);
      }
    }
  }

  throw lastErr || new Error(`EmnexAnime API request failed for ${endpoint}`);
}

// ==========================================
// TYPE DEFINITIONS FOR EMNEXANIME API
// ==========================================
export interface EmnexHealthServer {
  server: string;
  available: boolean;
  score: number;
  avgLatencyMs: number;
}

export interface EmnexHealthResponse {
  ok: boolean;
  service: string;
  public: string;
  servers: EmnexHealthServer[];
  endpoints: string[];
}

export interface EmnexAnimeRawItem {
  id: number;
  idMal?: number;
  title: string;
  titles?: {
    romaji?: string;
    english?: string;
    native?: string;
  };
  type?: string;
  format?: string;
  status?: string;
  episodes?: number;
  duration?: number | string;
  season?: string;
  year?: number;
  rating?: number;
  popularity?: number;
  genres?: string[];
  poster?: string;
  color?: string;
  banner?: string;
  isAdult?: boolean;
  description?: string;
  source?: string;
  siteUrl?: string;
  startDate?: any;
  endDate?: any;
  studios?: string[];
  trailer?: string;
  tags?: any[];
  nextAiringEpisode?: any;
  seasons?: any[];
  relations?: any[];
  recommendations?: any[];
  characters?: any[];
}

export interface EmnexHomeSection {
  title: string;
  items: EmnexAnimeRawItem[];
}

export interface EmnexHomeResponse {
  spotlight?: EmnexAnimeRawItem[];
  sections: EmnexHomeSection[];
}

export interface EmnexPaginatedResponse {
  pageInfo?: {
    currentPage?: number;
    hasNextPage?: boolean;
    lastPage?: number;
    total?: number;
    perPage?: number;
  };
  items: EmnexAnimeRawItem[];
}

export interface EmnexEpisodeItem {
  number: number;
  title?: string;
  thumbnail?: string;
  isFiller?: boolean;
  airDate?: string;
  description?: string;
}

export interface EmnexEpisodesResponse {
  episodes: EmnexEpisodeItem[];
}

export interface EmnexServerOption {
  provider: string; // 'HD-1', 'HD-2', etc.
  type: 'sub' | 'dub';
}

export interface EmnexServersResponse {
  servers: EmnexServerOption[];
}

export interface EmnexSubtitleTrack {
  lang: string;
  url: string;
  default?: boolean;
}

export interface EmnexStreamResponse {
  provider: string;
  type: 'sub' | 'dub';
  hls: string;
  subtitles: EmnexSubtitleTrack[];
  intro?: { start: number; end: number };
  outro?: { start: number; end: number };
  thumbnailsVtt?: string;
  image?: string;
}

// Convert format code to AnOvA UI type
function formatMapToAnovaType(format?: string): string {
  if (!format) return 'TV';
  const u = String(format).toUpperCase();
  if (u === 'MOVIE') return 'Movie';
  if (u === 'TV' || u === 'TV_SHORT') return 'TV';
  if (u === 'OVA') return 'OVA';
  if (u === 'ONA') return 'ONA';
  if (u === 'SPECIAL') return 'Special';
  return u;
}

// Transform raw EmnexAnime item to AnOvA standard frontend anime model
export function transformEmnexAnime(raw: EmnexAnimeRawItem): any {
  if (!raw) return null;
  const animeId = String(raw.id);
  const titleDisplay = raw.title || raw.titles?.english || raw.titles?.romaji || 'Anime Title';
  const rawRating = Number(raw.rating || 0);
  const ratingFormatted = rawRating > 10 ? (rawRating / 10).toFixed(1) : (rawRating > 0 ? rawRating.toFixed(1) : '8.5');

  const epCount = typeof raw.episodes === 'number' && raw.episodes > 0 ? raw.episodes : 12;
  const durationStr = typeof raw.duration === 'number' ? `${raw.duration}m` : (raw.duration || '24m');

  return {
    id: animeId,
    anilistId: raw.id,
    malId: raw.idMal,
    title: titleDisplay,
    name: titleDisplay,
    titles: raw.titles || { english: titleDisplay, romaji: titleDisplay, native: '' },
    poster: raw.poster || '',
    banner: raw.banner || raw.poster || '',
    description: raw.description || '',
    type: formatMapToAnovaType(raw.format),
    format: raw.format || 'TV',
    status: raw.status || 'Finished',
    rating: ratingFormatted,
    popularity: raw.popularity || 0,
    genres: Array.isArray(raw.genres) && raw.genres.length > 0 ? raw.genres : ['Anime'],
    genre: Array.isArray(raw.genres) ? raw.genres.join(', ') : '',
    episodes: epCount,
    episodesCount: epCount,
    duration: durationStr,
    season: raw.season || 'FALL',
    year: raw.year || 2024,
    color: raw.color || '#00e5ff',
    isAdult: Boolean(raw.isAdult),
    studios: raw.studios || [],
    studio: raw.studios?.[0] || 'AnOvA Studio',
    trailer: raw.trailer || '',
    source: 'emnex',
    provider: 'emnex',
    subAvailable: true,
    dubAvailable: true,
    relations: Array.isArray(raw.relations) ? raw.relations.map((r: any) => ({
      id: String(r.id),
      title: r.title || r.titles?.english || r.titles?.romaji,
      poster: r.poster,
      relationType: r.relationType || 'SIDE_STORY',
      type: formatMapToAnovaType(r.format),
    })) : [],
    recommendations: Array.isArray(raw.recommendations) ? raw.recommendations.map((rc: any) => ({
      id: String(rc.id),
      title: rc.title || rc.titles?.english || rc.titles?.romaji,
      poster: rc.poster,
      type: formatMapToAnovaType(rc.format),
    })) : [],
    characters: Array.isArray(raw.characters) ? raw.characters : [],
    seasons: Array.isArray(raw.seasons) ? raw.seasons : [],
  };
}

// ==========================================
// PUBLIC SERVICE API METHODS
// ==========================================

export async function emnexGetHealth(): Promise<EmnexHealthResponse> {
  // Low TTL cache (30s) so live health updates reflect quickly
  return emnexFetch<EmnexHealthResponse>('/health', { ttlSeconds: 30 });
}

export async function emnexGetHome(): Promise<{
  spotlight: any[];
  sections: any[];
  trending: any[];
  mostPopular: any[];
  popularThisSeason: any[];
  topAiring: { all: any[] };
  newAdded: any[];
  latestEpisode: any[];
  completedAnimes: any[];
  topUpcomingAnimes: any[];
  mostFavoriteAnimes: any[];
}> {
  // 10 min cache
  const raw = await emnexFetch<EmnexHomeResponse>('/api/home', { ttlSeconds: 600 });
  const spotlight = (raw.spotlight || []).map(transformEmnexAnime);
  const sections = (raw.sections || []).map((sec) => ({
    title: sec.title,
    items: (sec.items || []).map(transformEmnexAnime),
  }));

  const trending = sections.find((s) => /trending/i.test(s.title))?.items || spotlight;
  const mostPopular = sections.find((s) => /all-time popular|most popular/i.test(s.title))?.items || sections.find((s) => /popular/i.test(s.title))?.items || [];
  const popularThisSeason = sections.find((s) => /season/i.test(s.title))?.items || [];
  const topRated = sections.find((s) => /rated/i.test(s.title))?.items || [];
  const upcoming = sections.find((s) => /upcoming/i.test(s.title))?.items || [];

  return {
    spotlight,
    sections,
    trending,
    mostPopular,
    popularThisSeason,
    topAiring: { all: trending },
    newAdded: popularThisSeason,
    latestEpisode: popularThisSeason,
    completedAnimes: topRated,
    topUpcomingAnimes: upcoming,
    mostFavoriteAnimes: mostPopular,
  };
}

export async function emnexGetTrending(): Promise<any[]> {
  const raw = await emnexFetch<EmnexAnimeRawItem[]>('/api/trending', { ttlSeconds: 300 });
  if (Array.isArray(raw)) {
    return raw.map(transformEmnexAnime);
  }
  return [];
}

export async function emnexGetPopular(page: number = 1): Promise<any[]> {
  const p = Math.max(1, page);
  const raw = await emnexFetch<EmnexPaginatedResponse>(`/api/popular?page=${p}`, { ttlSeconds: 300 });
  const items = Array.isArray(raw.items) ? raw.items : [];
  return items.map(transformEmnexAnime);
}

export async function emnexGetRecent(page: number = 1): Promise<any[]> {
  const p = Math.max(1, page);
  const raw = await emnexFetch<EmnexPaginatedResponse>(`/api/recent?page=${p}`, { ttlSeconds: 180 });
  const items = Array.isArray(raw.items) ? raw.items : [];
  return items.map(transformEmnexAnime);
}

export async function emnexGetSeasonal(season?: string, year?: number, page: number = 1): Promise<any[]> {
  const p = Math.max(1, page);
  const s = season ? `&season=${encodeURIComponent(season)}` : '';
  const y = year ? `&year=${year}` : '';
  const raw = await emnexFetch<EmnexPaginatedResponse>(`/api/seasonal?page=${p}${s}${y}`, { ttlSeconds: 600 });
  const items = Array.isArray(raw.items) ? raw.items : [];
  return items.map(transformEmnexAnime);
}

export async function emnexGetGenres(): Promise<string[]> {
  const raw = await emnexFetch<{ genres: string[] }>('/api/genres', { ttlSeconds: 3600 });
  return Array.isArray(raw.genres) ? raw.genres : [];
}

export async function emnexGetGenre(genre: string, page: number = 1): Promise<any[]> {
  const p = Math.max(1, page);
  const cleanGenre = encodeURIComponent(genre.trim());
  const raw = await emnexFetch<EmnexPaginatedResponse>(`/api/genre/${cleanGenre}?page=${p}`, { ttlSeconds: 600 });
  const items = Array.isArray(raw.items) ? raw.items : [];
  return items.map(transformEmnexAnime);
}

export async function emnexSearch(query: string, page: number = 1): Promise<any[]> {
  const q = encodeURIComponent(query.trim());
  const p = Math.max(1, page);
  if (!q) return [];
  const raw = await emnexFetch<EmnexPaginatedResponse>(`/api/search/${q}?page=${p}`, { ttlSeconds: 300 });
  const items = Array.isArray(raw.items) ? raw.items : [];
  return items.map(transformEmnexAnime);
}

export async function emnexGetAnimeInfo(rawId: string | number): Promise<any> {
  const id = normalizeEmnexId(rawId);
  const raw = await emnexFetch<EmnexAnimeRawItem>(`/api/anime/${id}`, { ttlSeconds: 900 });
  return transformEmnexAnime(raw);
}

export async function emnexGetAnimeSeasons(rawId: string | number): Promise<any[]> {
  const id = normalizeEmnexId(rawId);
  const raw = await emnexFetch<{ seasons: any[] }>(`/api/anime/${id}/seasons`, { ttlSeconds: 1800 });
  return Array.isArray(raw.seasons) ? raw.seasons : [];
}

export async function emnexGetAnimeEpisodes(rawId: string | number): Promise<any[]> {
  const id = normalizeEmnexId(rawId);
  const raw = await emnexFetch<EmnexEpisodesResponse>(`/api/anime/${id}/episodes`, { ttlSeconds: 900 });
  const list = Array.isArray(raw.episodes) ? raw.episodes : [];
  return list.map((ep) => ({
    id: `${id}-ep-${ep.number}`,
    number: ep.number,
    episode: ep.number,
    title: ep.title || `Episode ${ep.number}`,
    name: ep.title || `Episode ${ep.number}`,
    thumbnail: ep.thumbnail || '',
    isFiller: Boolean(ep.isFiller),
    airDate: ep.airDate || '',
    description: ep.description || '',
  }));
}

export async function emnexGetAnimeCharacters(rawId: string | number): Promise<any[]> {
  const info = await emnexGetAnimeInfo(rawId);
  return Array.isArray(info?.characters) ? info.characters : [];
}

export async function emnexGetSchedule(): Promise<any[]> {
  const raw = await emnexFetch<{ schedule: any[] }>('/api/schedule', { ttlSeconds: 600 });
  return Array.isArray(raw.schedule) ? raw.schedule : [];
}

export async function emnexGetServers(rawId: string | number, episode: number): Promise<EmnexServerOption[]> {
  const id = normalizeEmnexId(rawId);
  const ep = Math.max(1, episode || 1);
  const raw = await emnexFetch<EmnexServersResponse>(`/api/servers/${id}/${ep}`, { ttlSeconds: 300 });
  return Array.isArray(raw.servers) ? raw.servers : [];
}

export async function emnexResolveStream(params: {
  id: string | number;
  episode: number;
  type?: 'sub' | 'dub';
  provider?: string; // 'HD-1', 'HD-2'
  signal?: AbortSignal;
}): Promise<EmnexStreamResponse> {
  const id = normalizeEmnexId(params.id);
  const ep = Math.max(1, params.episode || 1);
  const type = params.type === 'dub' ? 'dub' : 'sub';
  const provQuery = params.provider ? `&provider=${encodeURIComponent(params.provider)}` : '';
  const endpoint = `/api/sources/${id}/${ep}?type=${type}${provQuery}`;

  // Short TTL (3 minutes) to keep playback smooth without token expiration
  return emnexFetch<EmnexStreamResponse>(endpoint, {
    ttlSeconds: 180,
    signal: params.signal,
  });
}
