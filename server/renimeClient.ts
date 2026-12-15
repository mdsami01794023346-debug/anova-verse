import { buildLocalHlsProxyUrl } from './watchAnimeWorldService.ts';
import {
  detectLanguageFromSignals,
  getSpecForLangOrCategory,
  getSpecForToken,
} from './anivault/languageUtils.ts';
import {
  titlesMatchStrictly,
  titlesMatchAny,
  scoreStrictTitleMatch,
  isPlaceholderTitle,
} from './anivault/titleMatch.ts';

// ==========================================
// API 3 (ReNime) CLIENT
// Self-hosted multi-provider streaming API (AnimeSalt, WatchAnimeWorld, Tooniboy)
// Configured via RENIME_API_URL (default: https://api3.anova.cc.cd)
// ==========================================

const DEFAULT_RENIME_BASE_URL = 'https://api3.anova.cc.cd';
const RENIME_PROVIDERS = ['animesalt', 'watchanimeworld', 'tooniboy'] as const;

export type RenimeProviderId = (typeof RENIME_PROVIDERS)[number];

function isValidNonLegacyRenimeUrl(raw: string): boolean {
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

export function getRenimeBaseUrl(): string {
  const envUrl = (process.env.RENIME_API_URL || '').trim();
  const base = isValidNonLegacyRenimeUrl(envUrl) ? envUrl : DEFAULT_RENIME_BASE_URL;
  return base.replace(/\/+$/, '');
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const renimeCache = new Map<string, CacheEntry<any>>();
const renimeInFlight = new Map<string, Promise<any>>();

function getCached<T>(key: string): T | null {
  const hit = renimeCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    renimeCache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCached<T>(key: string, data: T, ttlSec: number): void {
  if (renimeCache.size > 1500) {
    const first = renimeCache.keys().next().value;
    if (first) renimeCache.delete(first);
  }
  renimeCache.set(key, { data, expiresAt: Date.now() + ttlSec * 1000 });
}

function safeHttpUrl(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {}
  return null;
}

async function fetchRenimeJson<T = any>(
  pathWithQuery: string,
  opts: { timeoutMs?: number; ttlSec?: number } = {}
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const cleanPath = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  const ttlSec = opts.ttlSec ?? 0;
  if (ttlSec > 0) {
    const hit = getCached<T>(cleanPath);
    if (hit !== null) {
      return { ok: true, status: 200, data: hit };
    }
  }

  const existing = renimeInFlight.get(cleanPath);
  if (existing) {
    return existing as Promise<{ ok: boolean; status: number; data: T | null; error?: string }>;
  }

  const run = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 6000);
    try {
      const url = `${getRenimeBaseUrl()}${cleanPath}`;
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'AnOvA-Web/2.0',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      const parsed: any = await res.json().catch(() => null);
      if (!res.ok || !parsed || parsed.success === false) {
        return {
          ok: false,
          status: res.status,
          data: parsed,
          error: parsed?.error || parsed?.message || `HTTP ${res.status}`,
        };
      }
      if (ttlSec > 0) setCached(cleanPath, parsed, ttlSec);
      return { ok: true, status: res.status, data: parsed as T };
    } catch (err: any) {
      clearTimeout(timer);
      return {
        ok: false,
        status: 0,
        data: null,
        error: err?.name === 'AbortError' ? 'Request timed out' : (err?.message || 'ReNime network error'),
      };
    }
  })().finally(() => {
    renimeInFlight.delete(cleanPath);
  });

  renimeInFlight.set(cleanPath, run);
  return run;
}

export async function renimeHealth(): Promise<{
  ok: boolean;
  status: number;
  upstream: string;
  data: any | null;
  error?: string;
}> {
  const upstream = getRenimeBaseUrl();
  const res = await fetchRenimeJson<any>('/api/health', { timeoutMs: 6000, ttlSec: 30 });
  const payload = res.data?.data || res.data;
  const healthy = Boolean(res.ok && payload && (payload.status === 'healthy' || payload.status === 'ok' || res.data?.success));
  return {
    ok: healthy,
    status: res.status || (healthy ? 200 : 502),
    upstream,
    data: res.data,
    error: res.error,
  };
}

export async function renimeGetHome(provider?: string) {
  const qs = provider ? `?provider=${encodeURIComponent(provider)}` : '';
  return fetchRenimeJson<any>(`/api/home${qs}`, { timeoutMs: 7000, ttlSec: 180 });
}

