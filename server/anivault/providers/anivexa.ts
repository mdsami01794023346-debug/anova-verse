import { buildLocalHlsProxyUrl } from '../../watchAnimeWorldService.ts';
import {
  detectLanguageFromSignals,
  getSpecForLangOrCategory,
  buildDubGroupsFromCategories,
  type DubGroupSummary,
} from '../languageUtils.ts';
import {
  titlesMatchStrictly as strictTitleMatch,
  scoreStrictTitleMatch,
  isPlaceholderTitle,
} from '../titleMatch.ts';

// ==========================================
// ANIVEXA BACKUP PROVIDER CLIENT
// Additive failover source configured via ANIVEXA_API_URL
// Never overwrites existing Railway/local servers; validates identity & episode strictly.
// Preserves ALL discovered dubs/languages cleanly.
// ==========================================

const DEFAULT_ANIVEXA_BASE_URL = 'https://api2.anova.cc.cd';

function isValidNonLegacyApiUrl(raw: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (/(?:^|\.)(?:railway\.app|vercel\.app)$/i.test(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function getAnivexaBaseUrl(): string {
  const envUrl = (process.env.ANIVEXA_API_URL || '').trim();
  const base = isValidNonLegacyApiUrl(envUrl) ? envUrl : DEFAULT_ANIVEXA_BASE_URL;
  return base.replace(/\/+$/, '');
}

export async function anivexaGetHealth(): Promise<{
  ok: boolean;
  status: number;
  backendUrl: string;
  data: any | null;
  error?: string;
}> {
  const backendUrl = getAnivexaBaseUrl();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${backendUrl}/api/health`, {
      headers: { Accept: 'application/json', 'User-Agent': 'AnOvA-Web/2.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    const data: any = await res.json().catch(() => null);
    return {
      ok: res.ok && Boolean(data),
      status: res.status,
      backendUrl,
      data,
      error: res.ok ? undefined : data?.error || `HTTP ${res.status}`,
    };
  } catch (err: any) {
    clearTimeout(timer);
    return {
      ok: false,
      status: 0,
      backendUrl,
      data: null,
      error: err?.name === 'AbortError' ? 'Request timed out' : (err?.message || 'Anivexa health check failed'),
    };
  }
}

const FAST_ANIVEXA_PROVIDERS = ['reanime', 'animesalt', 'kaa', 'mmani', 'animedunya'] as const;
const BLOCKED_ANIVEXA_PROVIDERS = new Set([
  'anihq',
  'aniwaves',
  'anizone',
  'pahenime',
  'animenosub',
  'animeonsen',
  'anipm',
  'animeheaven',
  'anikoto',
  'unknown',
]);

const PROVIDER_DISPLAY_LABELS: Record<string, string> = {
  reanime: 'ReAnime',
  animesalt: 'AnimeSalt',
  kaa: 'KAA Stream',
  mmani: 'MMani HD',
  animegg: 'AnimeGG',
  animedunya: 'AnimeDunya',
};

export interface AnivexaDownloadLink {
  label: string;
  url: string;
  quality?: string;
}

export interface AnivexaCategorizedItem {
  id: string;
  name: string;
  category: string;
  provider: string;
  railwaySource: 'external';
  type: 'sub' | 'dub';
  lang: string;
  playbackType: 'hls' | 'iframe' | 'mp4';
  isAv?: boolean;
  status: 'ready';
  tag?: string;
  embedUrl?: string | null;
  streamUrl?: string | null;
  downloadUrl?: string | null;
  downloads?: AnivexaDownloadLink[];
}

export interface AnivexaResolvedStream {
  anilistId?: number | null;
  malId?: number | null;
  animeTitle?: string;
  episode: number;
  streamUrl: string;
  m3u8?: string | null;
  mp4?: string | null;
  embedUrl?: string | null;
  downloadUrl?: string | null;
  downloads?: AnivexaDownloadLink[];
  playbackMode: 'hls' | 'mp4' | 'iframe';
  serverName: string;
  provider: string;
  subtitles: Array<{ url: string; lang: string; label?: string; default?: boolean }>;
  intro?: { start: number; end: number } | null;
  outro?: { start: number; end: number } | null;
  detectedLanguage: string;
  audioLanguages?: string[];
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const avxCache = new Map<string, CacheEntry<any>>();
const avxInFlight = new Map<string, Promise<any>>();

function getCached<T>(key: string): T | null {
  const hit = avxCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    avxCache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCached<T>(key: string, data: T, ttlSec: number): void {
  if (avxCache.size > 1200) {
    const oldest = avxCache.keys().next().value;
    if (oldest) avxCache.delete(oldest);
  }
  avxCache.set(key, { data, expiresAt: Date.now() + ttlSec * 1000 });
}

export function isPlaceholderAnivexaName(raw?: string | null): boolean {
  if (typeof raw !== 'string') return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return /^(?:anivexa(?:\s+api)?\s+unknown|api\s+unknown|unknown(?:\s+(?:title|server|api|source|provider))?|loading(?:\s+anime)?\.{0,3}|anime\s+stream|anime\s*#?\s*\d+|title\s*#?\s*\d+|undefined|null|none|n\/a)$/i.test(
    trimmed
  );
}

export function sanitizeAnivexaServerLabel(
  rawName: any,
  fallbackProvider?: string | null,
  langTag?: string | null
): string {
  const candidates = [rawName];
  for (const cand of candidates) {
    if (typeof cand !== 'string') continue;
    let cleaned = cand
      .replace(/anivexa\s*api\s*unknown/gi, '')
      .replace(/\s*\((sub|dub)\)\s*/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned && !isPlaceholderAnivexaName(cleaned)) {
      if (langTag && !cleaned.toLowerCase().includes(langTag.toLowerCase())) {
        return `${cleaned} (${langTag})`;
      }
      return cleaned;
    }
  }
  const provKey = String(fallbackProvider || '').trim().toLowerCase();
  const baseLabel = PROVIDER_DISPLAY_LABELS[provKey] || (provKey && !isPlaceholderAnivexaName(provKey) ? provKey.toUpperCase() : 'Backup Stream');
  return langTag ? `${baseLabel} (${langTag})` : baseLabel;
}

function safeHttpUrl(val: any): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (/anivexa\s*api\s*unknown|undefined|null$/i.test(trimmed) && !trimmed.includes('?')) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.toString();
    }
  } catch {}
  return null;
}

function isBrokenUpstreamUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  const low = url.toLowerCase();
  return (
    low.includes('gdmirror') ||
    low.includes('gd_mirror') ||
    low.includes('error=224003') ||
    low.includes('anikoto') ||
    low.includes('animeheaven') ||
    low.includes('anihq')
  );
}

function titlesMatchStrictly(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return true;
  if (isPlaceholderAnivexaName(a) || isPlaceholderAnivexaName(b) || isPlaceholderTitle(a) || isPlaceholderTitle(b)) {
    return false;
  }
  return strictTitleMatch(a, b);
}

async function fetchAnivexaJson<T = any>(
  pathWithQuery: string,
  opts: { timeoutMs?: number; ttlSec?: number } = {}
): Promise<T | null> {
  const cleanPath = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  const ttlSec = opts.ttlSec ?? 0;
  if (ttlSec > 0) {
    const cached = getCached<T>(cleanPath);
    if (cached !== null) return cached;
  }

  const existing = avxInFlight.get(cleanPath);
  if (existing) return existing as Promise<T | null>;

  const run = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 5000);
    try {
      const url = `${getAnivexaBaseUrl()}${cleanPath}`;
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'AnOvA-Web/2.0',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return null;
      const json: any = await res.json().catch(() => null);
      if (!json || typeof json !== 'object' || json.error) return null;
      if (ttlSec > 0) setCached(cleanPath, json, ttlSec);
      return json as T;
    } catch {
      clearTimeout(timer);
      return null;
    }
  })().finally(() => {
    avxInFlight.delete(cleanPath);
  });

  avxInFlight.set(cleanPath, run);
  return run;
}

function normalizeWatchPath(rawId: string, provider: string, alId: number, audioKey: string): string {
  const clean = String(rawId || '').trim().replace(/^\/+/, '');
  if (clean.startsWith('watch/')) return `/${clean}`;
  return `/watch/${encodeURIComponent(provider)}/${alId}/${encodeURIComponent(audioKey)}/${encodeURIComponent(clean)}`;
}

function verifyAnivexaBlockIdentity(
  meta: any,
  expected: { alId: number; malId?: number | null; titles?: string[]; matchedByAniListMapping?: boolean }
): boolean {
  if (!meta || typeof meta !== 'object') return true;
  const metaAl = meta.anilistId ?? meta.aniId;
  if (metaAl !== undefined && metaAl !== null && /^\d+$/.test(String(metaAl))) {
    if (Number(metaAl) !== expected.alId) return false;
  }
  const metaMal = meta.malId;
  if (expected.malId && metaMal !== undefined && metaMal !== null && /^\d+$/.test(String(metaMal))) {
    if (Number(metaMal) !== expected.malId) return false;
  }
  // When Anivexa explicitly matched this block by exact AniList ID mapping (e.g. mmani returns romaji title "Ore dake Level Up na Ken BD"), allow valid romaji alias
  if (expected.matchedByAniListMapping && String(meta.matchedBy || '').toLowerCase() === 'anilist-id') {
    return true;
  }
  const metaTitle = typeof meta.title === 'string' ? meta.title.trim() : '';
  if (metaTitle && expected.titles && expected.titles.length > 0 && !isPlaceholderAnivexaName(metaTitle)) {
    const validTitles = expected.titles.filter((t) => t && t !== 'Anime Stream');
    if (validTitles.length > 0 && !validTitles.some((t) => titlesMatchStrictly(metaTitle, t))) {
      return false;
    }
  }
  return true;
}

function verifyAnivexaWatchPayload(
  payload: any,
  expected: { alId?: number | null; malId?: number | null; ep: number; titles?: string[] }
): boolean {
  if (!payload || typeof payload !== 'object' || payload.error) return false;
  const pAl = payload.anilistId !== undefined && payload.anilistId !== null && /^\d+$/.test(String(payload.anilistId))
    ? Number(payload.anilistId)
    : null;
  if (expected.alId && pAl && pAl !== expected.alId) return false;

  const pMal = payload.malId !== undefined && payload.malId !== null && /^\d+$/.test(String(payload.malId))
    ? Number(payload.malId)
    : null;
  if (expected.malId && pMal && pMal !== expected.malId) return false;

  const pEp = payload.episode ?? payload.ep;
  if (pEp !== undefined && pEp !== null && /^\d+$/.test(String(pEp))) {
    if (Number(pEp) !== expected.ep) return false;
  }

  const pTitle = typeof payload.anime === 'string' ? payload.anime : (typeof payload.title === 'string' ? payload.title : '');
  if (pTitle && expected.titles && expected.titles.length > 0 && !isPlaceholderAnivexaName(pTitle)) {
    const validTitles = expected.titles.filter((t) => t && t !== 'Anime Stream');
    if (validTitles.length > 0 && !validTitles.some((t) => titlesMatchStrictly(pTitle, t))) {
      return false;
    }
  }
  return true;
}

function classifyAnivexaStreamLanguage(streamObj: any, defaultAudio: string): string {
  const detected = detectLanguageFromSignals(
    {
      languageCode: streamObj?.languageCode,
      language: streamObj?.language,
      lang: streamObj?.lang,
      dub: streamObj?.dub,
      audio: streamObj?.audio || streamObj?.audioType,
      isDub: streamObj?.isDub,
      locale: streamObj?.locale,
      version: streamObj?.version,
      category: streamObj?.category,
      tag: streamObj?.tag,
      label: streamObj?.label,
      server: streamObj?.server,
      name: streamObj?.name,
      title: streamObj?.title,
    },
    { defaultType: defaultAudio.toLowerCase() === 'sub' ? 'sub' : 'dub' }
  );
  return detected.lang;
}

function buildProxiedStreamInfo(
  streamObj: any,
  rootPayload: any,
  provider: string,
  lang: string
): {
  streamUrl: string;
  embedUrl: string | null;
  m3u8: string | null;
  mp4: string | null;
  playbackMode: 'hls' | 'mp4' | 'iframe';
  downloads: AnivexaDownloadLink[];
} | null {
  const rawType = String(streamObj?.type || '').toLowerCase();
  const rawUrl = safeHttpUrl(streamObj?.url);
  const rawEmbed = safeHttpUrl(streamObj?.embed);
  const referer =
    safeHttpUrl(streamObj?.headers?.Referer || streamObj?.headers?.referer || streamObj?.referer || rootPayload?.headers?.Referer) ||
    '';

  const downloads: AnivexaDownloadLink[] = [];
  const backupUrl = safeHttpUrl(streamObj?.backup);
  if (backupUrl && !isBrokenUpstreamUrl(backupUrl)) {
    downloads.push({
      label: streamObj?.quality ? `Download (${streamObj.quality})` : 'Backup Download',
      url: backupUrl,
      quality: streamObj?.quality ? String(streamObj.quality) : undefined,
    });
  }

  if (rawUrl && !isBrokenUpstreamUrl(rawUrl)) {
    const hasEncryptedPlaylist = Boolean(streamObj?.playlist_key || streamObj?.key);
    const isEmbedOnly =
      rawType === 'embed' ||
      hasEncryptedPlaylist ||
      (!rawUrl.includes('.m3u8') && !rawUrl.includes('/stream/') && !rawUrl.includes('.mp4') && Boolean(rawEmbed && rawEmbed === rawUrl));
    if (isEmbedOnly) {
      const targetEmbed = (hasEncryptedPlaylist ? rawEmbed : (rawEmbed || rawUrl)) || '';
      if (!targetEmbed || isBrokenUpstreamUrl(targetEmbed)) return null;
      return {
        streamUrl: targetEmbed,
        embedUrl: targetEmbed,
        m3u8: null,
        mp4: null,
        playbackMode: 'iframe',
        downloads,
      };
    }

    if (rawType === 'mp4' || /\.mp4(?:$|\?)/i.test(rawUrl)) {
      const mp4Playable = referer
        ? `/api/anivault/proxy/video?url=${encodeURIComponent(rawUrl)}&ref=${encodeURIComponent(referer)}`
        : rawUrl;
      return {
        streamUrl: mp4Playable,
        embedUrl: rawEmbed,
        m3u8: null,
        mp4: rawUrl,
        playbackMode: 'mp4',
        downloads: downloads.length > 0 ? downloads : [{ label: streamObj?.quality ? `MP4 ${streamObj.quality}` : 'MP4 Download', url: rawUrl }],
      };
    }

    const effectivePreferLang = lang === 'multi' ? 'hindi' : lang;
    const proxiedHls = buildLocalHlsProxyUrl(rawUrl, referer, effectivePreferLang);
    return {
      streamUrl: proxiedHls,
      embedUrl: rawEmbed,
      m3u8: rawUrl,
      mp4: null,
      playbackMode: 'hls',
      downloads,
    };
  }

  if (rawEmbed && !isBrokenUpstreamUrl(rawEmbed)) {
    return {
      streamUrl: rawEmbed,
      embedUrl: rawEmbed,
      m3u8: null,
      mp4: null,
      playbackMode: 'iframe',
      downloads,
    };
  }

  return null;
}

function normalizeAnivexaSubtitles(rawSubs: any, referer?: string): Array<{ url: string; lang: string; label?: string; default?: boolean }> {
  if (!Array.isArray(rawSubs)) return [];
  const out: Array<{ url: string; lang: string; label?: string; default?: boolean }> = [];
  const seen = new Set<string>();
  for (const s of rawSubs) {
    const url = safeHttpUrl(s?.url || s?.src || s?.file);
    if (!url || seen.has(url.toLowerCase())) continue;
    seen.add(url.toLowerCase());
    const lang = String(s?.lang || s?.label || s?.language || 'English').trim() || 'English';
    if (/thumbnails?/i.test(lang)) continue;
    const refPart = referer ? `&ref=${encodeURIComponent(referer)}` : '';
    out.push({
      url: `/api/anivault/proxy/subtitle?url=${encodeURIComponent(url)}${refPart}`,
      lang,
      label: lang,
      default: /eng/i.test(lang),
    });
  }
  return out;
}

export async function discoverAnivexaServers(params: {
  anilistId?: number | null;
  malId?: number | null;
  title?: string;
  titles?: string[];
  ep: number;
}): Promise<{
  sub: AnivexaCategorizedItem[];
  englishDub: AnivexaCategorizedItem[];
  hindiDub: AnivexaCategorizedItem[];
  koreanDub: AnivexaCategorizedItem[];
  embed: AnivexaCategorizedItem[];
  byCategory: Record<string, AnivexaCategorizedItem[]>;
  dubGroups: DubGroupSummary<AnivexaCategorizedItem>[];
}> {
  const empty = {
    sub: [],
    englishDub: [],
    hindiDub: [],
    koreanDub: [],
    embed: [],
    byCategory: {} as Record<string, AnivexaCategorizedItem[]>,
    dubGroups: [] as DubGroupSummary<AnivexaCategorizedItem>[],
  };
  const alId = params.anilistId && Number.isFinite(params.anilistId) ? Number(params.anilistId) : null;
  if (!alId || alId <= 0) return empty;
  const ep = Math.max(1, Number(params.ep) || 1);
  const titleList = params.titles?.length ? params.titles : (params.title ? [params.title] : []);
  const cleanTitleList = titleList.filter((t) => t && !isPlaceholderAnivexaName(t));

  const cacheKey = `avx_disc_v4:${alId}:${ep}`;
  const cached = getCached<typeof empty>(cacheKey);
  if (cached) return cached;

  // Query fast multi-language/stream providers separately from slower KAA (~6.7s) and omit 21s animegg from default bundle so nothing times out
  const providerBatchConfigs: Array<{ providers: string[]; timeoutMs: number }> = [
    { providers: ['reanime', 'animesalt'], timeoutMs: 5200 },
    { providers: ['mmani', 'animedunya'], timeoutMs: 5200 },
    { providers: ['kaa'], timeoutMs: 8200 },
  ];

  let targetAlId = alId;
  let batchResults = await Promise.all(
    providerBatchConfigs.map(({ providers, timeoutMs }) =>
      fetchAnivexaJson<any>(`/episodes/${providers.join('/')}/${targetAlId}`, { timeoutMs, ttlSec: 240 })
    )
  );

  let validBundles = batchResults.filter((b): b is Record<string, any> => Boolean(b && typeof b === 'object'));

  // If direct AniList ID returned no valid bundles, try strict title-verified Anivexa search to locate alternate ID
  if (validBundles.length === 0 && cleanTitleList.length > 0) {
    const searchRes = await fetchAnivexaJson<any>(`/search?q=${encodeURIComponent(cleanTitleList[0])}`, {
      timeoutMs: 3600,
      ttlSec: 300,
    });
    const candidates: any[] = Array.isArray(searchRes?.results)
      ? searchRes.results
      : Array.isArray(searchRes?.data)
      ? searchRes.data
      : Array.isArray(searchRes)
      ? searchRes
      : [];
    const strictHit = candidates
      .map((c) => {
        const cAl = Number(c?.anilistId ?? c?.aniId ?? c?.id);
        const cTitle = String(c?.title || c?.name || c?.romaji || '').trim();
        const cFormat = c?.format || c?.type;
        if (!Number.isFinite(cAl) || cAl <= 0 || cAl === targetAlId) return { c, score: 0 };
        if (!cTitle || isPlaceholderAnivexaName(cTitle) || isPlaceholderTitle(cTitle)) return { c, score: 0 };
        const score = scoreStrictTitleMatch(cTitle, cleanTitleList, { formatA: cFormat });
        return { c, score };
      })
      .filter((x) => x.score >= 80)
      .sort((a, b) => b.score - a.score)[0]?.c;
    const altAlId = strictHit ? Number(strictHit.anilistId ?? strictHit.aniId ?? strictHit.id) : 0;
    if (altAlId > 0) {
      targetAlId = altAlId;
      batchResults = await Promise.all(
        providerBatchConfigs.map(({ providers, timeoutMs }) =>
          fetchAnivexaJson<any>(`/episodes/${providers.join('/')}/${targetAlId}`, { timeoutMs, ttlSec: 240 })
        )
      );
      validBundles = batchResults.filter((b): b is Record<string, any> => Boolean(b && typeof b === 'object'));
    }
  }

  if (validBundles.length === 0) return empty;

  const primaryMappingsBundle = validBundles.find((b) => b.mappings && typeof b.mappings === 'object') || validBundles[0];
  const mappings = primaryMappingsBundle.mappings && typeof primaryMappingsBundle.mappings === 'object' ? primaryMappingsBundle.mappings : null;
  const mappingAlId = mappings?.id ?? mappings?.aniId;
  if (mappingAlId !== undefined && mappingAlId !== null && /^\d+$/.test(String(mappingAlId)) && Number(mappingAlId) !== alId) {
    return empty;
  }
  if (params.malId && mappings?.malId && Number(mappings.malId) !== params.malId) {
    return empty;
  }

  const mappingTitles = [
    typeof mappings?.title === 'string' ? mappings.title : '',
    typeof mappings?.romaji === 'string' ? mappings.romaji : '',
    ...(Array.isArray(mappings?.synonyms) ? mappings.synonyms.filter((s: any) => typeof s === 'string') : []),
  ].filter((t) => t && !isPlaceholderAnivexaName(t));

  const expandedTitles = Array.from(
    new Set([...titleList, ...mappingTitles].filter((t) => t && !isPlaceholderAnivexaName(t)))
  );

  if (
    titleList.length > 0 &&
    mappingTitles.length > 0 &&
    !titleList.some((t) => mappingTitles.some((mt) => titlesMatchStrictly(t, mt)))
  ) {
    return empty;
  }

  const blockMap = new Map<string, { provider: string; meta?: any; episodes?: any; error?: any }>();
  for (const epBundle of validBundles) {
    if (Array.isArray(epBundle.providers)) {
      for (const b of epBundle.providers) {
        const pKey = String(b?.provider || '').trim().toLowerCase();
        if (pKey && !blockMap.has(pKey)) blockMap.set(pKey, { ...b, provider: pKey });
      }
    }
    for (const pKey of FAST_ANIVEXA_PROVIDERS) {
      if (epBundle[pKey] && typeof epBundle[pKey] === 'object' && !blockMap.has(pKey)) {
        blockMap.set(pKey, { provider: pKey, ...epBundle[pKey] });
      }
    }
  }
  const providerBlocks = Array.from(blockMap.values());

  const byCategory: Record<string, AnivexaCategorizedItem[]> = {
    sub: [],
    englishDub: [],
    hindiDub: [],
    koreanDub: [],
    embed: [],
  };
  const pushToCat = (catKey: string, item: AnivexaCategorizedItem) => {
    if (!byCategory[catKey]) byCategory[catKey] = [];
    if (!byCategory[catKey].some((x) => x.id === item.id)) {
      byCategory[catKey].push(item);
    }
  };

  const multiLangWatchTasks: Array<Promise<void>> = [];

  for (const block of providerBlocks) {
    if (!block || block.error) continue;
    const prov = String(block.provider || '').trim().toLowerCase();
    if (!prov || BLOCKED_ANIVEXA_PROVIDERS.has(prov)) continue;
    if (
      !verifyAnivexaBlockIdentity(block.meta, {
        alId,
        malId: params.malId,
        titles: expandedTitles,
        matchedByAniListMapping: Boolean(mappingAlId && Number(mappingAlId) === alId),
      })
    ) {
      continue;
    }

    const epsObj = block.episodes || {};
    const audioKeys = Object.keys(epsObj).filter((k) => Array.isArray(epsObj[k]) && epsObj[k].length > 0);
    for (const audioKey of audioKeys) {
      const epArr = Array.isArray(epsObj[audioKey]) ? epsObj[audioKey] : [];
      const matchEp = epArr.find((e: any) => Number(e?.number ?? e?.ep) === ep && typeof e?.id === 'string' && e.id.trim());
      if (!matchEp) continue;

      const watchPath = normalizeWatchPath(matchEp.id, prov, alId, audioKey);
      // Remember valid watchPath in cache so explicit resolve never guesses
      setCached(`avx_watchpath:${prov}:${alId}:${audioKey}:${ep}`, watchPath, 300);

      // AnimeSalt, AnimeDunya, and any multi/all audio buckets bundle multiple languages (Hindi, English, Tamil, Telugu, Malayalam, Bengali, etc.)
      const shouldUnpackWatch =
        prov === 'animesalt' ||
        prov === 'animedunya' ||
        /^(multi|all|hindi|indian)$/i.test(audioKey);

      if (shouldUnpackWatch) {
        multiLangWatchTasks.push(
          (async () => {
            const watchData = await fetchAnivexaJson<any>(watchPath, { timeoutMs: 4200, ttlSec: 300 });
            if (!watchData || !verifyAnivexaWatchPayload(watchData, { alId, malId: params.malId, ep, titles: expandedTitles })) {
              return;
            }
            const streams: any[] = Array.isArray(watchData.streams) ? watchData.streams : [];
            if (streams.length === 0 && watchData.stream_url) {
              streams.push({
                url: watchData.stream_url,
                type: String(watchData.stream_url).includes('.mp4') ? 'mp4' : 'hls',
                server: watchData.server,
              });
            }
            const hlsPerM3u8 = new Map<string, { langs: Set<string>; idx: number; st: any; info: any; cleanBase: string }>();

            streams.forEach((st, idx) => {
              const lang = classifyAnivexaStreamLanguage(st, audioKey);
              const spec = getSpecForLangOrCategory(lang);
              const info = buildProxiedStreamInfo(st, watchData, prov, lang);
              if (!info) return;

              const rawServer = st?.server || st?.name || st?.label;
              const langDisplay = spec.shortLabel;
              const cleanName = sanitizeAnivexaServerLabel(rawServer, prov, langDisplay);
              const langCat = spec.category;
              const primaryCat = info.playbackMode === 'iframe' ? 'embed' : langCat;
              const itemId = `anivexa-${prov}-${audioKey}-${lang}-${idx}-${info.playbackMode}`;
              const entry: AnivexaCategorizedItem = {
                id: itemId,
                name: cleanName,
                category: primaryCat,
                provider: `anivexa:${prov}:${audioKey}:${ep}:${lang}:${idx}`,
                railwaySource: 'external',
                type: spec.type,
                lang,
                playbackType: info.playbackMode,
                isAv: info.playbackMode !== 'iframe',
                status: 'ready',
                tag: info.playbackMode === 'iframe' ? `${langDisplay} Embed` : info.playbackMode.toUpperCase(),
                embedUrl: info.embedUrl,
                streamUrl: info.streamUrl,
                downloadUrl: info.downloads[0]?.url || null,
                downloads: info.downloads.length > 0 ? info.downloads : undefined,
              };

              if (info.playbackMode === 'iframe') {
                pushToCat('embed', entry);
                // Also expose in the specific language bucket so any dub with an embed is discoverable cleanly
                pushToCat(langCat, {
                  ...entry,
                  id: `anivexa-${prov}-${audioKey}-${lang}-emb-${idx}`,
                  category: langCat,
                });
              } else {
                pushToCat(langCat, entry);
                if (info.playbackMode === 'hls' && info.m3u8) {
                  const key = info.m3u8.split('#')[0];
                  const grp = hlsPerM3u8.get(key) || {
                    langs: new Set<string>(),
                    idx,
                    st,
                    info,
                    cleanBase: sanitizeAnivexaServerLabel(rawServer, prov, null),
                  };
                  const extraTracks = Array.isArray(st?.audioTracks)
                    ? st.audioTracks
                    : Array.isArray(st?.audioLanguages)
                    ? st.audioLanguages
                    : Array.isArray(st?.languages)
                    ? st.languages
                    : [];
                  if (lang && lang !== 'multi') grp.langs.add(lang);
                  for (const tr of extraTracks) {
                    const trLang = detectLanguageFromSignals(
                      typeof tr === 'string' ? { lang: tr, name: tr } : tr,
                      { defaultType: 'dub' }
                    ).lang;
                    if (trLang && trLang !== 'multi') grp.langs.add(trLang);
                  }
                  hlsPerM3u8.set(key, grp);
                }
              }
            });

            // Expose a Multi-Audio HLS card when a single HLS master playlist carries >= 2 languages
            for (const [, grp] of hlsPerM3u8.entries()) {
              if (grp.langs.size >= 2) {
                const multiId = `anivexa-${prov}-${audioKey}-multi-${grp.idx}-hls`;
                const multiInfo = buildProxiedStreamInfo(grp.st, watchData, prov, 'multi');
                if (multiInfo) {
                  pushToCat('multiAudio', {
                    id: multiId,
                    name: `${grp.cleanBase} Multi-Audio (${grp.langs.size} Tracks)`,
                    category: 'multiAudio',
                    provider: `anivexa:${prov}:${audioKey}:${ep}:multi:${grp.idx}`,
                    railwaySource: 'external',
                    type: 'dub',
                    lang: 'multi',
                    playbackType: 'hls',
                    isAv: true,
                    status: 'ready',
                    tag: `${grp.langs.size} Tracks HLS`,
                    embedUrl: multiInfo.embedUrl,
                    streamUrl: multiInfo.streamUrl,
                    downloadUrl: multiInfo.downloads[0]?.url || null,
                    downloads: multiInfo.downloads.length > 0 ? multiInfo.downloads : undefined,
                  });
                }
              }
            }
          })()
        );
        continue;
      }

      const detected = detectLanguageFromSignals(
        {
          category: audioKey,
          lang: matchEp.lang || matchEp.language || matchEp.languageCode || epsObj.lang,
          dub: matchEp.dub,
          audio: matchEp.audio || matchEp.audioType,
          locale: matchEp.locale,
          version: matchEp.version,
          isDub: matchEp.isDub,
          title: matchEp.title,
        },
        { defaultType: audioKey.toLowerCase() === 'sub' ? 'sub' : 'dub' }
      );
      const spec = getSpecForLangOrCategory(detected.lang);
      const baseDisplay = PROVIDER_DISPLAY_LABELS[prov] || sanitizeAnivexaServerLabel(prov, prov);
      const isSub = spec.type === 'sub';
      const item: AnivexaCategorizedItem = {
        id: `anivexa-${prov}-${audioKey}-${spec.lang}`,
        name: isSub ? baseDisplay : `${baseDisplay} (${spec.shortLabel})`,
        category: spec.category,
        provider: `anivexa:${prov}:${audioKey}:${ep}:${spec.lang}`,
        railwaySource: 'external',
        type: spec.type,
        lang: spec.lang,
        playbackType: prov === 'animegg' ? 'mp4' : 'hls',
        isAv: true,
        status: 'ready',
        tag: prov === 'animegg' ? 'MP4' : 'Backup HLS',
      };
      pushToCat(spec.category, item);
    }
  }

  if (multiLangWatchTasks.length > 0) {
    await Promise.race([
      Promise.allSettled(multiLangWatchTasks),
      new Promise<void>((resolve) => setTimeout(resolve, 4300)),
    ]);
  }

  const dubGroups = buildDubGroupsFromCategories(byCategory);
  const out = {
    sub: byCategory.sub || [],
    englishDub: byCategory.englishDub || [],
    hindiDub: byCategory.hindiDub || [],
    koreanDub: byCategory.koreanDub || [],
    embed: byCategory.embed || [],
    byCategory,
    dubGroups,
  };
  if (Object.values(byCategory).some((arr) => arr.length > 0)) {
    setCached(cacheKey, out, 240);
  }
  return out;
}

export async function resolveAnivexaServer(params: {
  provider: string;
  serverId?: string;
  anilistId?: number | null;
  malId?: number | null;
  title?: string;
  titles?: string[];
  ep: number;
  type: 'sub' | 'dub';
  lang?: string;
}): Promise<AnivexaResolvedStream | { unavailable: true; error: string } | null> {
  const alId = params.anilistId && Number.isFinite(params.anilistId) ? Number(params.anilistId) : null;
  const ep = Math.max(1, Number(params.ep) || 1);
  if (!alId) {
    return { unavailable: true, error: 'Anivexa backup requires a valid AniList ID.' };
  }

  // Format: anivexa:<prov>:<audioKey>:<ep>[:<lang>:<idx>]
  const parts = String(params.provider || '').split(':');
  const prov = (parts[1] || '').toLowerCase();
  const audioKey: string = parts[2] || params.type;
  const requestedSpec = getSpecForLangOrCategory(parts[4] || params.lang || (audioKey.toLowerCase() === 'dub' ? 'english' : 'japanese'));
  const requestedLang = requestedSpec.lang;
  const explicitIdx = parts[5] !== undefined && /^\d+$/.test(parts[5]) ? Number(parts[5]) : null;
  const titleList = params.titles?.length ? params.titles : (params.title ? [params.title] : []);

  if (!prov || BLOCKED_ANIVEXA_PROVIDERS.has(prov)) {
    return { unavailable: true, error: 'Selected backup source is disabled.' };
  }

  let watchPath = getCached<string>(`avx_watchpath:${prov}:${alId}:${audioKey}:${ep}`);
  if (!watchPath) {
    const epBundle = await fetchAnivexaJson<any>(`/episodes/${encodeURIComponent(prov)}/${alId}`, {
      timeoutMs: prov === 'kaa' ? 8200 : 4800,
      ttlSec: 240,
    });
    const mappingAlId = epBundle?.mappings?.id ?? epBundle?.mappings?.aniId;
    if (mappingAlId && Number(mappingAlId) !== alId) {
      return { unavailable: true, error: `${PROVIDER_DISPLAY_LABELS[prov] || prov} did not match AniList ID ${alId}.` };
    }
    const block = Array.isArray(epBundle?.providers)
      ? epBundle.providers.find((b: any) => String(b?.provider || '').toLowerCase() === prov && !b.error)
      : epBundle?.[prov] && typeof epBundle[prov] === 'object' && !epBundle[prov].error
      ? { provider: prov, ...epBundle[prov] }
      : null;
    const mappingTitle = typeof epBundle?.mappings?.title === 'string' ? epBundle.mappings.title.trim() : '';
    if (titleList.length > 0 && mappingTitle && !isPlaceholderAnivexaName(mappingTitle)) {
      if (!titleList.some((t) => titlesMatchStrictly(t, mappingTitle))) {
        return { unavailable: true, error: `${PROVIDER_DISPLAY_LABELS[prov] || prov} did not match "${titleList[0]}".` };
      }
    }
    const expandedTitles = Array.from(
      new Set([...titleList, mappingTitle].filter((t) => t && !isPlaceholderAnivexaName(t)))
    );
    if (
      !block ||
      !verifyAnivexaBlockIdentity(block.meta, {
        alId,
        malId: params.malId,
        titles: expandedTitles,
        matchedByAniListMapping: Boolean(mappingAlId && Number(mappingAlId) === alId),
      })
    ) {
      return { unavailable: true, error: `${PROVIDER_DISPLAY_LABELS[prov] || prov} did not match this anime.` };
    }
    const epArr = Array.isArray(block.episodes?.[audioKey])
      ? block.episodes[audioKey]
      : Array.isArray(block.episodes?.[params.type])
      ? block.episodes[params.type]
      : [];
    const matchEp = epArr.find((e: any) => Number(e?.number ?? e?.ep) === ep && typeof e?.id === 'string');
    if (!matchEp) {
      return { unavailable: true, error: `${PROVIDER_DISPLAY_LABELS[prov] || prov} does not have Episode ${ep}.` };
    }
    watchPath = normalizeWatchPath(matchEp.id, prov, alId, audioKey);
    setCached(`avx_watchpath:${prov}:${alId}:${audioKey}:${ep}`, watchPath, 300);
  }

  const watchData = await fetchAnivexaJson<any>(watchPath, { timeoutMs: prov === 'kaa' ? 8200 : 5800, ttlSec: 300 });
  if (!watchData) {
    return { unavailable: true, error: `${PROVIDER_DISPLAY_LABELS[prov] || prov} stream timed out.` };
  }
  const explicitCallerTitle = params.title && params.title !== 'Anime Stream' && !isPlaceholderAnivexaName(params.title)
    ? params.title.trim()
    : '';
  const effectiveTitlesForMatch = titleList.length > 0
    ? titleList
    : (explicitCallerTitle ? [explicitCallerTitle] : []);
  const watchTitle = typeof watchData.anime === 'string' ? watchData.anime : (typeof watchData.title === 'string' ? watchData.title : '');
  const titleMismatchWhenExplicit =
    Boolean(effectiveTitlesForMatch.length > 0 && watchTitle && !isPlaceholderAnivexaName(watchTitle)) &&
    !effectiveTitlesForMatch.some((t) => titlesMatchStrictly(t, watchTitle));
  if (
    titleMismatchWhenExplicit ||
    !verifyAnivexaWatchPayload(watchData, {
      alId,
      malId: params.malId,
      ep,
      titles: effectiveTitlesForMatch,
    })
  ) {
    return { unavailable: true, error: `${PROVIDER_DISPLAY_LABELS[prov] || prov} returned a mismatched show or episode.` };
  }

  const streams: any[] = Array.isArray(watchData.streams) ? watchData.streams : [];
  const chosenRaw =
    explicitIdx !== null && streams[explicitIdx]
      ? [streams[explicitIdx]]
      : streams.filter((s) => {
          const cLang = classifyAnivexaStreamLanguage(s, audioKey);
          if (requestedLang === 'multi') {
            return cLang === 'multi' || cLang === 'hindi' || cLang === 'english' || String(s?.type || '').toLowerCase() !== 'embed';
          }
          if (requestedLang) {
            return cLang === requestedLang;
          }
          return true;
        });

  const candidates =
    chosenRaw.length > 0
      ? chosenRaw
      : explicitIdx === null && streams.length > 0 && (requestedLang === 'english' || requestedLang === 'japanese' || requestedLang === 'multi')
      ? streams
      : [];
  if (candidates.length === 0 && watchData.stream_url) {
    candidates.push({
      url: watchData.stream_url,
      type: String(watchData.stream_url).includes('.mp4') ? 'mp4' : 'hls',
      server: watchData.server,
      subtitles: watchData.subtitles,
      intro: watchData.intro,
      outro: watchData.outro,
    });
  }

  for (const st of candidates) {
    const lang = classifyAnivexaStreamLanguage(st, audioKey);
    const langSpec = getSpecForLangOrCategory(lang);
    const info = buildProxiedStreamInfo(st, watchData, prov, lang);
    if (!info) continue;

    const referer =
      safeHttpUrl(st?.headers?.Referer || st?.headers?.referer || st?.referer || watchData?.headers?.Referer) || '';
    const subs = normalizeAnivexaSubtitles(st?.subtitles || watchData?.subtitles, referer);
    const intro =
      st?.intro && typeof st.intro.start === 'number' && typeof st.intro.end === 'number'
        ? st.intro
        : watchData?.intro && typeof watchData.intro.start === 'number'
        ? watchData.intro
        : null;
    const outro =
      st?.outro && typeof st.outro.start === 'number' && typeof st.outro.end === 'number'
        ? st.outro
        : watchData?.outro && typeof watchData.outro.start === 'number'
        ? watchData.outro
        : null;

    const cleanServer = sanitizeAnivexaServerLabel(
      st?.server || st?.name || st?.label || watchData?.server,
      prov,
      langSpec.shortLabel
    );

    const resolvedLang = requestedLang === 'multi' ? 'multi' : lang;
    const rawTracks = Array.isArray(st?.audioTracks)
      ? st.audioTracks
      : Array.isArray(st?.audioLanguages)
      ? st.audioLanguages
      : Array.isArray(st?.languages)
      ? st.languages
      : [];
    const audioLanguages = Array.from(
      new Set(
        rawTracks
          .map((t: any) =>
            detectLanguageFromSignals(typeof t === 'string' ? { lang: t, name: t } : t, { defaultType: 'dub' }).lang
          )
          .filter((l: string) => l && l !== 'multi')
      )
    ) as string[];

    return {
      anilistId: alId,
      malId: params.malId || null,
      animeTitle: typeof watchData.anime === 'string' && !isPlaceholderAnivexaName(watchData.anime) ? watchData.anime : params.title,
      episode: ep,
      streamUrl: info.streamUrl,
      m3u8: info.m3u8,
      mp4: info.mp4,
      embedUrl: info.embedUrl,
      downloadUrl: info.downloads[0]?.url || null,
      downloads: info.downloads.length > 0 ? info.downloads : undefined,
      playbackMode: info.playbackMode,
      serverName: cleanServer,
      provider: params.provider,
      subtitles: subs,
      intro,
      outro,
      detectedLanguage: resolvedLang,
      ...(audioLanguages.length > 0 ? { audioLanguages } : {}),
    };
  }

  return { unavailable: true, error: `${PROVIDER_DISPLAY_LABELS[prov] || prov} has no playable ${requestedSpec.label} stream for Episode ${ep}.` };
}

export async function resolveAnivexaFallbackStream(params: {
  anilistId?: number | null;
  malId?: number | null;
  title?: string;
  titles?: string[];
  ep: number;
  preferredLang: string;
}): Promise<AnivexaResolvedStream | null> {
  const discovered = await discoverAnivexaServers({
    anilistId: params.anilistId,
    malId: params.malId,
    title: params.title,
    titles: params.titles,
    ep: params.ep,
  }).catch(() => null);
  if (!discovered) return null;

  const prefSpec = getSpecForLangOrCategory(params.preferredLang);
  const pool =
    discovered.byCategory[prefSpec.category] ||
    (prefSpec.type === 'sub' ? discovered.sub : discovered.englishDub);

  for (const item of pool) {
    if (item.streamUrl && item.playbackType !== 'iframe') {
      return {
        anilistId: params.anilistId || null,
        malId: params.malId || null,
        animeTitle: params.title,
        episode: params.ep,
        streamUrl: item.streamUrl,
        embedUrl: item.embedUrl || null,
        downloadUrl: item.downloadUrl || null,
        downloads: item.downloads,
        playbackMode: item.playbackType,
        serverName: item.name,
        provider: item.provider,
        subtitles: [],
        detectedLanguage: item.lang,
      };
    }
    const resolved = await resolveAnivexaServer({
      provider: item.provider,
      serverId: item.id,
      anilistId: params.anilistId,
      malId: params.malId,
      title: params.title,
      titles: params.titles,
      ep: params.ep,
      type: item.type,
      lang: item.lang,
    }).catch(() => null);
    if (resolved && !('unavailable' in resolved) && resolved.streamUrl) {
      return resolved;
    }
  }
  return null;
}