export async function renimeSearch(q: string, provider?: string) {
  const clean = String(q || '').trim();
  if (!clean) return { ok: true, status: 200, data: { items: [] } };
  const qs = new URLSearchParams({ q: clean });
  if (provider) qs.set('provider', provider);
  return fetchRenimeJson<any>(`/api/search?${qs.toString()}`, { timeoutMs: 6000, ttlSec: 300 });
}

export async function renimeGetInfo(id: string, provider?: string) {
  const cleanId = String(id || '').trim();
  if (!cleanId) return { ok: false, status: 400, data: null, error: 'Missing id' };
  const qs = provider ? `?provider=${encodeURIComponent(provider)}` : '';
  return fetchRenimeJson<any>(`/api/info/${encodeURIComponent(cleanId)}${qs}`, { timeoutMs: 6500, ttlSec: 600 });
}

export async function renimeGetEpisodes(id: string, season: number = 1, provider?: string) {
  const cleanId = String(id || '').trim();
  const sNum = Math.max(1, Number(season) || 1);
  if (!cleanId) return { ok: false, status: 400, data: null, error: 'Missing id' };
  const qs = provider ? `?provider=${encodeURIComponent(provider)}` : '';
  return fetchRenimeJson<any>(`/api/episodes/${encodeURIComponent(cleanId)}/${sNum}${qs}`, {
    timeoutMs: 6500,
    ttlSec: 300,
  });
}

export async function renimeGetEmbed(epId: string, provider?: string) {
  const cleanEp = String(epId || '').trim();
  if (!cleanEp) return { ok: false, status: 400, data: null, error: 'Missing episode id' };
  const qs = provider ? `?provider=${encodeURIComponent(provider)}` : '';
  return fetchRenimeJson<any>(`/api/embed/${encodeURIComponent(cleanEp)}${qs}`, {
    timeoutMs: 7500,
    ttlSec: 180,
  });
}

function sanitizeRenimeCategoryImage(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase().startsWith('data:image/svg')) return '';
  return safeHttpUrl(trimmed) || '';
}

export async function renimeGetCategory(
  kind: 'network' | 'language',
  slug: string,
  page: number = 1,
  provider: string = 'animesalt'
) {
  const cleanKind = kind === 'language' ? 'language' : 'network';
  const cleanSlug = String(slug || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '');
  if (!cleanSlug) {
    return { ok: false, status: 400, data: null, error: 'Missing category slug' };
  }
  const cleanPage = Math.max(1, Number(page) || 1);
  const cleanProvider = String(provider || 'animesalt').trim().toLowerCase() || 'animesalt';

  const res = await fetchRenimeJson<any>(
    `/api/category/${encodeURIComponent(cleanKind)}/${encodeURIComponent(cleanSlug)}?provider=${encodeURIComponent(cleanProvider)}&page=${cleanPage}`,
    { timeoutMs: 7000, ttlSec: 300 }
  );

  if (res.ok && res.data?.data?.items && Array.isArray(res.data.data.items)) {
    const cleanedItems = res.data.data.items
      .filter((item: any) => item && item.id && typeof item.title === 'string' && item.title.trim())
      .map((item: any) => ({
        ...item,
        image: sanitizeRenimeCategoryImage(item.image || item.poster),
        poster: sanitizeRenimeCategoryImage(item.poster || item.image),
      }));

    return {
      ...res,
      data: {
        ...res.data,
        data: {
          ...res.data.data,
          items: cleanedItems,
        },
      },
    };
  }

  return res;
}

export interface VerifiedRenimeLanguageIndex {
  hindiTitles: string[];
  englishTitles: string[];
  hungamaTitles: string[];
  sonyYayTitles: string[];
  updatedAt: number;
}

export async function renimeGetVerifiedLanguageTitles(): Promise<VerifiedRenimeLanguageIndex> {
  const cacheKey = '__renime_verified_lang_index_v1';
  const hit = getCached<VerifiedRenimeLanguageIndex>(cacheKey);
  if (hit) return hit;

  const existing = renimeInFlight.get(cacheKey);
  if (existing) return existing as Promise<VerifiedRenimeLanguageIndex>;

  const run = (async (): Promise<VerifiedRenimeLanguageIndex> => {
    const hindiSet = new Set<string>();
    const englishSet = new Set<string>();
    const hungamaSet = new Set<string>();
    const sonyYaySet = new Set<string>();

    const addTitle = (target: Set<string>, rawTitle: unknown) => {
      if (typeof rawTitle !== 'string') return;
      const t = rawTitle.trim();
      if (t.length >= 2 && !t.startsWith('Image ') && t !== 'Unknown Title') {
        target.add(t);
      }
    };

    const tasks: Array<Promise<void>> = [
      renimeGetHome('animesalt').then((r) => {
        const d = r?.data?.data || r?.data || {};
        for (const list of Object.values(d)) {
          if (Array.isArray(list)) {
            list.forEach((it: any) => addTitle(hindiSet, it?.title || it?.name));
          }
        }
      }).catch(() => {}),
      renimeGetHome('watchanimeworld').then((r) => {
        const d = r?.data?.data || r?.data || {};
        for (const list of Object.values(d)) {
          if (Array.isArray(list)) {
            list.forEach((it: any) => addTitle(hindiSet, it?.title || it?.name));
          }
        }
      }).catch(() => {}),
    ];

    for (let p = 1; p <= 8; p += 1) {
      tasks.push(
        renimeGetCategory('language', 'hindi', p, 'animesalt').then((r) => {
          const items = r?.data?.data?.items || r?.data?.items || [];
          if (Array.isArray(items)) {
            items.forEach((it: any) => addTitle(hindiSet, it?.title));
          }
        }).catch(() => {})
      );
    }

    for (let p = 1; p <= 6; p += 1) {
      tasks.push(
        renimeGetCategory('language', 'english', p, 'animesalt').then((r) => {
          const items = r?.data?.data?.items || r?.data?.items || [];
          if (Array.isArray(items)) {
            items.forEach((it: any) => addTitle(englishSet, it?.title));
          }
        }).catch(() => {})
      );
    }

    for (let p = 1; p <= 2; p += 1) {
      tasks.push(
        renimeGetCategory('network', 'hungama-tv', p, 'animesalt').then((r) => {
          const items = r?.data?.data?.items || r?.data?.items || [];
          if (Array.isArray(items)) {
            items.forEach((it: any) => {
              addTitle(hungamaSet, it?.title);
              addTitle(hindiSet, it?.title);
            });
          }
        }).catch(() => {}),
        renimeGetCategory('network', 'sony-yay', p, 'animesalt').then((r) => {
          const items = r?.data?.data?.items || r?.data?.items || [];
          if (Array.isArray(items)) {
            items.forEach((it: any) => {
              addTitle(sonyYaySet, it?.title);
              addTitle(hindiSet, it?.title);
            });
          }
        }).catch(() => {})
      );
    }

    await Promise.allSettled(tasks);

    const payload: VerifiedRenimeLanguageIndex = {
      hindiTitles: Array.from(hindiSet),
      englishTitles: Array.from(englishSet),
      hungamaTitles: Array.from(hungamaSet),
      sonyYayTitles: Array.from(sonyYaySet),
      updatedAt: Date.now(),
    };
    setCached(cacheKey, payload, 1200);
    return payload;
  })();

  renimeInFlight.set(cacheKey, run);
  try {
    return await run;
  } finally {
    renimeInFlight.delete(cacheKey);
  }
}

export function buildRenimeHlsProxyUrl(rawM3u8Url: string, preferLang?: string, customReferer?: string): string {
  let referer = customReferer || '';
  if (!referer) {
    try {
      const host = new URL(rawM3u8Url).hostname.toLowerCase();
      if (host.includes('nekomux.com')) {
        referer = 'https://player.nekomux.com/';
      } else if (host.includes('zephyrix.org')) {
        referer = 'https://play.zephyrix.org/';
      }
    } catch {}
  }
  return buildLocalHlsProxyUrl(rawM3u8Url, referer, preferLang);
}

export function normalizeRenimeLanguage(input: {
  audioLanguage?: string | null;
  audioLabel?: string | null;
  name?: string | null;
  language?: string | null;
  audioLanguages?: string[] | null;
  multilingual?: boolean;
}): {
  lang: string;
  category: string;
  label: string;
  shortLabel: string;
  type: 'sub' | 'dub';
} {
  const rawCode = String(input.audioLanguage || input.language || '').trim();
  const rawLabel = String(input.audioLabel || '').trim();
  const rawName = String(input.name || '').trim();

  // Check explicit ISO/language code FIRST so e.g. audioLanguage:"hi" with audioLabel:"Original" maps to Hindi Dub (not Japanese Sub)
  if (rawCode) {
    const tokenSpec = getSpecForToken(rawCode);
    if (tokenSpec) {
      return {
        lang: tokenSpec.lang,
        category: tokenSpec.category,
        label: tokenSpec.label,
        shortLabel: tokenSpec.shortLabel,
        type: tokenSpec.type,
      };
    }
  }

  // Next check audioLabel when it isn't the ambiguous "Original" string without a code
  if (rawLabel && rawLabel.toLowerCase() !== 'original') {
    const labelDet = detectLanguageFromSignals({ lang: rawLabel, name: rawLabel });
    if (labelDet && labelDet.category !== 'embed') {
      return {
        lang: labelDet.lang,
        category: labelDet.category,
        label: labelDet.label,
        shortLabel: labelDet.shortLabel,
        type: labelDet.type,
      };
    }
  }

  // Check server name (e.g. "Abyss Hindi", "Abyss Tamil", "Abyss Japanese", "Abyss English")
  if (rawName) {
    const nameDet = detectLanguageFromSignals({ name: rawName });
    if (nameDet && nameDet.category !== 'embed') {
      // Only treat name match as strong if name explicitly contains a language keyword
      const explicitInName = /\b(hindi|hin|tamil|tam|telugu|tel|malayalam|bengali|bangla|marathi|kannada|punjabi|gujarati|english|eng|japanese|jpn|korean|kor|spanish|french|german|italian|russian|arabic|chinese|indonesian|thai|vietnamese|turkish|polish|multi[-\s]?audio|dual[-\s]?audio)\b/i.test(
        rawName
      );
      if (explicitInName) {
        return {
          lang: nameDet.lang,
          category: nameDet.category,
          label: nameDet.label,
          shortLabel: nameDet.shortLabel,
          type: nameDet.type,
        };
      }
    }
  }

  // If marked multilingual with multiple audio languages
  if (input.multilingual || (Array.isArray(input.audioLanguages) && input.audioLanguages.length > 1)) {
    const multiSpec = getSpecForLangOrCategory('multiAudio');
    return {
      lang: multiSpec.lang,
      category: multiSpec.category,
      label: multiSpec.label,
      shortLabel: multiSpec.shortLabel,
      type: 'dub',
    };
  }

  const fallbackSpec = getSpecForLangOrCategory('english');
  return {
    lang: fallbackSpec.lang,
    category: fallbackSpec.category,
    label: fallbackSpec.label,
    shortLabel: fallbackSpec.shortLabel,
    type: 'dub',
  };
}

function decodeAnimesaltPlayerData(embedUrl: string): Array<{ language: string; link: string }> {
  try {
    const u = new URL(embedUrl);
    const dataParam = u.searchParams.get('data');
    if (!dataParam) return [];
    const normalizedB64 = dataParam.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(normalizedB64, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded);
    if (!Array.isArray(parsed)) return [];
    const out: Array<{ language: string; link: string }> = [];
    for (const entry of parsed) {
      const link = safeHttpUrl(entry?.link || entry?.url);
      const language = String(entry?.language || entry?.lang || '').trim();
      if (link) {
        out.push({ language, link });
      }
    }
    return out;
  } catch {
    return [];
  }
}

export interface RenimeCategorizedServer {
  id: string;
  name: string;
  category: string;
  provider: string;
  railwaySource: 'renime';
  railwayServerName: string;
  type: 'sub' | 'dub';
  lang: string;
  playbackType: 'hls' | 'iframe';
  isAv: boolean;
  status: 'ready';
  tag: string;
  embedUrl: string | null;
  streamUrl: string | null;
  rawHlsUrl?: string | null;
  audioLanguages?: string[];
  audioTrack?: number | null;
}

function scoreRenimeSearchItem(
  item: any,
  candidateTitles: string[],
  isMovie: boolean
): number {
  const itemTitle = String(item?.title || item?.name || '').trim();
  if (!itemTitle || isPlaceholderTitle(itemTitle)) return -1;
  if (!titlesMatchAny(itemTitle, candidateTitles)) return -1;

  let best = 0;
  for (const t of candidateTitles) {
    if (!t || isPlaceholderTitle(t)) continue;
    if (!titlesMatchStrictly(t, itemTitle)) continue;
    const sc = scoreStrictTitleMatch(t, [itemTitle]);
    if (sc > best) best = sc;
  }
  if (best <= 0) return -1;

  const itemType = String(item?.type || '').toLowerCase();
  if (isMovie && itemType === 'movie') best += 10;
  if (!isMovie && itemType === 'series') best += 6;
  if (isMovie && itemType === 'series') best -= 20;
  if (!isMovie && itemType === 'movie') best -= 25;

  return best;
}

async function resolveProviderEpisodeSources(params: {
  provider: RenimeProviderId;
  titles: string[];
  ep: number;
  season: number;
  isMovie: boolean;
}): Promise<{ items: RenimeCategorizedServer[]; hasMultiAudio: boolean }> {
  const { provider, titles, ep, season, isMovie } = params;
  const searchTitles = titles.filter((t) => t && !isPlaceholderTitle(t)).slice(0, 2);
  if (searchTitles.length === 0) return { items: [], hasMultiAudio: false };

  let bestMatch: { id: string; title: string; score: number } | null = null;
  let preloadedEpRes: Awaited<ReturnType<typeof renimeGetEpisodes>> | null = null;

  for (const qTitle of searchTitles) {
    const sRes = await renimeSearch(qTitle, provider);
    const items: any[] = Array.isArray(sRes.data?.data?.items)
      ? sRes.data.data.items
      : Array.isArray(sRes.data?.items)
      ? sRes.data.items
      : Array.isArray(sRes.data?.data)
      ? sRes.data.data
      : [];
    for (const item of items) {
      const sc = scoreRenimeSearchItem(item, titles, isMovie);
      if (sc > (bestMatch?.score ?? -1)) {
        bestMatch = { id: String(item.id), title: String(item.title), score: sc };
      }
    }
    if (bestMatch && bestMatch.score >= 90) break;
  }

  // Fallback: ReNime /api/search can return unrelated items or empty for valid slugs (e.g. dan-da-dan, demon-slayer, naruto)
  if (!bestMatch || bestMatch.score < 50) {
    const slugCandidates = Array.from(
      new Set(
        titles
          .filter((t) => t && !isPlaceholderTitle(t))
          .flatMap((t) => {
            const base = t
              .toLowerCase()
              .replace(/['’]/g, '')
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '');
            const colonHead = t.includes(':')
              ? t
                  .split(':')[0]
                  .toLowerCase()
                  .replace(/['’]/g, '')
                  .replace(/[^a-z0-9]+/g, '-')
                  .replace(/^-+|-+$/g, '')
              : '';
            return [base, colonHead].filter((s) => s.length >= 3);
          })
      )
    ).slice(0, 3);

    for (const slug of slugCandidates) {
      const [infoRes, epCheckRes] = await Promise.all([
        renimeGetInfo(slug, provider),
        renimeGetEpisodes(slug, season, provider),
      ]);
      const epArr: any[] = Array.isArray(epCheckRes.data?.data?.episodes)
        ? epCheckRes.data.data.episodes
        : Array.isArray(epCheckRes.data?.episodes)
        ? epCheckRes.data.episodes
        : [];
      if (epArr.length === 0) continue;

      const infoData = infoRes.data?.data || infoRes.data;
      const infoTitle = String(infoData?.title || '').trim();
      if (infoTitle && !titlesMatchAny(infoTitle, titles)) continue;
      if (infoData?.type) {
        const infoIsMov = String(infoData.type).toLowerCase() === 'movie';
        if (isMovie && !infoIsMov) continue;
        if (!isMovie && infoIsMov) continue;
      }

      bestMatch = { id: slug, title: infoTitle || titles[0], score: 95 };
      preloadedEpRes = epCheckRes;
      break;
    }
  }

  if (!bestMatch || bestMatch.score < 50) {
    return { items: [], hasMultiAudio: false };
  }

  const epRes = preloadedEpRes || (await renimeGetEpisodes(bestMatch.id, season, provider));
  const episodesList: any[] = Array.isArray(epRes.data?.data?.episodes)
    ? epRes.data.data.episodes
    : Array.isArray(epRes.data?.episodes)
    ? epRes.data.episodes
    : [];

  if (episodesList.length === 0) {
    return { items: [], hasMultiAudio: false };
  }

  const sortedEpisodes = [...episodesList].sort(
    (a, b) => (Number(a?.episode) || 0) - (Number(b?.episode) || 0)
  );

  const targetEpObj =
    sortedEpisodes.find((e) => Number(e?.episode) === ep) ||
    sortedEpisodes.find((e) => {
      const idStr = String(e?.id || '');
      return (
        new RegExp(`-${season}x0?${ep}$`, 'i').test(idStr) ||
        new RegExp(`-season-${season}-episode-0?${ep}$`, 'i').test(idStr) ||
        new RegExp(`-episode-0?${ep}$`, 'i').test(idStr) ||
        new RegExp(`\\b(?:ep|episode)\\s*0?${ep}\\b`, 'i').test(String(e?.title || ''))
      );
    }) ||
    (season === 1 && sortedEpisodes[ep - 1] ? sortedEpisodes[ep - 1] : null);

  if (!targetEpObj?.id) {
    return { items: [], hasMultiAudio: false };
  }

  const embedRes = await renimeGetEmbed(String(targetEpObj.id), provider);
  const serversList: any[] = Array.isArray(embedRes.data?.data?.servers)
    ? embedRes.data.data.servers
    : Array.isArray(embedRes.data?.servers)
    ? embedRes.data.servers
    : [];

  if (serversList.length === 0) {
    return { items: [], hasMultiAudio: false };
  }

  const provDisplay =
    provider === 'animesalt'
      ? 'AnimeSalt'
      : provider === 'watchanimeworld'
      ? 'WatchAnimeWorld'
      : 'Tooniboy';

  const items: RenimeCategorizedServer[] = [];
  let hasMultiAudio = false;

  // Group direct HLS servers by master URL so multi-track master playlists ALSO register a Multi-Audio option
  const hlsByUrl = new Map<string, Array<{ raw: any; norm: ReturnType<typeof normalizeRenimeLanguage> }>>();

  for (let i = 0; i < serversList.length; i++) {
    const srv = serversList[i];
    if (!srv || typeof srv !== 'object') continue;
    const rawUrl = safeHttpUrl(srv.url || srv.streamUrl || srv.embedUrl);
    if (!rawUrl) continue;

    const playbackKind = String(srv.playbackType || '').toLowerCase();
    const isDirectHls = playbackKind === 'hls' || /\.m3u8(?:$|\?)/i.test(rawUrl);
    const srvLabel = String(srv.name || `Server ${srv.server || i + 1}`).trim();

    if (isDirectHls) {
      const declaredTracks: Array<{ code: string; label: string }> = [];
      if (Array.isArray(srv.audioTracks) && srv.audioTracks.length > 0) {
        for (const tr of srv.audioTracks) {
          const code = String(tr?.language || tr?.lang || '').trim();
          const label = String(tr?.name || tr?.label || '').trim();
          if (code || label) declaredTracks.push({ code, label });
        }
      } else if (Array.isArray(srv.audioLanguages) && srv.audioLanguages.length > 0) {
        for (const code of srv.audioLanguages) {
          const c = String(code || '').trim();
          if (c) declaredTracks.push({ code: c, label: '' });
        }
      }

      const normList: Array<ReturnType<typeof normalizeRenimeLanguage>> = [];
      const seenNormLangs = new Set<string>();

      for (const dt of declaredTracks) {
        const n = normalizeRenimeLanguage({
          audioLanguage: dt.code,
          audioLabel: dt.label,
          name: srvLabel,
          language: dt.code,
        });
        if (!seenNormLangs.has(n.lang)) {
          seenNormLangs.add(n.lang);
          normList.push(n);
        }
      }

      if (normList.length === 0) {
        normList.push(
          normalizeRenimeLanguage({
            audioLanguage: srv.audioLanguage,
            audioLabel: srv.audioLabel,
            name: srvLabel,
            language: srv.language,
            audioLanguages: srv.audioLanguages,
            multilingual: srv.multilingual,
          })
        );
      }

      const cleanBaseName = srvLabel.replace(/\s*\([^)]*\)\s*$/, '').trim() || provDisplay;
      const arr = hlsByUrl.get(rawUrl) || [];

      for (const norm of normList) {
        if (!arr.some((x) => x.norm.lang === norm.lang)) {
          arr.push({ raw: srv, norm });
        }
        const itemTitle = `${cleanBaseName} (${norm.shortLabel})`;
        const proxied = buildRenimeHlsProxyUrl(rawUrl, norm.lang);

        items.push({
          id: `renime-${provider}-hls-${norm.lang}-${i}`,
          name: itemTitle,
          category: norm.category,
          provider: `renime:${provider}:hls:${norm.lang}`,
          railwaySource: 'renime',
          railwayServerName: itemTitle,
          type: norm.type,
          lang: norm.lang,
          playbackType: 'hls',
          isAv: true,
          status: 'ready',
          tag: `HLS • ${provDisplay}`,
          embedUrl: null,
          streamUrl: proxied,
          rawHlsUrl: rawUrl,
          audioLanguages: Array.isArray(srv.audioLanguages) ? srv.audioLanguages : undefined,
          audioTrack: typeof srv.audioTrack === 'number' ? srv.audioTrack : null,
        });
      }

      hlsByUrl.set(rawUrl, arr);
      continue;
    }

    // Handle AnimeSalt player.php?data=<base64 JSON> multi-language bundles
    if (rawUrl.includes('player.php') && rawUrl.includes('data=')) {
      const subLinks = decodeAnimesaltPlayerData(rawUrl);
      if (subLinks.length > 0) {
        if (subLinks.length > 1) {
          hasMultiAudio = true;
          const langTags = subLinks
            .map((s) => normalizeRenimeLanguage({ language: s.language, name: s.language }).shortLabel)
            .filter(Boolean);
          items.push({
            id: `renime-${provider}-multi-embed-${i}`,
            name: `${provDisplay} Player (Multi-Audio)`,
            category: 'multiAudio',
            provider: `renime:${provider}:embed:multi`,
            railwaySource: 'renime',
            railwayServerName: `${provDisplay} Multi-Audio`,
            type: 'dub',
            lang: 'multi',
            playbackType: 'iframe',
            isAv: false,
            status: 'ready',
            tag: `MULTI-AUDIO • ${provDisplay}`,
            embedUrl: rawUrl,
            streamUrl: rawUrl,
            audioLanguages: langTags,
          });
        }
        subLinks.forEach((subEntry, subIdx) => {
          const norm = normalizeRenimeLanguage({
            language: subEntry.language,
            name: subEntry.language,
          });
          items.push({
            id: `renime-${provider}-embed-${norm.lang}-${i}-${subIdx}`,
            name: `${provDisplay} ${norm.shortLabel}`,
            category: norm.category,
            provider: `renime:${provider}:embed:${norm.lang}`,
            railwaySource: 'renime',
            railwayServerName: `${provDisplay} ${norm.shortLabel}`,
            type: norm.type,
            lang: norm.lang,
            playbackType: 'iframe',
            isAv: false,
            status: 'ready',
            tag: `Embed • ${provDisplay}`,
            embedUrl: subEntry.link,
            streamUrl: subEntry.link,
          });
        });
        continue;
      }
    }

    // Standard embed server (e.g. Abyss Hindi, Abyss Tamil, HD - Mega, Server 1, Ruby)
    const explicitLangMatch = /\b(hindi|hin|tamil|tam|telugu|tel|malayalam|bengali|bangla|marathi|kannada|punjabi|gujarati|english|eng|japanese|jpn|korean|kor|spanish|french|german|italian|russian|arabic|chinese|indonesian|thai|vietnamese|turkish|polish|multi[-\s]?audio)\b/i.test(
      `${srvLabel} ${srv.audioLanguage || ''} ${srv.audioLabel || ''}`
    );

    if (explicitLangMatch) {
      const norm = normalizeRenimeLanguage({
        audioLanguage: srv.audioLanguage,
        audioLabel: srv.audioLabel,
        name: srvLabel,
        language: srv.language,
        audioLanguages: srv.audioLanguages,
        multilingual: srv.multilingual,
      });
      items.push({
        id: `renime-${provider}-embed-${norm.lang}-${i}`,
        name: `${srvLabel} (${provDisplay})`,
        category: norm.category,
        provider: `renime:${provider}:embed:${norm.lang}`,
        railwaySource: 'renime',
        railwayServerName: srvLabel,
        type: norm.type,
        lang: norm.lang,
        playbackType: 'iframe',
        isAv: false,
        status: 'ready',
        tag: `Embed • ${provDisplay}`,
        embedUrl: rawUrl,
        streamUrl: rawUrl,
      });
    } else {
      // Unspecified language embed -> register under 'embed' category
      items.push({
        id: `renime-${provider}-embed-gen-${i}`,
        name: `${srvLabel} (${provDisplay})`,
        category: 'embed',
        provider: `renime:${provider}:embed:generic`,
        railwaySource: 'renime',
        railwayServerName: srvLabel,
        type: 'dub',
        lang: 'english',
        playbackType: 'iframe',
        isAv: false,
        status: 'ready',
        tag: `Embed • ${provDisplay}`,
        embedUrl: rawUrl,
        streamUrl: rawUrl,
      });
    }
  }

  // Register a Multi-Audio HLS server whenever a master.m3u8 carries 2+ distinct language tracks
  let multiIdx = 0;
  for (const [m3u8Url, trackEntries] of hlsByUrl.entries()) {
    const distinctLangs = Array.from(new Set(trackEntries.map((t) => t.norm.lang)));
    if (distinctLangs.length > 1) {
      hasMultiAudio = true;
      const baseTitle =
        String(trackEntries[0]?.raw?.name || 'HD - Mega').replace(/\s*\([^)]*\)\s*$/, '').trim() || 'HD - Mega';
      const multiLangsLabel = trackEntries.map((t) => t.norm.shortLabel).join('/');
      const defaultPrefer = distinctLangs.includes('hindi')
        ? 'hindi'
        : distinctLangs.includes('english')
        ? 'english'
        : distinctLangs[0];
      items.push({
        id: `renime-${provider}-multiaudio-${multiIdx++}`,
        name: `${baseTitle} Multi-Audio (${distinctLangs.length} Tracks)`,
        category: 'multiAudio',
        provider: `renime:${provider}:hls:multi`,
        railwaySource: 'renime',
        railwayServerName: `${baseTitle} Multi-Audio`,
        type: 'dub',
        lang: 'multi',
        playbackType: 'hls',
        isAv: true,
        status: 'ready',
        tag: `HLS Multi (${multiLangsLabel})`,
        embedUrl: null,
        streamUrl: buildRenimeHlsProxyUrl(m3u8Url, defaultPrefer),
        rawHlsUrl: m3u8Url,
        audioLanguages: distinctLangs,
      });
    }
  }

  return { items, hasMultiAudio };
}

export async function getRenimeEpisodeSources(params: {
  anilistId?: number | null;
  malId?: number | null;
  title?: string;
  titles?: string[];
  ep: number;
  season?: number;
  isMovie?: boolean;
}): Promise<{
  connected: boolean;
  items: RenimeCategorizedServer[];
  hasMultiAudio: boolean;
}> {
  const ep = Math.max(1, Number(params.ep) || 1);
  const season = Math.max(1, Number(params.season) || 1);
  const titleList = Array.from(
    new Set(
      [params.title, ...(Array.isArray(params.titles) ? params.titles : [])]
        .map((t) => String(t || '').trim())
        .filter((t) => t && !isPlaceholderTitle(t))
    )
  );

  if (titleList.length === 0) {
    return { connected: false, items: [], hasMultiAudio: false };
  }

  const cacheKey = `renime_ep_src_v1:${params.anilistId || ''}:${params.malId || ''}:${titleList[0].toLowerCase()}:s${season}:e${ep}`;
  const cached = getCached<{ connected: boolean; items: RenimeCategorizedServer[]; hasMultiAudio: boolean }>(cacheKey);
  if (cached) return cached;

  const healthCheck = await renimeHealth().catch(() => ({ ok: false }));
  if (!healthCheck.ok) {
    return { connected: false, items: [], hasMultiAudio: false };
  }

  const providerResults = await Promise.all(
    RENIME_PROVIDERS.map((provider) =>
      Promise.race([
        resolveProviderEpisodeSources({
          provider,
          titles: titleList,
          ep,
          season,
          isMovie: Boolean(params.isMovie),
        }).catch(() => ({ items: [] as RenimeCategorizedServer[], hasMultiAudio: false })),
        new Promise<{ items: RenimeCategorizedServer[]; hasMultiAudio: boolean }>((resolve) =>
          setTimeout(() => resolve({ items: [], hasMultiAudio: false }), 6500)
        ),
      ])
    )
  );

  const allItems: RenimeCategorizedServer[] = [];
  let hasMultiAudio = false;
  for (const res of providerResults) {
    if (res.hasMultiAudio) hasMultiAudio = true;
    allItems.push(...res.items);
  }

  const payload = {
    connected: true,
    items: allItems,
    hasMultiAudio,
  };
  setCached(cacheKey, payload, allItems.length > 0 ? 180 : 60);
  return payload;
}
