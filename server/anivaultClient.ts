import {
  getWatchAnimeWorldEpisodeSources,
  buildLocalHlsProxyUrl,
} from './watchAnimeWorldService.ts';
import {
  discoverExternalApiServers,
  resolveExternalApiServer,
  type ServerDownloadLink,
} from './providers/providerRegistry.ts';
import {
  findDesidubSlug,
  getDesidubEpisodes,
  getDesidubServers,
  getDesidubStream,
  isDesidubInCooldown,
} from './anivault/scrapers/desidub.ts';
import {
  findAnikotoSlug,
  getAnikotoEpisodes,
  getAnikotoServers,
  getAnikotoEmbedUrl,
  type AnikotoServer,
} from './anivault/scrapers/anikoto.ts';
import {
  checkMegaPlayAvailability,
  getMegaPlayStream,
} from './anivault/scrapers/megaplay.ts';
import {
  getZokoAnimeStream,
} from './anivault/providers/zokoanime.ts';
import {
  discoverAnivexaServers,
  resolveAnivexaServer,
  resolveAnivexaFallbackStream,
  sanitizeAnivexaServerLabel,
  isPlaceholderAnivexaName,
  getAnivexaBaseUrl,
} from './anivault/providers/anivexa.ts';
import {
  emnexGetServers,
  emnexResolveStream,
} from './emnexAnimeService.ts';
import {
  detectLanguageFromSignals,
  getSpecForLangOrCategory,
  getSpecForToken,
  buildDubGroupsFromCategories,
  getDubCategoryLabel,
  type DubGroupSummary,
} from './anivault/languageUtils.ts';
import {
  titlesMatchStrictly,
  titlesMatchAny,
  scoreStrictTitleMatch,
  isPlaceholderTitle,
} from './anivault/titleMatch.ts';
import {
  getRenimeEpisodeSources,
  buildRenimeHlsProxyUrl,
  renimeGetHome,
} from './renimeClient.ts';

// ==========================================
// ANIVAULT SELF-HOSTED BACKEND CLIENT + ANILIST GRAPHQL FALLBACK
// Configured via ANIVAULT_API_URL, ANIVAULT_BACKUP_URL, ANIVEXA_API_URL & RENIME_API_URL
// ==========================================

const DEFAULT_ANIVAULT_BASE_URL = 'https://api.anova.cc.cd';

function isValidNonLegacyBaseUrl(raw: string): boolean {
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

export function getAniVaultBaseUrl(): string {
  const envUrl = (process.env.ANIVAULT_API_URL || '').trim();
  const base = isValidNonLegacyBaseUrl(envUrl) ? envUrl : DEFAULT_ANIVAULT_BASE_URL;
  return base.replace(/\/+$/, '');
}

export function getAniVaultBackupUrl(): string {
  const envUrl = (process.env.ANIVAULT_BACKUP_URL || '').trim();
  const base = isValidNonLegacyBaseUrl(envUrl) ? envUrl : '';
  return base.replace(/\/+$/, '');
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry<any>>();

function getCache<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.data as T;
}

function setCache<T>(key: string, data: T, ttlSec: number): void {
  if (cache.size > 2000) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  cache.set(key, { data, expiresAt: Date.now() + ttlSec * 1000 });
}

const railwayInFlight = new Map<string, Promise<{ ok: boolean; status: number; data: any | null; error?: string }>>();

async function railwayFetchJson<T = any>(
  pathWithQuery: string,
  opts: { timeoutMs?: number; ttlSec?: number; cache404TtlSec?: number; cacheKey?: string } = {}
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const ttlSec = opts.ttlSec ?? 0;
  const cache404TtlSec = opts.cache404TtlSec ?? 0;
  const cacheKey = opts.cacheKey || pathWithQuery;
  if (ttlSec > 0 || cache404TtlSec > 0) {
    const cached = getCache<any>(cacheKey);
    if (cached !== null) {
      if (cached && typeof cached === 'object' && cached.__cached404) {
        return { ok: false, status: cached.status || 404, data: cached.data ?? null, error: cached.error };
      }
      return { ok: true, status: 200, data: cached as T };
    }
  }

  const inFlightKey = pathWithQuery;
  const existing = railwayInFlight.get(inFlightKey);
  if (existing) {
    return existing as Promise<{ ok: boolean; status: number; data: T | null; error?: string }>;
  }

  const fetchFromHost = async (baseUrl: string, timeoutMs: number): Promise<{ ok: boolean; status: number; data: any | null; error?: string }> => {
    const cleanPath = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
    const url = `${baseUrl}${cleanPath}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'AnOvA-Web/2.0',
        },
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const text = await res.text();
      let parsed: any = null;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          data: parsed,
          error: parsed?.error || parsed?.message || `HTTP ${res.status}`,
        };
      }
      return { ok: true, status: res.status, data: parsed };
    } catch (err: any) {
      clearTimeout(timeout);
      return {
        ok: false,
        status: 0,
        data: null,
        error: err?.name === 'AbortError' ? 'Request timed out' : (err?.message || 'Network error'),
      };
    }
  };

  const run = (async () => {
    const primaryBase = getAniVaultBaseUrl();
    const backupBase = getAniVaultBackupUrl();
    const primaryRes = await fetchFromHost(primaryBase, opts.timeoutMs ?? 12000);

    if (primaryRes.ok && primaryRes.data !== null) {
      if (ttlSec > 0) setCache(cacheKey, primaryRes.data, ttlSec);
      return primaryRes as { ok: boolean; status: number; data: T | null; error?: string };
    }

    // Automatic failover to secondary Vercel AniVault mirror when primary fails/times out/errors
    if (backupBase && backupBase !== primaryBase) {
      const backupTimeout = Math.min(opts.timeoutMs ?? 10000, 6500);
      const backupRes = await fetchFromHost(backupBase, backupTimeout);
      if (backupRes.ok && backupRes.data !== null) {
        if (ttlSec > 0) setCache(cacheKey, backupRes.data, ttlSec);
        return backupRes as { ok: boolean; status: number; data: T | null; error?: string };
      }
    }

    if (cache404TtlSec > 0 && primaryRes.status === 404) {
      setCache(cacheKey, { __cached404: true, status: primaryRes.status, data: primaryRes.data, error: primaryRes.error }, cache404TtlSec);
    }
    return primaryRes as { ok: boolean; status: number; data: T | null; error?: string };
  })().finally(() => {
    railwayInFlight.delete(inFlightKey);
  });

  railwayInFlight.set(inFlightKey, run);
  return run;
}

async function backupAniVaultFetchJson<T = any>(
  pathWithQuery: string,
  opts: { timeoutMs?: number; ttlSec?: number } = {}
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> {
  const primaryBase = getAniVaultBaseUrl();
  const backupBase = getAniVaultBackupUrl();
  if (!backupBase || backupBase === primaryBase) {
    return { ok: false, status: 0, data: null };
  }
  const cleanPath = pathWithQuery.startsWith('/') ? pathWithQuery : `/${pathWithQuery}`;
  const cacheKey = `av_bkp:${cleanPath}`;
  const ttlSec = opts.ttlSec ?? 0;
  if (ttlSec > 0) {
    const cached = getCache<T>(cacheKey);
    if (cached !== null) return { ok: true, status: 200, data: cached };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 4500);
  try {
    const res = await fetch(`${backupBase}${cleanPath}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'AnOvA-Web/2.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const data: any = await res.json().catch(() => null);
    if (!data || typeof data !== 'object') return { ok: false, status: res.status, data: null };
    if (ttlSec > 0) setCache(cacheKey, data, ttlSec);
    return { ok: true, status: res.status, data: data as T };
  } catch {
    clearTimeout(timer);
    return { ok: false, status: 0, data: null };
  }
}

async function aniListGraphQL<T = any>(
  query: string,
  variables: Record<string, any>,
  opts: { ttlSec?: number; timeoutMs?: number; cacheKey?: string } = {}
): Promise<T | null> {
  const ttlSec = opts.ttlSec ?? 600;
  const cacheKey = opts.cacheKey || `al_gql:${JSON.stringify(variables)}:${query.slice(0, 48)}`;
  if (ttlSec > 0) {
    const cached = getCache<T>(cacheKey);
    if (cached !== null) return cached;
  }

  try {
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'AnOvA-Web/2.0',
      },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10000),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    if (!json?.data) return null;
    if (ttlSec > 0) setCache(cacheKey, json.data, ttlSec);
    return json.data as T;
  } catch {
    return null;
  }
}

// Known slug / legacy Kryzox ID -> AniList & MAL pairs
const KNOWN_ID_MAP: Record<string, { anilistId: number; malId: number; title?: string }> = {
  // Legacy Kryzox numeric IDs (only verified non-colliding IDs)
  '1': { anilistId: 21, malId: 21, title: 'One Piece' },
  '6436': { anilistId: 16498, malId: 16498, title: 'Attack on Titan' },
  '15334': { anilistId: 101922, malId: 38000, title: 'Demon Slayer: Kimetsu no Yaiba' },
  '11777': { anilistId: 113415, malId: 40748, title: 'JUJUTSU KAISEN' },
  '16262': { anilistId: 151807, malId: 52299, title: 'Solo Leveling' },
  '13508': { anilistId: 127720, malId: 44511, title: 'Chainsaw Man' },
  '16467': { anilistId: 154587, malId: 52991, title: "Frieren: Beyond Journey's End" },
  '238': { anilistId: 269, malId: 269, title: 'Bleach' },
  '8568': { anilistId: 97940, malId: 34572, title: 'Black Clover' },
  '8127': { anilistId: 21519, malId: 32281, title: 'Your Name.' },
  '15358': { anilistId: 140501, malId: 50594, title: 'Suzume' },
  '7678': { anilistId: 20954, malId: 28851, title: 'A Silent Voice' },
  '10832': { anilistId: 106286, malId: 38826, title: 'Weathering With You' },
  '19706': { anilistId: 97940, malId: 34572, title: 'Black Clover' },

  // Curated catalog string slugs
  'your-name': { anilistId: 21519, malId: 32281, title: 'Your Name.' },
  'suzume': { anilistId: 140501, malId: 50594, title: 'Suzume' },
  'weathering-with-you': { anilistId: 106286, malId: 38826, title: 'Weathering With You' },
  'a-silent-voice': { anilistId: 20954, malId: 28851, title: 'A Silent Voice' },
  'jujutsu-kaisen-0': { anilistId: 131573, malId: 48561, title: 'JUJUTSU KAISEN 0' },
  'mugen-train': { anilistId: 112151, malId: 40456, title: 'Demon Slayer -Kimetsu no Yaiba- The Movie: Mugen Train' },
  'one-piece-film-red': { anilistId: 141902, malId: 50410, title: 'One Piece Film Red' },
  'dragon-ball-super-broly': { anilistId: 101302, malId: 36946, title: 'Dragon Ball Super: Broly' },
  'spirited-away': { anilistId: 199, malId: 199, title: 'Spirited Away' },
  'howls-moving-castle': { anilistId: 431, malId: 431, title: "Howl's Moving Castle" },
  'princess-mononoke': { anilistId: 164, malId: 164, title: 'Princess Mononoke' },
  'the-boy-and-the-heron': { anilistId: 153518, malId: 52211, title: 'The Boy and the Heron' },
  'i-want-to-eat-your-pancreas': { anilistId: 99750, malId: 36098, title: 'I Want to Eat Your Pancreas' },
  '5-centimeters-per-second': { anilistId: 1689, malId: 1689, title: '5 Centimeters per Second' },
  'the-garden-of-words': { anilistId: 16782, malId: 16782, title: 'The Garden of Words' },
  'one-piece': { anilistId: 21, malId: 21, title: 'One Piece' },
  'naruto': { anilistId: 20, malId: 20, title: 'Naruto' },
  'naruto-shippuden': { anilistId: 1735, malId: 1735, title: 'Naruto: Shippuden' },
  'attack-on-titan': { anilistId: 16498, malId: 16498, title: 'Attack on Titan' },
  'demon-slayer': { anilistId: 101922, malId: 38000, title: 'Demon Slayer: Kimetsu no Yaiba' },
  'demon-slayer-kimetsu-no-yaiba': { anilistId: 101922, malId: 38000, title: 'Demon Slayer: Kimetsu no Yaiba' },
  'kimetsu-no-yaiba': { anilistId: 101922, malId: 38000, title: 'Demon Slayer: Kimetsu no Yaiba' },
  'jujutsu-kaisen': { anilistId: 113415, malId: 40748, title: 'JUJUTSU KAISEN' },
  'solo-leveling': { anilistId: 151807, malId: 52299, title: 'Solo Leveling' },
  'chainsaw-man': { anilistId: 127720, malId: 44511, title: 'Chainsaw Man' },
  'chainsaw-man-reze-arc': { anilistId: 172156, malId: 57555, title: 'Chainsaw Man: Reze Arc' },
  'frieren': { anilistId: 154587, malId: 52991, title: "Frieren: Beyond Journey's End" },
  'bleach': { anilistId: 269, malId: 269, title: 'Bleach' },
  'bleach-tybw': { anilistId: 116674, malId: 41467, title: 'Bleach: Thousand-Year Blood War' },
  'black-clover': { anilistId: 97940, malId: 34572, title: 'Black Clover' },
  'death-note': { anilistId: 1535, malId: 1535, title: 'Death Note' },
  'spy-x-family': { anilistId: 140960, malId: 50265, title: 'SPY x FAMILY' },
  'kaiju-no-8': { anilistId: 153288, malId: 52588, title: 'Kaiju No. 8' },
  'dandadan': { anilistId: 171018, malId: 57334, title: 'DAN DA DAN' },
  'blue-lock': { anilistId: 137822, malId: 49596, title: 'BLUELOCK' },
  'fullmetal-alchemist-brotherhood': { anilistId: 5114, malId: 5114, title: 'Fullmetal Alchemist: Brotherhood' },
  'hunter-x-hunter': { anilistId: 11061, malId: 11061, title: 'Hunter x Hunter (2011)' },
  'vinland-saga': { anilistId: 101348, malId: 37521, title: 'Vinland Saga' },
  'code-geass': { anilistId: 1575, malId: 1575, title: 'Code Geass: Lelouch of the Rebellion' },
  'tokyo-ghoul': { anilistId: 20605, malId: 22319, title: 'Tokyo Ghoul' },
  'cowboy-bebop': { anilistId: 1, malId: 1, title: 'Cowboy Bebop' },
  'steins-gate': { anilistId: 9253, malId: 9253, title: 'Steins;Gate' },
  'wind-breaker': { anilistId: 163270, malId: 54900, title: 'Wind Breaker' },
  'oshi-no-ko': { anilistId: 150672, malId: 52034, title: 'Oshi no Ko' },
  'kaguya-sama': { anilistId: 101921, malId: 37999, title: 'Kaguya-sama: Love Is War' },
  'konosuba': { anilistId: 21202, malId: 30831, title: "KonoSuba: God's Blessing on This Wonderful World!" },
  'horimiya': { anilistId: 124080, malId: 42897, title: 'Horimiya' },
  'bocchi-the-rock': { anilistId: 130003, malId: 47917, title: 'Bocchi the Rock!' },
  'another': { anilistId: 11111, malId: 11111, title: 'Another' },
  'parasyte': { anilistId: 20623, malId: 22535, title: 'Parasyte -the maxim-' },
  'monster': { anilistId: 19, malId: 19, title: 'Monster' },
  'cyberpunk-edgerunners': { anilistId: 120377, malId: 42310, title: 'Cyberpunk: Edgerunners' },
  'neon-genesis-evangelion': { anilistId: 30, malId: 30, title: 'Neon Genesis Evangelion' },
  're-zero': { anilistId: 21355, malId: 31240, title: 'Re:ZERO -Starting Life in Another World-' },
  'one-punch-man-season-3': { anilistId: 154388, malId: 52807, title: 'One Punch Man Season 3' },
  'my-hero-academia-final-season': { anilistId: 174070, malId: 59597, title: 'My Hero Academia: Final Season' },
  'jujutsu-kaisen-season-3': { anilistId: 172463, malId: 57658, title: 'Jujutsu Kaisen: Culling Game' },
  'my-hero-academia': { anilistId: 21459, malId: 31964, title: 'My Hero Academia' },
  'one-punch-man': { anilistId: 21087, malId: 30276, title: 'One-Punch Man' },
  'dragon-ball-z': { anilistId: 813, malId: 813, title: 'Dragon Ball Z' },
  'dragon-ball-super': { anilistId: 21175, malId: 30694, title: 'Dragon Ball Super' },
  'haikyu': { anilistId: 20464, malId: 20583, title: 'Haikyu!!' },
  'dr-stone': { anilistId: 105333, malId: 38691, title: 'Dr. STONE' },
  'overlord': { anilistId: 20832, malId: 29803, title: 'Overlord' },
  'that-time-i-got-reincarnated-as-a-slime': { anilistId: 101280, malId: 37430, title: 'That Time I Got Reincarnated as a Slime' },
  'mob-psycho-100': { anilistId: 21507, malId: 32182, title: 'Mob Psycho 100' },
  'sword-art-online': { anilistId: 11757, malId: 11757, title: 'Sword Art Online' },
  'fairy-tail': { anilistId: 6702, malId: 6702, title: 'Fairy Tail' },
};

const MATCH_STOPWORDS = new Set([
  'the', 'of', 'and', 'to', 'in', 'a', 'an', 'no', 'wa', 'ni', 'ga', 'de', 'wo',
  'tv', 'ova', 'ona', 'special', 'movie', 'film', 'part', 'season',
]);

function extractMatchSeasonNumber(s?: string | null): number | null {
  if (!s) return null;
  const m =
    s.match(/\bseason\s*(\d+)\b/i) ||
    s.match(/\b(\d+)(?:st|nd|rd|th)\s+season\b/i) ||
    s.match(/\bs(\d+)\b/i);
  if (m && m[1]) {
    const n = parseInt(m[1], 10);
    return Number.isFinite(n) && n >= 1 && n <= 30 ? n : null;
  }
  return null;
}

function normalizeTitleTokens(s?: string | null): string[] {
  if (!s) return [];
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !MATCH_STOPWORDS.has(w));
}

function isPlaceholderTitleHint(s?: string | null): boolean {
  if (typeof s !== 'string') return true;
  if (isPlaceholderTitle(s)) return true;
  const trimmed = s.trim();
  return /^(?:unknown(?:\s+title)?|loading(?:\s+anime)?\.{0,3}|anime\s+stream|untitled(?:\s+anime)?|anime\s*#?\s*\d+|title\s*#?\s*\d+|null|undefined|n\/a)$/i.test(
    trimmed
  );
}

function titlesRoughlyMatch(
  a?: string | null,
  b?: string | null,
  opts?: { formatA?: string | null; formatB?: string | null }
): boolean {
  if (!a || !b) return true;
  if (isPlaceholderTitleHint(a) || isPlaceholderTitleHint(b)) return false;
  return titlesMatchStrictly(a, b, opts);
}

function verifyUpstreamPayload(
  payload: any,
  expected: { alId?: number | null; malId?: number | null; ep: number; titles?: string[]; format?: string | null }
): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const pEp = payload.episode ?? payload.ep;
  if (pEp !== undefined && pEp !== null && pEp !== '') {
    const numEp = Number(pEp);
    if (Number.isFinite(numEp) && numEp > 0 && numEp !== expected.ep) {
      return false;
    }
  }
  const pAl = payload.anilistId !== undefined && payload.anilistId !== null ? Number(payload.anilistId) : null;
  if (expected.alId && pAl && Number.isFinite(pAl) && pAl !== expected.alId) {
    return false;
  }
  const pMal = payload.malId !== undefined && payload.malId !== null ? Number(payload.malId) : null;
  if (expected.malId && pMal && Number.isFinite(pMal) && pMal !== expected.malId) {
    return false;
  }
  const pTitle = payload.animeTitle || payload.title || payload.anime;
  if (
    expected.titles &&
    expected.titles.length > 0 &&
    typeof pTitle === 'string' &&
    !isPlaceholderTitleHint(pTitle)
  ) {
    const validTitles = expected.titles.filter((t) => t && !isPlaceholderTitleHint(t));
    if (
      validTitles.length > 0 &&
      !titlesMatchAny(pTitle, validTitles, {
        formatA: payload.format || payload.type,
        formatB: expected.format,
      })
    ) {
      return false;
    }
  }
  return true;
}

function isValidInfoPayload(d: any): boolean {
  if (!d) return false;
  const t = String(d.title || '').trim();
  if (!t || /^unknown$/i.test(t)) {
    return Boolean(d.malId && Object.keys(d.siteIds || {}).length > 0);
  }
  return true;
}

export interface ResolvedAnimeIds {
  anilistId: number | null;
  malId: number | null;
  title: string | null;
  romajiTitle?: string | null;
  format?: string | null;
  episodeCount: number | null;
  siteIds: Record<string, string>;
}

const AL_MEDIA_FIELDS = `
  id
  idMal
  title {
    english
    romaji
    native
  }
  description(asHtml: false)
  coverImage {
    extraLarge
    large
  }
  bannerImage
  episodes
  duration
  status
  format
  season
  seasonYear
  startDate {
    year
  }
  averageScore
  genres
  studios(isMain: true) {
    nodes {
      name
    }
  }
`;

function mapAniListMediaToCard(m: any) {
  if (!m || !m.id) return null;
  const alId = Number(m.id);
  const malId = m.idMal ? Number(m.idMal) : undefined;
  const poster = m.coverImage?.extraLarge || m.coverImage?.large || '';
  const banner = m.bannerImage || poster;
  const title = m.title?.english || m.title?.romaji || m.title?.native || `Anime #${alId}`;
  const desc = typeof m.description === 'string'
    ? m.description.replace(/<[^>]+>/g, '').trim()
    : '';
  const yearVal = m.seasonYear || m.startDate?.year || undefined;
  const releasedStr = yearVal ? String(yearVal) : '';
  return {
    id: String(alId),
    al_id: alId,
    anilistId: alId,
    mal_id: malId,
    malId,
    title,
    romajiTitle: m.title?.romaji || undefined,
    japaneseTitle: m.title?.native || undefined,
    description: desc,
    poster,
    banner,
    episodes: m.episodes || undefined,
    rating: m.averageScore ? (Number(m.averageScore) / 10).toFixed(1) : undefined,
    format: m.format || 'TV',
    type: m.format === 'MOVIE' ? 'Movie' : (m.format || 'TV'),
    status: m.status || undefined,
    season: m.season && yearVal ? `${m.season} ${yearVal}` : undefined,
    year: yearVal,
    season_year: yearVal,
    released: releasedStr,
    duration: m.duration ? `${m.duration}m` : undefined,
    genres: Array.isArray(m.genres) ? m.genres : [],
    studio: m.studios?.nodes?.[0]?.name || undefined,
    subAvailable: true,
    dubAvailable: undefined as boolean | undefined,
    source: 'anivault',
  };
}

export async function resolveAnimeIdentifiers(params: {
  id?: string | number | null;
  title?: string | null;
  malId?: number | null;
  anilistId?: number | null;
  format?: string | null;
}): Promise<ResolvedAnimeIds | null> {
  const rawId = params.id !== undefined && params.id !== null ? String(params.id).trim() : '';
  const rawTitle = (params.title || '').trim();
  const titleHint = isPlaceholderTitleHint(rawTitle) ? '' : rawTitle;
  const explicitAl = params.anilistId && Number.isFinite(params.anilistId) && params.anilistId > 0 ? Number(params.anilistId) : null;
  const explicitMal = params.malId && Number.isFinite(params.malId) && params.malId > 0 ? Number(params.malId) : null;
  const formatHint = params.format ? String(params.format).trim() : '';

  const cacheKey = `resolve_ids_v3:${rawId}:${explicitAl || ''}:${explicitMal || ''}:${formatHint.toLowerCase()}:${titleHint.toLowerCase()}`;
  const cached = getCache<ResolvedAnimeIds>(cacheKey);
  if (cached) return cached;

  // 1. Check explicit known slug/legacy map first
  const slugKey = rawId.toLowerCase();
  if (rawId && KNOWN_ID_MAP[slugKey]) {
    const known = KNOWN_ID_MAP[slugKey];
    const infoRes = await railwayFetchJson<any>(`/api/info?anilistId=${known.anilistId}`, { ttlSec: 1800 });
    if (infoRes.ok && isValidInfoPayload(infoRes.data)) {
      const resolved: ResolvedAnimeIds = {
        anilistId: infoRes.data.anilistId ?? known.anilistId,
        malId: infoRes.data.malId ?? known.malId,
        title: (!isPlaceholderTitleHint(infoRes.data.title) ? infoRes.data.title : null) || known.title || titleHint || null,
        romajiTitle: infoRes.data.romajiTitle || null,
        episodeCount: infoRes.data.episodeCount ?? null,
        siteIds: infoRes.data.siteIds || {},
      };
      setCache(cacheKey, resolved, 1800);
      return resolved;
    }
    const fallbackKnown: ResolvedAnimeIds = {
      anilistId: known.anilistId,
      malId: known.malId,
      title: known.title || titleHint || null,
      episodeCount: null,
      siteIds: {},
    };
    setCache(cacheKey, fallbackKnown, 600);
    return fallbackKnown;
  }

  // 2. If explicit anilistId or malId provided (validate against titleHint if available so stale Railway rows never hijack)
  if (explicitAl || explicitMal) {
    const qs = explicitAl ? `anilistId=${explicitAl}` : `malId=${explicitMal}`;
    const infoRes = await railwayFetchJson<any>(`/api/info?${qs}`, { ttlSec: 1800 });
    if (infoRes.ok && isValidInfoPayload(infoRes.data)) {
      const infoMatchesHint =
        !titleHint ||
        titlesRoughlyMatch(titleHint, infoRes.data.title, { formatA: formatHint, formatB: infoRes.data.format }) ||
        titlesRoughlyMatch(titleHint, infoRes.data.romajiTitle, { formatA: formatHint, formatB: infoRes.data.format });
      if (infoMatchesHint) {
        const resolved: ResolvedAnimeIds = {
          anilistId: infoRes.data.anilistId ?? explicitAl,
          malId: infoRes.data.malId ?? explicitMal,
          title: (!isPlaceholderTitleHint(infoRes.data.title) ? infoRes.data.title : null) || titleHint || null,
          romajiTitle: infoRes.data.romajiTitle || null,
          format: infoRes.data.format || formatHint || null,
          episodeCount: infoRes.data.episodeCount ?? null,
          siteIds: infoRes.data.siteIds || {},
        };
        setCache(cacheKey, resolved, 1800);
        return resolved;
      }
    }

    const gqlExplicit = await aniListGraphQL<any>(
      explicitAl
        ? `query ($id: Int) { Media(id: $id, type: ANIME) { id idMal format title { english romaji } episodes } }`
        : `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { id idMal format title { english romaji } episodes } }`,
      explicitAl ? { id: explicitAl } : { idMal: explicitMal },
      { ttlSec: 1800 }
    );
    const gm = gqlExplicit?.Media;
    if (gm?.id) {
      const matchesHint =
        !titleHint ||
        titlesRoughlyMatch(titleHint, gm.title?.english, { formatA: formatHint, formatB: gm.format }) ||
        titlesRoughlyMatch(titleHint, gm.title?.romaji, { formatA: formatHint, formatB: gm.format });
      if (matchesHint) {
        const resolved: ResolvedAnimeIds = {
          anilistId: gm.id,
          malId: gm.idMal || explicitMal,
          title: gm.title?.english || gm.title?.romaji || titleHint || null,
          romajiTitle: gm.title?.romaji || null,
          format: gm.format || null,
          episodeCount: gm.episodes || null,
          siteIds: {},
        };
        setCache(cacheKey, resolved, 1800);
        return resolved;
      }
    }
  }

  // 3. If rawId is numeric, try Railway /api/info as AniList ID first (rejecting empty/Unknown payloads), then MAL ID, then AniList GraphQL
  if (rawId && /^\d+$/.test(rawId)) {
    const numId = Number(rawId);
    const alTry = await railwayFetchJson<any>(`/api/info?anilistId=${numId}`, { ttlSec: 1800 });
    if (alTry.ok && isValidInfoPayload(alTry.data)) {
      if (!titleHint || titlesRoughlyMatch(titleHint, alTry.data.title)) {
        const resolved: ResolvedAnimeIds = {
          anilistId: alTry.data.anilistId ?? numId,
          malId: alTry.data.malId ?? null,
          title: (!isPlaceholderTitleHint(alTry.data.title) ? alTry.data.title : null) || titleHint || null,
          romajiTitle: alTry.data.romajiTitle || null,
          episodeCount: alTry.data.episodeCount ?? null,
          siteIds: alTry.data.siteIds || {},
        };
        setCache(cacheKey, resolved, 1800);
        return resolved;
      }
    }

    // Try as MAL ID (e.g. Frieren MAL ID 52991 or recommendation links passing MAL IDs)
    const malTry = await railwayFetchJson<any>(`/api/info?malId=${numId}`, { ttlSec: 1800 });
    if (malTry.ok && isValidInfoPayload(malTry.data)) {
      if (!titleHint || titlesRoughlyMatch(titleHint, malTry.data.title)) {
        const resolved: ResolvedAnimeIds = {
          anilistId: malTry.data.anilistId ?? null,
          malId: malTry.data.malId ?? numId,
          title: (!isPlaceholderTitleHint(malTry.data.title) ? malTry.data.title : null) || titleHint || null,
          romajiTitle: malTry.data.romajiTitle || null,
          episodeCount: malTry.data.episodeCount ?? null,
          siteIds: malTry.data.siteIds || {},
        };
        setCache(cacheKey, resolved, 1800);
        return resolved;
      }
    }

    // Try Railway /api/anilist/id?malId=
    const alIdRes = await railwayFetchJson<any>(`/api/anilist/id?malId=${numId}`, { ttlSec: 1800 });
    if (alIdRes.ok && alIdRes.data?.anilistId) {
      const info2 = await railwayFetchJson<any>(`/api/info?anilistId=${alIdRes.data.anilistId}`, { ttlSec: 1800 });
      if (info2.ok && isValidInfoPayload(info2.data) && (!titleHint || titlesRoughlyMatch(titleHint, info2.data.title))) {
        const resolved: ResolvedAnimeIds = {
          anilistId: info2.data.anilistId ?? alIdRes.data.anilistId,
          malId: info2.data.malId ?? numId,
          title: (!isPlaceholderTitleHint(info2.data.title) ? info2.data.title : null) || titleHint || null,
          romajiTitle: info2.data.romajiTitle || null,
          episodeCount: info2.data.episodeCount ?? null,
          siteIds: info2.data.siteIds || {},
        };
        setCache(cacheKey, resolved, 1800);
        return resolved;
      }
    }

    // Direct AniList GraphQL lookup (tries id first, then idMal)
    const gqlRes = await aniListGraphQL<any>(
      `query ($id: Int) {
        byAl: Media(id: $id, type: ANIME) { id idMal format title { english romaji } episodes }
      }`,
      { id: numId },
      { ttlSec: 1800 }
    );
    if (gqlRes?.byAl?.id) {
      const m = gqlRes.byAl;
      const gTitle = m.title?.english || m.title?.romaji || titleHint || null;
      const matchesHint =
        !titleHint ||
        titlesRoughlyMatch(titleHint, m.title?.english) ||
        titlesRoughlyMatch(titleHint, m.title?.romaji);
      if (matchesHint) {
        const resolved: ResolvedAnimeIds = {
          anilistId: m.id,
          malId: m.idMal || null,
          title: gTitle,
          romajiTitle: m.title?.romaji || null,
          format: m.format || null,
          episodeCount: m.episodes || null,
          siteIds: {},
        };
        setCache(cacheKey, resolved, 1800);
        return resolved;
      }
    }

    const gqlMalRes = await aniListGraphQL<any>(
      `query ($idMal: Int) {
        byMal: Media(idMal: $idMal, type: ANIME) { id idMal format title { english romaji } episodes }
      }`,
      { idMal: numId },
      { ttlSec: 1800 }
    );
    if (gqlMalRes?.byMal?.id) {
      const m = gqlMalRes.byMal;
      const matchesHint =
        !titleHint ||
        titlesRoughlyMatch(titleHint, m.title?.english) ||
        titlesRoughlyMatch(titleHint, m.title?.romaji);
      if (matchesHint) {
        const resolved: ResolvedAnimeIds = {
          anilistId: m.id,
          malId: m.idMal || numId,
          title: m.title?.english || m.title?.romaji || titleHint || null,
          romajiTitle: m.title?.romaji || null,
          format: m.format || null,
          episodeCount: m.episodes || null,
          siteIds: {},
        };
        setCache(cacheKey, resolved, 1800);
        return resolved;
      }
    }
  }

  // 4. Fallback: search Railway + Vercel Backup + AniList GraphQL by titleHint or cleaned slug (require real title match!)
  const cleanedSlugQuery =
    rawId && !/^\d+$/.test(rawId)
      ? rawId
          .replace(/^(custom|yt-pl|single|movie-yt|toonstream|moviebox|anikoto)-/i, '')
          .replace(/[-_]+/g, ' ')
          .trim()
      : '';
  const searchQuery = titleHint || cleanedSlugQuery;

  if (searchQuery && searchQuery.length >= 2 && !/^\d+$/.test(searchQuery) && !isPlaceholderTitleHint(searchQuery)) {
    const [searchRes, backupSearchRes, gqlSearch] = await Promise.all([
      railwayFetchJson<any>(`/api/search?q=${encodeURIComponent(searchQuery)}&limit=8`, { ttlSec: 900, timeoutMs: 6500 }),
      backupAniVaultFetchJson<any>(`/api/search?q=${encodeURIComponent(searchQuery)}&limit=8`, { ttlSec: 900, timeoutMs: 4500 }),
      aniListGraphQL<any>(
        `query ($search: String) {
          Page(page: 1, perPage: 8) {
            media(search: $search, type: ANIME, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
              id idMal format title { english romaji } episodes
            }
          }
        }`,
        { search: searchQuery },
        { ttlSec: 900, timeoutMs: 6500 }
      ),
    ]);

    const combinedResults: any[] = [
      ...(searchRes.ok && Array.isArray(searchRes.data?.results) ? searchRes.data.results : []),
      ...(backupSearchRes.ok && Array.isArray(backupSearchRes.data?.results) ? backupSearchRes.data.results : []),
    ];

    const mediaList: any[] = gqlSearch?.Page?.media || [];

    const bestUp = combinedResults
      .map((r) => ({
        r,
        score: scoreStrictTitleMatch(r?.title, [searchQuery], {
          formatA: r?.format || r?.type,
          formatB: formatHint,
        }),
      }))
      .filter((x) => x.score >= 75)
      .sort((a, b) => b.score - a.score)[0]?.r;

    const matchedMedia = mediaList
      .map((m) => ({
        m,
        score: Math.max(
          scoreStrictTitleMatch(m?.title?.english, [searchQuery], { formatA: m?.format, formatB: formatHint }),
          scoreStrictTitleMatch(m?.title?.romaji, [searchQuery], { formatA: m?.format, formatB: formatHint })
        ),
      }))
      .filter((x) => x.score >= 75)
      .sort((a, b) => b.score - a.score)[0]?.m;

    if (matchedMedia && (!bestUp || Number(bestUp.id) === Number(matchedMedia.id))) {
      const resolved: ResolvedAnimeIds = {
        anilistId: matchedMedia.id,
        malId: matchedMedia.idMal || (bestUp?.malId ? Number(bestUp.malId) : null),
        title: matchedMedia.title?.english || matchedMedia.title?.romaji || bestUp?.title || searchQuery,
        romajiTitle: matchedMedia.title?.romaji || null,
        format: matchedMedia.format || null,
        episodeCount: matchedMedia.episodes || bestUp?.episodes || null,
        siteIds: {},
      };
      setCache(cacheKey, resolved, 1200);
      return resolved;
    }

    if (bestUp && (bestUp.id || bestUp.malId)) {
      const infoQs = bestUp.id ? `anilistId=${bestUp.id}` : `malId=${bestUp.malId}`;
      const infoRes = await railwayFetchJson<any>(`/api/info?${infoQs}`, { ttlSec: 1800, timeoutMs: 5000 });
      const resolved: ResolvedAnimeIds = {
        anilistId: infoRes.data?.anilistId ?? bestUp.id ?? null,
        malId: infoRes.data?.malId ?? bestUp.malId ?? null,
        title: (!isPlaceholderTitleHint(infoRes.data?.title) ? infoRes.data?.title : null) || bestUp.title || searchQuery,
        romajiTitle: infoRes.data?.romajiTitle || matchedMedia?.title?.romaji || null,
        format: bestUp.format || matchedMedia?.format || null,
        episodeCount: infoRes.data?.episodeCount ?? bestUp.episodes ?? null,
        siteIds: infoRes.data?.siteIds || {},
      };
      setCache(cacheKey, resolved, 1800);
      return resolved;
    }

    if (matchedMedia) {
      const resolved: ResolvedAnimeIds = {
        anilistId: matchedMedia.id,
        malId: matchedMedia.idMal || null,
        title: matchedMedia.title?.english || matchedMedia.title?.romaji || searchQuery,
        romajiTitle: matchedMedia.title?.romaji || null,
        format: matchedMedia.format || null,
        episodeCount: matchedMedia.episodes || null,
        siteIds: {},
      };
      setCache(cacheKey, resolved, 900);
      return resolved;
    }
  }

  return null;
}

export async function aniVaultGetHealth() {
  return railwayFetchJson<any>('/api/health', { timeoutMs: 6000, ttlSec: 30 });
}

async function fetchAnivexaSearchItems(q: string, timeoutMs: number = 3500): Promise<any[]> {
  const clean = (q || '').trim();
  if (!clean) return [];
  const cacheKey = `avx_search:${clean.toLowerCase()}`;
  const cached = getCache<any[]>(cacheKey);
  if (cached !== null) return cached;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${getAnivexaBaseUrl()}/search?q=${encodeURIComponent(clean)}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'AnOvA-Web/2.0' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return [];
    const json: any = await res.json().catch(() => null);
    const raw: any[] = Array.isArray(json?.results)
      ? json.results
      : Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json)
      ? json
      : [];
    const mapped = raw
      .map((r: any) => {
        const alId = r.anilistId || r.aniId || r.id;
        const malId = r.malId || r.mal_id;
        const numAl = alId && /^\d+$/.test(String(alId)) ? Number(alId) : undefined;
        const numMal = malId && /^\d+$/.test(String(malId)) ? Number(malId) : undefined;
        const title = String(r.title || r.name || r.english || r.romaji || '').trim();
        if (!title || isPlaceholderTitleHint(title)) return null;
        if (!numAl && !numMal && !r.id) return null;
        return {
          id: String(numAl || numMal || r.id),
          al_id: numAl,
          anilistId: numAl,
          mal_id: numMal,
          malId: numMal,
          title,
          romajiTitle: r.romaji || undefined,
          poster: r.coverImage || r.poster || r.image || '',
          banner: r.bannerImage || r.coverImage || r.poster || r.image || '',
          episodes: r.episodes || undefined,
          format: r.format || r.type || 'TV',
          type: String(r.format || r.type || '').toUpperCase() === 'MOVIE' ? 'Movie' : (r.format || r.type || 'TV'),
          subAvailable: true,
          dubAvailable: typeof r.hasDub === 'boolean' ? r.hasDub : undefined,
          source: 'anivexa',
        };
      })
      .filter(Boolean);
    setCache(cacheKey, mapped, 180);
    return mapped;
  } catch {
    clearTimeout(timer);
    return [];
  }
}

export async function aniVaultSearchPaged(
  q: string,
  limit: number = 25,
  page: number = 1
): Promise<{
  items: any[];
  pageInfo: { total: number; currentPage: number; lastPage: number; hasNextPage: boolean; perPage: number };
}> {
  const clean = (q || '').trim();
  const safeLimit = Math.min(50, Math.max(1, limit));
  const safePage = Math.max(1, page);
  if (!clean) {
    return {
      items: [],
      pageInfo: { total: 0, currentPage: safePage, lastPage: 1, hasNextPage: false, perPage: safeLimit },
    };
  }

  const cacheKey = `av_search_paged_v1:${clean.toLowerCase()}:${safeLimit}:${safePage}`;
  const cached = getCache<{
    items: any[];
    pageInfo: { total: number; currentPage: number; lastPage: number; hasNextPage: boolean; perPage: number };
  }>(cacheKey);
  if (cached) return cached;

  const isFirstPage = safePage === 1;
  const [rwRes, bkpRes, avxItems, gqlRes] = await Promise.all([
    isFirstPage
      ? railwayFetchJson<any>(
          `/api/search?q=${encodeURIComponent(clean)}&limit=${safeLimit}`,
          { ttlSec: 300, timeoutMs: 7000 }
        )
      : Promise.resolve({ ok: false, status: 0, data: null }),
    isFirstPage
      ? backupAniVaultFetchJson<any>(
          `/api/search?q=${encodeURIComponent(clean)}&limit=${safeLimit}`,
          { ttlSec: 300, timeoutMs: 4200 }
        )
      : Promise.resolve({ ok: false, status: 0, data: null }),
    isFirstPage ? fetchAnivexaSearchItems(clean, 3500) : Promise.resolve([]),
    aniListGraphQL<any>(
      `query ($search: String, $page: Int, $perPage: Int) {
        Page(page: $page, perPage: $perPage) {
          pageInfo {
            total
            currentPage
            lastPage
            hasNextPage
            perPage
          }
          media(search: $search, type: ANIME, isAdult: false, sort: [SEARCH_MATCH, POPULARITY_DESC]) {
            ${AL_MEDIA_FIELDS}
          }
        }
      }`,
      { search: clean, page: safePage, perPage: safeLimit },
      { ttlSec: 300, timeoutMs: 7500 }
    ),
  ]);

  const gqlCards: any[] = Array.isArray(gqlRes?.Page?.media)
    ? gqlRes.Page.media.map(mapAniListMediaToCard).filter(Boolean)
    : [];
  const rawPageInfo = gqlRes?.Page?.pageInfo || {};

  const mapRawSearchCard = (r: any, srcLabel: string) => {
    const alId = r.id ? Number(r.id) : (r.anilistId ? Number(r.anilistId) : undefined);
    const malId = r.malId ? Number(r.malId) : (r.mal_id ? Number(r.mal_id) : undefined);
    const rawTitle = r.title || r.name || '';
    if ((!alId && !malId) || isPlaceholderTitleHint(rawTitle)) return null;
    return {
      id: String(alId || malId || ''),
      al_id: alId,
      anilistId: alId,
      mal_id: malId,
      malId,
      title: rawTitle,
      romajiTitle: r.romajiTitle || r.romaji || undefined,
      poster: r.coverImage || r.poster || r.image || '',
      banner: r.bannerImage || r.banner || r.coverImage || r.poster || '',
      description: r.description || '',
      genres: Array.isArray(r.genres) ? r.genres : [],
      rating: r.rating || undefined,
      episodes: r.episodes || undefined,
      status: r.status || undefined,
      format: r.format || 'TV',
      type: String(r.format || r.type || '').toUpperCase() === 'MOVIE' ? 'Movie' : (r.format || r.type || 'TV'),
      subAvailable: true,
      dubAvailable: typeof r.dubAvailable === 'boolean' ? r.dubAvailable : undefined,
      source: srcLabel,
    };
  };

  const rwCards: any[] = rwRes.ok && Array.isArray(rwRes.data?.results)
    ? rwRes.data.results.map((r: any) => mapRawSearchCard(r, 'anivault')).filter(Boolean)
    : [];
  const bkpCards: any[] = bkpRes.ok && Array.isArray(bkpRes.data?.results)
    ? bkpRes.data.results.map((r: any) => mapRawSearchCard(r, 'anivault-backup')).filter(Boolean)
    : [];

  // Additive zero-overwrite merge across Railway + Vercel Backup + Anivexa + AniList GraphQL
  const merged: any[] = [];
  const byAl = new Map<number, number>();
  const byMal = new Map<number, number>();
  const byTitleKey = new Map<string, number>();

  const normTitleKey = (t?: string) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  const upsertCard = (card: any) => {
    if (!card) return;
    const al = card.al_id || card.anilistId;
    const mal = card.mal_id || card.malId;
    const tKey = normTitleKey(card.title);

    let existingIdx = -1;
    if (al && byAl.has(Number(al))) existingIdx = byAl.get(Number(al))!;
    else if (mal && byMal.has(Number(mal))) existingIdx = byMal.get(Number(mal))!;
    else if (tKey && byTitleKey.has(tKey)) existingIdx = byTitleKey.get(tKey)!;

    if (existingIdx !== -1) {
      const prev = merged[existingIdx];
      merged[existingIdx] = {
        ...prev,
        al_id: prev.al_id || card.al_id,
        anilistId: prev.anilistId || card.anilistId,
        mal_id: prev.mal_id || card.mal_id,
        malId: prev.malId || card.malId,
        romajiTitle: prev.romajiTitle || card.romajiTitle,
        poster: prev.poster || card.poster,
        banner: prev.banner || card.banner,
        description: prev.description || card.description,
        genres: prev.genres?.length ? prev.genres : (card.genres || []),
        rating: prev.rating || card.rating,
        episodes: prev.episodes || card.episodes,
        status: prev.status || card.status,
        format: prev.format || card.format,
        type: prev.type || card.type,
        dubAvailable: prev.dubAvailable ?? card.dubAvailable,
      };
      return;
    }

    const idx = merged.length;
    merged.push(card);
    if (al) byAl.set(Number(al), idx);
    if (mal) byMal.set(Number(mal), idx);
    if (tKey) byTitleKey.set(tKey, idx);
  };

  // Seed rich AniList metadata first, then merge Railway + Backup + Anivexa additively
  gqlCards.forEach(upsertCard);
  rwCards.forEach(upsertCard);
  bkpCards.forEach(upsertCard);
  avxItems.forEach(upsertCard);

  if (merged.length === 0 && isFirstPage) {
    const [malRes, bkpMalRes] = await Promise.all([
      railwayFetchJson<any>(`/api/mal/search?q=${encodeURIComponent(clean)}&limit=${safeLimit}`, { ttlSec: 300, timeoutMs: 5000 }),
      backupAniVaultFetchJson<any>(`/api/mal/search?q=${encodeURIComponent(clean)}&limit=${safeLimit}`, { ttlSec: 300, timeoutMs: 4000 }),
    ]);
    const malItems = [
      ...(malRes.ok && Array.isArray(malRes.data?.data) ? malRes.data.data : []),
      ...(bkpMalRes.ok && Array.isArray(bkpMalRes.data?.data) ? bkpMalRes.data.data : []),
    ];
    for (const m of malItems) {
      if (!m?.malId || isPlaceholderTitleHint(m.title)) continue;
      upsertCard({
        id: String(m.malId),
        mal_id: Number(m.malId),
        malId: Number(m.malId),
        title: m.title,
        poster: m.image || '',
        banner: m.image || '',
        episodes: m.episodes || undefined,
        rating: m.score ? String(m.score) : undefined,
        type: m.type || 'TV',
        format: m.type || 'TV',
        subAvailable: true,
        dubAvailable: undefined,
        source: 'anivault-mal',
      });
    }
  }

  const total = Math.max(Number(rawPageInfo.total) || 0, merged.length);
  const lastPage = Math.max(
    safePage,
    Number(rawPageInfo.lastPage) || 1,
    Math.ceil(total / safeLimit) || 1
  );
  const hasNextPage = Boolean(rawPageInfo.hasNextPage) || safePage < lastPage;

  const payload = {
    items: merged,
    pageInfo: {
      total,
      currentPage: Number(rawPageInfo.currentPage) || safePage,
      lastPage: hasNextPage ? Math.max(lastPage, safePage + 1) : lastPage,
      hasNextPage,
      perPage: safeLimit,
    },
  };
  if (merged.length > 0) setCache(cacheKey, payload, 180);
  return payload;
}

export async function aniVaultSearch(q: string, limit: number = 20, page: number = 1) {
  const res = await aniVaultSearchPaged(q, limit, page);
  return res.items;
}

function extractAniListIdFromImageUrl(url?: string | null): number | null {
  if (!url) return null;
  const m = String(url).match(/\/(?:bx|banner\/)(\d+)(?:-|\/|\.)/i);
  if (m && m[1]) {
    const n = Number(m[1]);
    return Number.isFinite(n) && n > 0 ? n : null;
  }
  return null;
}

export async function aniVaultGetCatalogue() {
  const [seasonRes, bannersRes] = await Promise.all([
    railwayFetchJson<any>('/api/anilist/season', { ttlSec: 600 }),
    railwayFetchJson<any>('/api/anilist/top-banners?limit=200', { ttlSec: 1800 }),
  ]);

  const bannersMap: Record<string, string> = bannersRes.ok && bannersRes.data?.data ? bannersRes.data.data : {};
  const media: any[] = seasonRes.ok && Array.isArray(seasonRes.data?.media) ? seasonRes.data.media : [];

  const seasonalItems = media.map((m: any) => {
    const malId = m.idMal ? Number(m.idMal) : undefined;
    const extractedAlId =
      m.id ||
      extractAniListIdFromImageUrl(m.coverImage?.extraLarge || m.coverImage?.large) ||
      extractAniListIdFromImageUrl(m.bannerImage) ||
      undefined;
    const poster = m.coverImage?.extraLarge || m.coverImage?.large || '';
    const banner = (malId && bannersMap[String(malId)]) || m.bannerImage || poster;
    const title = m.title?.english || m.title?.romaji || 'Untitled Anime';
    const yearVal = m.seasonYear || m.startDate?.year || seasonRes.data?.seasonYear || undefined;
    return {
      id: String(extractedAlId || malId || ''),
      al_id: extractedAlId,
      anilistId: extractedAlId,
      mal_id: malId,
      malId: malId,
      title,
      romajiTitle: m.title?.romaji,
      description: m.description || '',
      poster,
      banner,
      genres: Array.isArray(m.genres) ? m.genres : [],
      episodes: m.episodes || undefined,
      rating: m.averageScore ? (Number(m.averageScore) / 10).toFixed(1) : undefined,
      format: m.format || 'TV',
      type: m.format === 'MOVIE' ? 'Movie' : (m.format || 'TV'),
      status: m.status || 'RELEASING',
      season: (m.season || seasonRes.data?.season) && yearVal ? `${m.season || seasonRes.data?.season} ${yearVal}` : undefined,
      year: yearVal,
      season_year: yearVal,
      released: yearVal ? String(yearVal) : '',
      source: 'anivault',
    };
  }).filter((item: any) => Boolean(item.id));

  return {
    season: seasonRes.data?.season || null,
    seasonYear: seasonRes.data?.seasonYear || null,
    seasonal: seasonalItems,
    banners: bannersMap,
  };
}

// ==========================================
// ANILIST GRAPHQL BACKED CATALOGUES (Replaces dead api.emnexanime.site HTTP 530)
// ==========================================

export async function aniVaultGetTrending(page: number = 1, perPage: number = 50) {
  const data = await aniListGraphQL<any>(
    `query ($page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        media(type: ANIME, isAdult: false, sort: TRENDING_DESC) {
          ${AL_MEDIA_FIELDS}
        }
      }
    }`,
    { page, perPage: Math.min(50, Math.max(1, perPage)) },
    { ttlSec: 600 }
  );
  return (data?.Page?.media || []).map(mapAniListMediaToCard).filter(Boolean);
}

export async function aniVaultGetPopular(page: number = 1, perPage: number = 50) {
  const data = await aniListGraphQL<any>(
    `query ($page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        media(type: ANIME, isAdult: false, sort: POPULARITY_DESC) {
          ${AL_MEDIA_FIELDS}
        }
      }
    }`,
    { page, perPage: Math.min(50, Math.max(1, perPage)) },
    { ttlSec: 600 }
  );
  return (data?.Page?.media || []).map(mapAniListMediaToCard).filter(Boolean);
}

export async function aniVaultGetRecent(page: number = 1, perPage: number = 50) {
  const data = await aniListGraphQL<any>(
    `query ($page: Int, $perPage: Int) {
      Page(page: $page, perPage: $perPage) {
        media(type: ANIME, isAdult: false, status: RELEASING, format_in: [TV, ONA, OVA], duration_greater: 12, popularity_greater: 1000, sort: [UPDATED_AT_DESC, POPULARITY_DESC]) {
          ${AL_MEDIA_FIELDS}
        }
      }
    }`,
    { page, perPage: Math.min(50, Math.max(1, perPage)) },
    { ttlSec: 300 }
  );
  return (data?.Page?.media || []).map(mapAniListMediaToCard).filter(Boolean);
}

export async function aniVaultGetSeasonal(season?: string, year?: number, page: number = 1, perPage: number = 50) {
  const now = new Date();
  const month = now.getMonth() + 1;
  const computedSeason =
    season?.toUpperCase() ||
    (month <= 3 ? 'WINTER' : month <= 6 ? 'SPRING' : month <= 9 ? 'SUMMER' : 'FALL');
  const computedYear = year || now.getFullYear();

  const data = await aniListGraphQL<any>(
    `query ($page: Int, $perPage: Int, $season: MediaSeason, $year: Int) {
      Page(page: $page, perPage: $perPage) {
        media(type: ANIME, isAdult: false, season: $season, seasonYear: $year, sort: POPULARITY_DESC) {
          ${AL_MEDIA_FIELDS}
        }
      }
    }`,
    { page, perPage: Math.min(50, Math.max(1, perPage)), season: computedSeason, year: computedYear },
    { ttlSec: 900 }
  );
  const items = (data?.Page?.media || []).map(mapAniListMediaToCard).filter(Boolean);
  if (items.length > 0) return items;
  const cat = await aniVaultGetCatalogue();
  return cat.seasonal || [];
}

export async function aniVaultGetGenre(genre: string, page: number = 1, perPage: number = 50) {
  const clean = genre.trim();
  const isFormatMovie = /^movie/i.test(clean);
  const data = await aniListGraphQL<any>(
    isFormatMovie
      ? `query ($page: Int, $perPage: Int) {
          Page(page: $page, perPage: $perPage) {
            media(type: ANIME, isAdult: false, format: MOVIE, sort: POPULARITY_DESC) {
              ${AL_MEDIA_FIELDS}
            }
          }
        }`
      : `query ($page: Int, $perPage: Int, $genre: String) {
          Page(page: $page, perPage: $perPage) {
            media(type: ANIME, isAdult: false, genre: $genre, sort: POPULARITY_DESC) {
              ${AL_MEDIA_FIELDS}
            }
          }
        }`,
    isFormatMovie ? { page, perPage: Math.min(50, Math.max(1, perPage)) } : { page, perPage: Math.min(50, Math.max(1, perPage)), genre: clean },
    { ttlSec: 600 }
  );
  return (data?.Page?.media || []).map(mapAniListMediaToCard).filter(Boolean);
}

export interface DirectoryQueryParams {
  page?: number;
  perPage?: number;
  q?: string;
  genre?: string;
  type?: string;
  status?: string;
  season?: string;
  year?: number;
  sort?: string;
}

export async function aniVaultGetDirectory(params: DirectoryQueryParams = {}) {
  const page = Math.max(1, Number(params.page) || 1);
  const perPage = Math.min(50, Math.max(1, Number(params.perPage) || 50));
  const cleanQ = (params.q || '').trim();
  const cleanGenre = (params.genre || '').trim();
  const cleanType = (params.type || '').trim().toUpperCase();
  const cleanStatus = (params.status || '').trim().toUpperCase();
  const cleanSeason = (params.season || '').trim().toUpperCase();
  const cleanYear = params.year && Number.isFinite(Number(params.year)) ? Number(params.year) : undefined;
  const cleanSort = (params.sort || '').trim().toLowerCase();

  let sortEnum: string[] = ['POPULARITY_DESC'];
  if (cleanSort === 'score' || cleanSort === 'top_rated' || cleanSort === 'rating') {
    sortEnum = ['SCORE_DESC', 'POPULARITY_DESC'];
  } else if (cleanSort === 'latest' || cleanSort === 'newest' || cleanSort === 'recent') {
    sortEnum = ['START_DATE_DESC', 'POPULARITY_DESC'];
  } else if (cleanSort === 'trending') {
    sortEnum = ['TRENDING_DESC', 'POPULARITY_DESC'];
  } else if (cleanSort === 'title' || cleanSort === 'az') {
    sortEnum = ['TITLE_ROMAJI'];
  } else if (cleanQ) {
    sortEnum = ['SEARCH_MATCH', 'POPULARITY_DESC'];
  }

  let formatIn: string[] | undefined;
  if (cleanType === 'MOVIE' || cleanType === 'MOVIES') {
    formatIn = ['MOVIE'];
  } else if (cleanType === 'TV' || cleanType === 'SERIES') {
    formatIn = ['TV', 'TV_SHORT'];
  } else if (cleanType === 'OVA') {
    formatIn = ['OVA'];
  } else if (cleanType === 'ONA') {
    formatIn = ['ONA'];
  } else if (cleanType === 'SPECIAL') {
    formatIn = ['SPECIAL'];
  }

  let statusEnum: string | undefined;
  if (cleanStatus === 'RELEASING' || cleanStatus === 'ONGOING' || cleanStatus === 'AIRING') {
    statusEnum = 'RELEASING';
  } else if (cleanStatus === 'FINISHED' || cleanStatus === 'COMPLETED') {
    statusEnum = 'FINISHED';
  } else if (cleanStatus === 'NOT_YET_RELEASED' || cleanStatus === 'UPCOMING') {
    statusEnum = 'NOT_YET_RELEASED';
  }

  const validSeasons = new Set(['WINTER', 'SPRING', 'SUMMER', 'FALL']);
  const seasonEnum = validSeasons.has(cleanSeason) ? cleanSeason : undefined;

  const isMovieGenre = /^movies?$/i.test(cleanGenre);
  if (isMovieGenre && !formatIn) {
    formatIn = ['MOVIE'];
  }
  const genreFilter =
    cleanGenre && !isMovieGenre && !/^all$/i.test(cleanGenre) && !/^hindi/i.test(cleanGenre) && !/^cartoon/i.test(cleanGenre)
      ? cleanGenre
      : undefined;

  const varDefs: string[] = ['$page: Int', '$perPage: Int', '$sort: [MediaSort]'];
  const argList: string[] = ['type: ANIME', 'isAdult: false', 'sort: $sort'];
  const variables: Record<string, any> = { page, perPage, sort: sortEnum };

  if (cleanQ) {
    varDefs.push('$search: String');
    argList.push('search: $search');
    variables.search = cleanQ;
  }
  if (genreFilter) {
    varDefs.push('$genre: String');
    argList.push('genre: $genre');
    variables.genre = genreFilter;
  }
  if (formatIn) {
    varDefs.push('$formatIn: [MediaFormat]');
    argList.push('format_in: $formatIn');
    variables.formatIn = formatIn;
  }
  if (statusEnum) {
    varDefs.push('$status: MediaStatus');
    argList.push('status: $status');
    variables.status = statusEnum;
  }
  if (seasonEnum) {
    varDefs.push('$season: MediaSeason');
    argList.push('season: $season');
    variables.season = seasonEnum;
  }
  if (cleanYear) {
    varDefs.push('$seasonYear: Int');
    argList.push('seasonYear: $seasonYear');
    variables.seasonYear = cleanYear;
  }

  const query = `query (${varDefs.join(', ')}) {
    Page(page: $page, perPage: $perPage) {
      pageInfo {
        total
        currentPage
        lastPage
        hasNextPage
        perPage
      }
      media(${argList.join(', ')}) {
        ${AL_MEDIA_FIELDS}
      }
    }
  }`;

  const cacheKey = `al_dir_v2:${JSON.stringify(variables)}`;
  const cachedDir = getCache<{
    items: any[];
    pageInfo: { total: number; currentPage: number; lastPage: number; hasNextPage: boolean; perPage: number };
  }>(cacheKey);
  if (cachedDir) return cachedDir;

  // When a text search query is present, query AniList Directory + multi-provider search additively in parallel on page 1
  const [data, searchExtra] = await Promise.all([
    aniListGraphQL<any>(query, variables, { ttlSec: 600, timeoutMs: 10000 }),
    cleanQ && page === 1 && !genreFilter && !statusEnum && !seasonEnum && !cleanYear
      ? aniVaultSearchPaged(cleanQ, perPage, 1).catch(() => null)
      : Promise.resolve(null),
  ]);

  let items: any[] = (data?.Page?.media || []).map(mapAniListMediaToCard).filter(Boolean);
  const rawPageInfo = data?.Page?.pageInfo || {};

  if (searchExtra?.items?.length) {
    const seen = new Set(items.map((x: any) => String(x.al_id || x.id)));
    for (const extra of searchExtra.items) {
      if (formatIn) {
        const fmt = String(extra.format || extra.type || '').toUpperCase();
        if (formatIn.includes('MOVIE') && fmt !== 'MOVIE') continue;
        if (!formatIn.includes('MOVIE') && fmt === 'MOVIE') continue;
      }
      const key = String(extra.al_id || extra.id);
      if (key && !seen.has(key)) {
        seen.add(key);
        items.push(extra);
      }
    }
  }

  // Fallback if AniList GraphQL returned empty due to transient error/rate limit
  if (items.length === 0) {
    if (cleanQ) {
      const fallbackSearch = await aniVaultSearchPaged(cleanQ, perPage, page).catch(() => null);
      if (fallbackSearch && fallbackSearch.items.length > 0) {
        return fallbackSearch;
      }
    } else if (!genreFilter && !statusEnum && !seasonEnum && !cleanYear) {
      const cat = await aniVaultGetCatalogue().catch(() => null);
      if (cat?.seasonal?.length) {
        const sliced = cat.seasonal.slice((page - 1) * perPage, page * perPage);
        return {
          items: sliced,
          pageInfo: {
            total: cat.seasonal.length,
            currentPage: page,
            lastPage: Math.max(1, Math.ceil(cat.seasonal.length / perPage)),
            hasNextPage: page * perPage < cat.seasonal.length,
            perPage,
          },
        };
      }
    }
  }

  const rawTotal = Number(rawPageInfo.total) || 0;
  const total = Math.max(rawTotal, items.length);
  const computedLast = Math.max(
    page,
    Number(rawPageInfo.lastPage) || 1,
    rawTotal > 0 ? Math.ceil(rawTotal / perPage) : 1
  );
  const hasNext = Boolean(rawPageInfo.hasNextPage) || page < computedLast;
  const finalLast = hasNext ? Math.max(computedLast, page + 1) : computedLast;

  const result = {
    items,
    pageInfo: {
      total,
      currentPage: Number(rawPageInfo.currentPage) || page,
      lastPage: finalLast,
      hasNextPage: hasNext,
      perPage: Number(rawPageInfo.perPage) || perPage,
    },
  };
  if (items.length > 0) {
    setCache(cacheKey, result, 300);
  }
  return result;
}

export async function aniVaultGetBulkCatalogue(pages: number = 5) {
  const safePages = Math.min(8, Math.max(1, pages));
  const cacheKey = `al_bulk_catalogue_v1:${safePages}`;
  const cached = getCache<any[]>(cacheKey);
  if (cached) return cached;

  const pageNumbers = Array.from({ length: safePages }, (_, idx) => idx + 1);
  const results = await Promise.all([
    ...pageNumbers.map((p) => aniVaultGetDirectory({ page: p, perPage: 50, sort: 'popular' })),
    aniVaultGetDirectory({ page: 1, perPage: 50, type: 'MOVIE', sort: 'popular' }),
  ]);

  const seenIds = new Set<string>();
  const combined: any[] = [];
  for (const res of results) {
    for (const item of res?.items || []) {
      const id = String(item?.id || '');
      if (id && !seenIds.has(id)) {
        seenIds.add(id);
        combined.push(item);
      }
    }
  }

  if (combined.length > 0) {
    setCache(cacheKey, combined, 1800);
  }
  return combined;
}

export async function aniVaultGetGenres(): Promise<string[]> {
  const data = await aniListGraphQL<any>(
    `query { GenreCollection }`,
    {},
    { ttlSec: 86400, cacheKey: 'al_genre_collection' }
  );
  const list: string[] = Array.isArray(data?.GenreCollection)
    ? data.GenreCollection.filter((g: string) => g && g !== 'Hentai')
    : [];
  if (list.length > 0) return list;
  return [
    'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy',
    'Horror', 'Mecha', 'Music', 'Mystery', 'Psychological',
    'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller',
  ];
}

function normalizeHomeMatchTitle(title?: string | null): string {
  return String(title || '')
    .toLowerCase()
    .replace(/\[.*?\]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
}

export async function aniVaultGetHome() {
  const cached = getCache<any>('anivault_home_payload_v4');
  if (cached) return cached;

  const now = new Date();
  const month = now.getMonth() + 1;
  const computedSeason =
    month <= 3 ? 'WINTER' : month <= 6 ? 'SPRING' : month <= 9 ? 'SUMMER' : 'FALL';
  const computedYear = now.getFullYear();

  const renimeFetchWithTimeout = async (provider: string) => {
    try {
      return await Promise.race([
        renimeGetHome(provider),
        new Promise<{ ok: false; data: null }>((resolve) =>
          setTimeout(() => resolve({ ok: false, data: null }), 2500)
        ),
      ]);
    } catch {
      return { ok: false, data: null };
    }
  };

  const [data, saltHome, wawHome] = await Promise.all([
    aniListGraphQL<any>(
      `query ($season: MediaSeason, $year: Int) {
        trending: Page(page: 1, perPage: 25) {
          media(type: ANIME, isAdult: false, format_in: [TV, ONA, OVA], sort: TRENDING_DESC) { ${AL_MEDIA_FIELDS} }
        }
        popular: Page(page: 1, perPage: 25) {
          media(type: ANIME, isAdult: false, format_in: [TV, ONA, OVA], sort: POPULARITY_DESC) { ${AL_MEDIA_FIELDS} }
        }
        topAiring: Page(page: 1, perPage: 25) {
          media(type: ANIME, isAdult: false, status: RELEASING, format_in: [TV, ONA, OVA], duration_greater: 12, popularity_greater: 1000, sort: SCORE_DESC) { ${AL_MEDIA_FIELDS} }
        }
        latest: Page(page: 1, perPage: 25) {
          media(type: ANIME, isAdult: false, status: RELEASING, format_in: [TV, ONA, OVA], duration_greater: 12, popularity_greater: 1000, sort: [UPDATED_AT_DESC, POPULARITY_DESC]) { ${AL_MEDIA_FIELDS} }
        }
        newAdded: Page(page: 1, perPage: 25) {
          media(type: ANIME, isAdult: false, format_in: [TV, ONA, OVA], season: $season, seasonYear: $year, popularity_greater: 1000, sort: [POPULARITY_DESC, START_DATE_DESC]) { ${AL_MEDIA_FIELDS} }
        }
        completed: Page(page: 1, perPage: 25) {
          media(type: ANIME, isAdult: false, status: FINISHED, format_in: [TV, ONA, OVA], sort: SCORE_DESC) { ${AL_MEDIA_FIELDS} }
        }
        favorites: Page(page: 1, perPage: 25) {
          media(type: ANIME, isAdult: false, sort: FAVOURITES_DESC) { ${AL_MEDIA_FIELDS} }
        }
        upcoming: Page(page: 1, perPage: 25) {
          media(type: ANIME, isAdult: false, status: NOT_YET_RELEASED, sort: POPULARITY_DESC) { ${AL_MEDIA_FIELDS} }
        }
        movies: Page(page: 1, perPage: 25) {
          media(type: ANIME, format: MOVIE, isAdult: false, sort: POPULARITY_DESC) { ${AL_MEDIA_FIELDS} }
        }
      }`,
      { season: computedSeason, year: computedYear },
      { ttlSec: 600, timeoutMs: 12000, cacheKey: `al_home_query_v4_${computedSeason}_${computedYear}` }
    ),
    renimeFetchWithTimeout('animesalt'),
    renimeFetchWithTimeout('watchanimeworld'),
  ]);

  const dubTitleSet = new Set<string>();
  const collectRenimeTitles = (payload: any) => {
    const d = payload?.data?.data ?? payload?.data;
    if (!d || typeof d !== 'object') return;
    for (const key of ['newestDrops', 'newAnimeArrivals', 'mostWatchedShows', 'animeMovies', 'mostWatchedFilms']) {
      const list = (d as any)[key];
      if (Array.isArray(list)) {
        for (const item of list) {
          const norm = normalizeHomeMatchTitle(item?.title);
          if (norm.length >= 3) dubTitleSet.add(norm);
        }
      }
    }
  };
  collectRenimeTitles(saltHome);
  collectRenimeTitles(wawHome);

  const isJunkShortOrPv = (m: any): boolean => {
    if (!m) return true;
    const dur = Number(m.duration || 0);
    if (dur > 0 && dur <= 12) return true;
    const title = String(m.title?.english || m.title?.romaji || '').toLowerCase();
    if (/\b(?:pv|pilot\s+film|holo\s+no\s+graffiti|animation\s+pv)\b/i.test(title)) return true;
    return false;
  };

  const applyDubTag = (card: any) => {
    if (!card) return null;
    const normTitle = normalizeHomeMatchTitle(card.title);
    const normRomaji = normalizeHomeMatchTitle(card.romajiTitle);
    const matchedDub =
      (normTitle && dubTitleSet.has(normTitle)) ||
      (normRomaji && dubTitleSet.has(normRomaji));
    if (matchedDub) {
      return {
        ...card,
        dubAvailable: true,
        hindiAvailable: true,
        language: card.language || 'Multi-Audio',
      };
    }
    return card;
  };

  const mapList = (arr: any[], filterJunk = false) =>
    (Array.isArray(arr) ? arr : [])
      .filter((m) => !filterJunk || !isJunkShortOrPv(m))
      .map(mapAniListMediaToCard)
      .map(applyDubTag)
      .filter(Boolean);

  const trending = mapList(data?.trending?.media);
  const mostPopular = mapList(data?.popular?.media);
  const topAiringAll = mapList(data?.topAiring?.media, true);
  const latestEpisode = mapList(data?.latest?.media, true);
  const latestIds = new Set(latestEpisode.map((x: any) => String(x.id)));
  const rawNewAdded = mapList(data?.newAdded?.media, true);
  const distinctNewAdded = rawNewAdded.filter((x: any) => !latestIds.has(String(x.id)));
  const newAdded = distinctNewAdded.length >= 6 ? distinctNewAdded : rawNewAdded;
  const completedAnimes = mapList(data?.completed?.media);
  const mostFavoriteAnimes = mapList(data?.favorites?.media);
  const topUpcomingAnimes = mapList(data?.upcoming?.media);
  const movies = mapList(data?.movies?.media);
  const topAiringDub = topAiringAll.filter((x: any) => x.dubAvailable === true);

  const payload = {
    spotlight: trending.slice(0, 8),
    trending,
    mostPopular,
    newAdded,
    latestEpisode,
    completedAnimes,
    mostFavoriteAnimes,
    topUpcomingAnimes,
    movies,
    topAiring: { all: topAiringAll, dub: topAiringDub },
  };
  setCache('anivault_home_payload_v4', payload, 600);
  return payload;
}

export async function aniVaultGetSchedule() {
  const nowSec = Math.floor(Date.now() / 1000);
  const endSec = nowSec + 7 * 86400;
  const data = await aniListGraphQL<any>(
    `query ($start: Int, $end: Int) {
      Page(page: 1, perPage: 40) {
        airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
          airingAt
          episode
          media {
            id
            idMal
            isAdult
            title { english romaji }
            coverImage { extraLarge large }
            format
          }
        }
      }
    }`,
    { start: nowSec, end: endSec },
    { ttlSec: 900 }
  );
  const schedules: any[] = data?.Page?.airingSchedules || [];
  return schedules
    .filter((s) => s?.media && !s.media.isAdult)
    .map((s) => ({
      id: String(s.media.id),
      al_id: s.media.id,
      mal_id: s.media.idMal,
      title: s.media.title?.english || s.media.title?.romaji || 'Anime',
      poster: s.media.coverImage?.extraLarge || s.media.coverImage?.large || '',
      episode: s.episode,
      airingAt: s.airingAt,
      time: new Date(s.airingAt * 1000).toISOString(),
      source: 'anivault',
    }));
}

export async function aniVaultGetAnimeSeasons(
  rawId: string,
  titleHint?: string,
  explicitIds?: { anilistId?: number; malId?: number; format?: string }
) {
  const safeTitleHint = isPlaceholderTitleHint(titleHint) ? undefined : titleHint?.trim();
  const resolved = await resolveAnimeIdentifiers({
    id: rawId,
    title: safeTitleHint,
    anilistId: explicitIds?.anilistId,
    malId: explicitIds?.malId,
    format: explicitIds?.format,
  });
  const alId = resolved?.anilistId;
  if (!alId) return [];
  const data = await aniListGraphQL<any>(
    `query ($id: Int) {
      Media(id: $id, type: ANIME) {
        relations {
          edges {
            relationType
            node {
              id
              idMal
              title { english romaji }
              coverImage { extraLarge large }
              format
              episodes
              status
              seasonYear
              averageScore
            }
          }
        }
      }
    }`,
    { id: alId },
    { ttlSec: 1800 }
  );
  const edges: any[] = data?.Media?.relations?.edges || [];
  const validRel = new Set(['PREQUEL', 'SEQUEL', 'SIDE_STORY', 'PARENT', 'SPIN_OFF', 'ALTERNATIVE', 'SUMMARY']);
  return edges
    .filter((e) => validRel.has(e.relationType) && e.node?.id)
    .map((e) => ({
      id: String(e.node.id),
      al_id: e.node.id,
      anilistId: e.node.id,
      mal_id: e.node.idMal || undefined,
      malId: e.node.idMal || undefined,
      title: e.node.title?.english || e.node.title?.romaji || `Anime #${e.node.id}`,
      poster: e.node.coverImage?.extraLarge || e.node.coverImage?.large || '',
      banner: e.node.coverImage?.extraLarge || e.node.coverImage?.large || '',
      type: e.node.format === 'MOVIE' ? 'Movie' : (e.node.format || 'TV'),
      format: e.node.format || 'TV',
      episodes: e.node.episodes || undefined,
      season_year: e.node.seasonYear || undefined,
      year: e.node.seasonYear || undefined,
      rating: e.node.averageScore ? (Number(e.node.averageScore) / 10).toFixed(1) : undefined,
      relation: e.relationType,
      relationType: e.relationType,
      source: 'anivault',
    }));
}

export async function aniVaultGetAnimeDetails(
  rawId: string,
  titleHint?: string,
  explicitIds?: { anilistId?: number; malId?: number; format?: string }
) {
  const safeTitleHint = isPlaceholderTitleHint(titleHint) ? undefined : titleHint?.trim();
  const resolved = await resolveAnimeIdentifiers({
    id: rawId,
    title: safeTitleHint,
    anilistId: explicitIds?.anilistId,
    malId: explicitIds?.malId,
    format: explicitIds?.format,
  });
  if (!resolved || (!resolved.malId && !resolved.anilistId)) {
    return null;
  }

  const malId = resolved.malId;
  const alId = resolved.anilistId;

  const [animeRes, bannersRes, recRes, gqlDetails] = await Promise.all([
    malId ? railwayFetchJson<any>(`/api/anime?malId=${malId}`, { ttlSec: 900 }) : Promise.resolve({ ok: false, status: 404, data: null }),
    railwayFetchJson<any>('/api/anilist/top-banners?limit=200', { ttlSec: 1800 }),
    malId ? railwayFetchJson<any>(`/api/mal/anime/${malId}/recommendations`, { ttlSec: 1800 }) : Promise.resolve({ ok: false, status: 404, data: null }),
    alId
      ? aniListGraphQL<any>(
          `query ($id: Int) {
            Media(id: $id, type: ANIME) {
              ${AL_MEDIA_FIELDS}
              staff(sort: RELEVANCE, perPage: 15) {
                edges {
                  role
                  node {
                    name {
                      full
                    }
                  }
                }
              }
              relations {
                edges {
                  relationType
                  node {
                    id
                    idMal
                    type
                    title { english romaji }
                    coverImage { extraLarge large }
                    format
                    episodes
                    status
                    seasonYear
                    averageScore
                  }
                }
              }
              recommendations(page: 1, perPage: 12, sort: RATING_DESC) {
                nodes {
                  mediaRecommendation {
                    id
                    idMal
                    title { english romaji }
                    coverImage { extraLarge large }
                    format
                    episodes
                    averageScore
                    seasonYear
                  }
                }
              }
            }
          }`,
          { id: alId },
          { ttlSec: 1800, cacheKey: `al_detail_v4_${alId}` }
        )
      : Promise.resolve(null),
  ]);

  const rawD = animeRes.ok && animeRes.data?.data ? animeRes.data.data : null;
  const gqlMedia = gqlDetails?.Media || null;
  const gqlTitle = gqlMedia?.title?.english || gqlMedia?.title?.romaji;
  const referenceTitles = [gqlTitle, gqlMedia?.title?.romaji, safeTitleHint, resolved.title, resolved.romajiTitle].filter(
    (t): t is string => Boolean(t && !isPlaceholderTitleHint(t))
  );
  const railwayTitle = (!isPlaceholderTitleHint(rawD?.titleEnglish) ? rawD?.titleEnglish : null) || (!isPlaceholderTitleHint(rawD?.title) ? rawD?.title : null);
  const d =
    rawD &&
    (!railwayTitle ||
      referenceTitles.length === 0 ||
      titlesMatchAny(railwayTitle, referenceTitles, { formatA: rawD?.type, formatB: gqlMedia?.format || explicitIds?.format }))
      ? rawD
      : null;

  const bannersMap: Record<string, string> = bannersRes.ok && bannersRes.data?.data ? bannersRes.data.data : {};

  let alArtwork: any = null;
  if ((!d || !d.poster) && !gqlMedia?.coverImage && malId) {
    const alArtRes = await railwayFetchJson<any>(`/api/anilist/anime?malId=${malId}`, { ttlSec: 900 });
    if (alArtRes.ok) alArtwork = alArtRes.data;
  }

  const poster =
    gqlMedia?.coverImage?.extraLarge ||
    gqlMedia?.coverImage?.large ||
    d?.poster ||
    alArtwork?.poster ||
    '';
  const topBanner = malId ? bannersMap[String(malId)] : undefined;
  const banner = topBanner || gqlMedia?.bannerImage || d?.cover || alArtwork?.cover || poster;
  const displayTitle =
    safeTitleHint ||
    gqlTitle ||
    (!isPlaceholderTitleHint(d?.titleEnglish) ? d?.titleEnglish : null) ||
    (!isPlaceholderTitleHint(d?.title) ? d?.title : null) ||
    (!isPlaceholderTitleHint(resolved.title) ? resolved.title : null) ||
    `Anime #${rawId}`;

  // Prefer AniList recommendations (which have genuine AniList IDs) and merge MAL recs cleanly
  const gqlRecNodes: any[] = gqlMedia?.recommendations?.nodes || [];
  let recommendations: any[] = gqlRecNodes
    .map((n: any) => n?.mediaRecommendation)
    .filter((m: any) => m?.id)
    .slice(0, 12)
    .map((m: any) => ({
      id: String(m.id),
      al_id: m.id,
      anilistId: m.id,
      mal_id: m.idMal || undefined,
      malId: m.idMal || undefined,
      title: m.title?.english || m.title?.romaji || 'Recommended Anime',
      poster: m.coverImage?.extraLarge || m.coverImage?.large || '',
      banner: m.coverImage?.extraLarge || m.coverImage?.large || '',
      type: m.format === 'MOVIE' ? 'Movie' : (m.format || 'TV'),
      format: m.format || 'TV',
      episodes: m.episodes || undefined,
      year: m.seasonYear || undefined,
      season_year: m.seasonYear || undefined,
      rating: m.averageScore ? (Number(m.averageScore) / 10).toFixed(1) : undefined,
      source: 'anivault',
    }));

  if (recommendations.length === 0 && recRes.ok && Array.isArray(recRes.data?.data)) {
    recommendations = recRes.data.data.slice(0, 12).map((r: any) => ({
      id: String(r.animeId),
      mal_id: Number(r.animeId),
      malId: Number(r.animeId),
      title: r.title,
      poster: r.image,
      banner: r.image,
      source: 'anivault',
    }));
  }

  // Extract related seasons / watch order from AniList relations
  const validRelationTypes = new Set(['PREQUEL', 'SEQUEL', 'SIDE_STORY', 'PARENT', 'SPIN_OFF', 'ALTERNATIVE', 'SUMMARY']);
  const relations: any[] = (gqlMedia?.relations?.edges || [])
    .filter((e: any) => validRelationTypes.has(e?.relationType) && e?.node?.id && e?.node?.type === 'ANIME')
    .map((e: any) => ({
      id: String(e.node.id),
      al_id: e.node.id,
      anilistId: e.node.id,
      mal_id: e.node.idMal || undefined,
      malId: e.node.idMal || undefined,
      title: e.node.title?.english || e.node.title?.romaji || `Anime #${e.node.id}`,
      poster: e.node.coverImage?.extraLarge || e.node.coverImage?.large || '',
      banner: e.node.coverImage?.extraLarge || e.node.coverImage?.large || '',
      type: e.node.format === 'MOVIE' ? 'Movie' : (e.node.format || 'TV'),
      format: e.node.format || 'TV',
      episodes: e.node.episodes || undefined,
      year: e.node.seasonYear || undefined,
      season_year: e.node.seasonYear || undefined,
      rating: e.node.averageScore ? (Number(e.node.averageScore) / 10).toFixed(1) : undefined,
      relation: e.relationType,
      relationType: e.relationType,
      source: 'anivault',
    }));

  // Extract Director from Railway staff or AniList GraphQL staff edges
  const staffEdges: any[] = Array.isArray(gqlMedia?.staff?.edges) ? gqlMedia.staff.edges : [];
  const primaryDirectors = staffEdges
    .filter((edge: any) => {
      const r = String(edge?.role || '').trim().toLowerCase();
      return r === 'director' || r === 'chief director' || r === 'series director' || r === 'general director';
    })
    .map((edge: any) => String(edge?.node?.name?.full || '').trim())
    .filter(Boolean);
  const secondaryDirectors =
    primaryDirectors.length > 0
      ? []
      : staffEdges
          .filter((edge: any) => {
            const r = String(edge?.role || '').trim().toLowerCase();
            return r.includes('director') && !r.includes('sound') && !r.includes('art') && !r.includes('animation') && !r.includes('photography') && !r.includes('cg');
          })
          .map((edge: any) => String(edge?.node?.name?.full || '').trim())
          .filter(Boolean);
  const rawDirectorList = [
    ...(typeof d?.director === 'string' ? [d.director] : []),
    ...(Array.isArray(d?.directors) ? d.directors.map((x: any) => x?.name || x) : []),
    ...primaryDirectors,
    ...secondaryDirectors,
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  const uniqueDirectors = Array.from(new Set(rawDirectorList));
  const director = uniqueDirectors.length > 0 ? uniqueDirectors.slice(0, 2).join(', ') : undefined;

  // Normalize Studios array
  const rawStudios = [
    ...(Array.isArray(d?.studios) ? d.studios.map((s: any) => (typeof s === 'string' ? s : s?.name)) : []),
    ...(Array.isArray(gqlMedia?.studios?.nodes) ? gqlMedia.studios.nodes.map((n: any) => n?.name) : []),
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);
  const studios = Array.from(new Set(rawStudios));

  const cleanDesc =
    d?.synopsis ||
    (typeof gqlMedia?.description === 'string' ? gqlMedia.description.replace(/<[^>]+>/g, '').trim() : '') ||
    '';

  const seasonLabel = gqlMedia?.season
    ? `${String(gqlMedia.season).charAt(0).toUpperCase()}${String(gqlMedia.season).slice(1).toLowerCase()}`
    : undefined;
  const formattedSeason =
    d?.premiered ||
    (seasonLabel && gqlMedia?.seasonYear ? `${seasonLabel} ${gqlMedia.seasonYear}` : gqlMedia?.seasonYear ? String(gqlMedia.seasonYear) : undefined);

  return {
    id: String(alId || malId || rawId),
    al_id: alId || undefined,
    anilistId: alId || undefined,
    mal_id: malId || gqlMedia?.idMal || undefined,
    malId: malId || gqlMedia?.idMal || undefined,
    title: displayTitle,
    romajiTitle: gqlMedia?.title?.romaji || d?.title || undefined,
    japaneseTitle: gqlMedia?.title?.native || d?.titleJapanese || undefined,
    description: cleanDesc,
    poster,
    banner,
    logo: d?.logo || undefined,
    type: d?.type || (gqlMedia?.format === 'MOVIE' ? 'Movie' : gqlMedia?.format) || 'TV',
    format: d?.type || gqlMedia?.format || 'TV',
    episodes: d?.episodes || resolved.episodeCount || gqlMedia?.episodes || undefined,
    status: d?.status || gqlMedia?.status || undefined,
    released: d?.aired || undefined,
    season: formattedSeason,
    year: gqlMedia?.seasonYear || undefined,
    season_year: gqlMedia?.seasonYear || undefined,
    duration: d?.duration || (gqlMedia?.duration ? `${gqlMedia.duration} min` : undefined),
    rating: d?.score ? String(d.score) : (gqlMedia?.averageScore ? (Number(gqlMedia.averageScore) / 10).toFixed(1) : undefined),
    genres: Array.isArray(d?.genres) && d.genres.length > 0 ? d.genres : (Array.isArray(gqlMedia?.genres) ? gqlMedia.genres : []),
    studio: studios[0] || undefined,
    studios,
    director,
    streamingPlatforms: Array.isArray(d?.streamingPlatforms) ? d.streamingPlatforms : [],
    siteIds: resolved.siteIds,
    relations,
    watchOrder: relations,
    recommendations,
    subAvailable: true,
    dubAvailable: undefined as boolean | undefined,
    source: 'anivault',
  };
}

export async function aniVaultGetEpisodes(
  rawId: string,
  titleHint?: string,
  explicitIds?: { anilistId?: number; malId?: number; format?: string }
) {
  const safeTitleHint = isPlaceholderTitleHint(titleHint) ? undefined : titleHint?.trim();
  const resolved = await resolveAnimeIdentifiers({
    id: rawId,
    title: safeTitleHint,
    anilistId: explicitIds?.anilistId,
    malId: explicitIds?.malId,
    format: explicitIds?.format,
  });
  if (!resolved || (!resolved.malId && !resolved.anilistId)) {
    return [];
  }

  const idParam = resolved.anilistId ? `anilistId=${resolved.anilistId}` : `malId=${resolved.malId}`;
  const malId = resolved.malId;
  const alId = resolved.anilistId;

  const [megaplayRes, bkpMegaplayRes, malEpRes, alEpRes, gqlEpRes] = await Promise.all([
    railwayFetchJson<any>(`/api/episodes?${idParam}&source=megaplay`, { ttlSec: 600, timeoutMs: 8000 }),
    backupAniVaultFetchJson<any>(`/api/episodes?${idParam}&source=megaplay`, { ttlSec: 600, timeoutMs: 5000 }),
    malId ? railwayFetchJson<any>(`/api/mal/anime/${malId}/episodes?page=1`, { ttlSec: 900, timeoutMs: 7000 }) : Promise.resolve({ ok: false, status: 404, data: null }),
    malId ? railwayFetchJson<any>(`/api/anilist/episodes?malId=${malId}`, { ttlSec: 900, timeoutMs: 7000 }) : Promise.resolve({ ok: false, status: 404, data: null }),
    alId
      ? aniListGraphQL<any>(
          `query ($id: Int) { Media(id: $id, type: ANIME) { episodes nextAiringEpisode { episode } streamingEpisodes { title thumbnail } } }`,
          { id: alId },
          { ttlSec: 900, timeoutMs: 6000 }
        )
      : Promise.resolve(null),
  ]);

  const megaplayEps: any[] = megaplayRes.ok && Array.isArray(megaplayRes.data?.episodes)
    ? megaplayRes.data.episodes
    : (bkpMegaplayRes.ok && Array.isArray(bkpMegaplayRes.data?.episodes) ? bkpMegaplayRes.data.episodes : []);
  const malEps: any[] = malEpRes.ok && Array.isArray(malEpRes.data?.data) ? malEpRes.data.data : [];
  const alEps: any[] = alEpRes.ok && Array.isArray(alEpRes.data?.episodes) ? alEpRes.data.episodes : [];

  const malByNum = new Map<number, any>();
  for (const m of malEps) {
    const num = Number(m.malId ?? m.episode ?? m.number);
    if (Number.isFinite(num) && num > 0) malByNum.set(num, m);
  }

  const alThumbByNum = new Map<number, { title?: string; thumbnail?: string }>();
  for (const a of [...alEps, ...(Array.isArray(gqlEpRes?.Media?.streamingEpisodes) ? gqlEpRes.Media.streamingEpisodes : [])]) {
    const match = String(a?.title || '').match(/(?:Episode|Ep\.?)\s*(\d+)/i);
    if (match && match[1]) {
      const num = Number(match[1]);
      if (Number.isFinite(num) && num > 0 && !alThumbByNum.has(num)) {
        const cleanTitle = String(a.title).replace(/^Episode\s*\d+\s*[-–:]\s*/i, '').trim();
        alThumbByNum.set(num, { title: cleanTitle || a.title, thumbnail: a.thumbnail });
      }
    }
  }

  if (megaplayEps.length > 0) {
    return megaplayEps.map((ep: any, idx: number) => {
      const num = Number(ep.num ?? ep.number ?? idx + 1);
      const malInfo = malByNum.get(num);
      const alInfo = alThumbByNum.get(num);
      return {
        id: ep.id || `${alId || malId}-ep-${num}`,
        number: num,
        episodeNumber: num,
        title: malInfo?.title || alInfo?.title || ep.title || `Episode ${num}`,
        thumbnail: alInfo?.thumbnail || '',
        aired: malInfo?.aired || undefined,
        filler: Boolean(malInfo?.filler),
        recap: Boolean(malInfo?.recap),
      };
    });
  }

  if (malEps.length > 0) {
    return malEps.map((m: any, idx: number) => {
      const num = Number(m.malId || idx + 1);
      const alInfo = alThumbByNum.get(num);
      return {
        id: `${alId || malId}-ep-${num}`,
        number: num,
        episodeNumber: num,
        title: m.title || alInfo?.title || `Episode ${num}`,
        thumbnail: alInfo?.thumbnail || '',
        aired: m.aired || undefined,
        filler: Boolean(m.filler),
        recap: Boolean(m.recap),
      };
    });
  }

  // Fallback for ALL AniList anime whose episodes haven't been scraped individually: build from AniList episode count / nextAiringEpisode
  const gqlEpCount = Number(gqlEpRes?.Media?.episodes) || 0;
  const nextAiring = Number(gqlEpRes?.Media?.nextAiringEpisode?.episode) || 0;
  const knownCount = gqlEpCount || (nextAiring > 1 ? nextAiring - 1 : 0) || Number(resolved.episodeCount) || 0;
  if (knownCount > 0) {
    const capped = Math.min(2000, knownCount);
    return Array.from({ length: capped }, (_, idx) => {
      const num = idx + 1;
      const alInfo = alThumbByNum.get(num);
      return {
        id: `${alId || malId}-ep-${num}`,
        number: num,
        episodeNumber: num,
        title: alInfo?.title || `Episode ${num}`,
        thumbnail: alInfo?.thumbnail || '',
      };
    });
  }

  return [];
}

// Dynamic zero-drop language-isolated + Embed server model (SUB, ENGLISH DUB, HINDI DUB, KOREAN DUB, TAMIL DUB, TELUGU DUB, etc., + EMBED)
export interface CategorizedServerItem {
  id: string;
  name: string;
  category: string;
  provider: string;
  railwaySource?: 'anikoto' | 'megaplay' | 'desidub' | 'zokoanime' | 'watchanimeworld' | 'animeheaven' | 'external' | 'emnex' | 'renime';
  railwayServerName?: string;
  type: 'sub' | 'dub';
  lang: string;
  playbackType: 'hls' | 'iframe' | 'mp4';
  isAv?: boolean;
  status: 'active' | 'ready' | 'loading' | 'error';
  tag?: string;
  embedUrl?: string | null;
  streamUrl?: string | null;
  rawHlsUrl?: string | null;
  audioLanguages?: string[];
  downloadUrl?: string | null;
  downloads?: ServerDownloadLink[];
}

function cleanAnikotoServerName(rawName: string): string {
  return String(rawName || 'Server')
    .replace(/\s*\((sub|dub)\)\s*/gi, '')
    .trim();
}

function extractSafeHttpUrl(val: any): string | null {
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

function extractDownloadsFromObject(payload: any): ServerDownloadLink[] {
  const results: ServerDownloadLink[] = [];
  const seen = new Set<string>();
  const add = (label: string, rawUrl: any, quality?: string) => {
    const clean = extractSafeHttpUrl(rawUrl);
    if (!clean || seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    results.push({ label: label || 'Download', url: clean, quality });
  };
  const walk = (node: any, keyHint: string = '', depth: number = 0) => {
    if (!node || depth > 5) return;
    if (typeof node === 'string') {
      if (keyHint.toLowerCase().includes('download')) add('Download', node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, keyHint, depth + 1);
      return;
    }
    if (typeof node === 'object') {
      if (node.downloadUrl) add(String(node.downloadLabel || node.label || node.name || 'Download'), node.downloadUrl, node.quality);
      if (node.download_url) add(String(node.downloadLabel || node.label || node.name || 'Download'), node.download_url, node.quality);
      if (typeof node.download === 'string') add(String(node.label || node.name || 'Download'), node.download, node.quality);
      if (typeof node.url === 'string' && keyHint.toLowerCase().includes('download')) {
        add(String(node.label || node.name || node.quality || 'Download'), node.url, node.quality);
      }
      for (const [k, v] of Object.entries(node)) {
        const kLow = k.toLowerCase();
        if (kLow === 'download' || kLow === 'downloads' || kLow === 'downloadlinks' || kLow === 'links') {
          walk(v, 'download', depth + 1);
        }
      }
    }
  };
  walk(payload);
  return results;
}

function collectNestedServerItems(
  node: any,
  hintSource?: string,
  hintCategory?: CategorizedServerItem['category'],
  depth: number = 0
): Array<{ raw: any; source?: string; category?: CategorizedServerItem['category'] }> {
  const out: Array<{ raw: any; source?: string; category?: CategorizedServerItem['category'] }> = [];
  if (!node || depth > 6) return out;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (typeof item === 'string') {
        const url = extractSafeHttpUrl(item);
        if (url || item.trim()) {
          out.push({
            raw: url ? { name: hintCategory === 'embed' ? 'Embed Server' : 'Server', url, embedUrl: hintCategory === 'embed' ? url : undefined } : { name: item.trim() },
            source: hintSource,
            category: hintCategory,
          });
        }
      } else {
        out.push(...collectNestedServerItems(item, hintSource, hintCategory, depth + 1));
      }
    }
    return out;
  }
  if (typeof node !== 'object') return out;

  const looksLikeServer =
    typeof node.name === 'string' ||
    typeof node.serverName === 'string' ||
    typeof node.server === 'string' ||
    typeof node.sourceId === 'string' ||
    typeof node.embedUrl === 'string' ||
    typeof node.streamUrl === 'string' ||
    typeof node.m3u8 === 'string' ||
    typeof node.hlsProxyUrl === 'string';

  if (looksLikeServer) {
    out.push({ raw: node, source: hintSource, category: hintCategory });
  }

  const containerKeyRe = /^(servers|hls|sources|streams|availableservers|links|data|results|mirrors|categories|bycategory)$/i;
  const embedKeyRe = /^(embed|embeds|iframe|iframes)$/i;

  for (const [k, v] of Object.entries(node)) {
    if (!v || typeof v !== 'object') continue;
    if (embedKeyRe.test(k)) {
      out.push(...collectNestedServerItems(v, hintSource, 'embed', depth + 1));
      continue;
    }
    if (containerKeyRe.test(k)) {
      out.push(...collectNestedServerItems(v, hintSource, hintCategory, depth + 1));
      continue;
    }
    const tokenSpec = getSpecForToken(k);
    if (tokenSpec || /dub$/i.test(k)) {
      const cat = tokenSpec ? tokenSpec.category : getSpecForLangOrCategory(k).category;
      out.push(...collectNestedServerItems(v, hintSource, cat, depth + 1));
    }
  }
  return out;
}

function pushUniqueCategorizedServer(
  list: CategorizedServerItem[],
  item: CategorizedServerItem
): void {
  const cleanName = sanitizeAnivexaServerLabel(item.name, item.railwaySource || item.provider);
  const sanitizedItem: CategorizedServerItem = {
    ...item,
    name: cleanName,
  };
  if (
    sanitizedItem.railwaySource === 'external' &&
    !sanitizedItem.streamUrl &&
    !sanitizedItem.embedUrl &&
    !sanitizedItem.provider.startsWith('anivexa:') &&
    !sanitizedItem.provider.startsWith('emnex:')
  ) {
    return;
  }
  // Deduplicate ONLY true exact duplicates (same category, name, playbackType, provider, and url)
  const normName = sanitizedItem.name.trim().toLowerCase();
  const normUrl = String(sanitizedItem.streamUrl || sanitizedItem.embedUrl || '').trim().toLowerCase();
  const isDup = list.some(
    (existing) =>
      existing.category === sanitizedItem.category &&
      existing.playbackType === sanitizedItem.playbackType &&
      existing.name.trim().toLowerCase() === normName &&
      existing.provider.trim().toLowerCase() === sanitizedItem.provider.trim().toLowerCase() &&
      String(existing.streamUrl || existing.embedUrl || '').trim().toLowerCase() === normUrl
  );
  if (!isDup) {
    list.push(sanitizedItem);
  }
}

async function fetchLocalDesidubServersFallback(
  titleCandidates: string[],
  ep: number
): Promise<Array<{ name: string; sourceId: string; type: 'sub' | 'dub' | 'raw' }>> {
  if (isDesidubInCooldown()) return [];
  for (const cand of titleCandidates) {
    if (!cand || cand === 'Anime Stream' || isDesidubInCooldown()) continue;
    try {
      const slug = await findDesidubSlug(cand);
      if (!slug || isDesidubInCooldown()) continue;
      const eps = await getDesidubEpisodes(slug);
      const matchEp = eps.find((e) => Number(e.num) === ep);
      if (!matchEp || isDesidubInCooldown()) continue;
      const servers = await getDesidubServers(matchEp.id);
      if (servers.length > 0) return servers;
    } catch {
      // Try next title candidate
    }
  }
  return [];
}

async function fetchLocalAnikotoServersFallback(
  titleCandidates: string[],
  ep: number
): Promise<AnikotoServer[]> {
  const uniqueTitles = Array.from(
    new Set(titleCandidates.map((t) => String(t || '').trim()).filter((t) => t && t !== 'Anime Stream' && t.length >= 3))
  ).slice(0, 3);
  if (uniqueTitles.length === 0) return [];

  const cacheKey = `local_anikoto_srvs:${uniqueTitles[0].toLowerCase()}:${ep}`;
  const cached = getCache<AnikotoServer[]>(cacheKey);
  if (cached !== null) return cached;

  try {
    // Search top title candidates in parallel for fast slug resolution
    const slugHits = await Promise.all(
      uniqueTitles.map((t) =>
        Promise.race([
          findAnikotoSlug(t).catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
        ])
      )
    );
    const slug = slugHits.find((s): s is string => Boolean(s));
    if (!slug) {
      setCache(cacheKey, [], 180);
      return [];
    }
    const eps = await Promise.race([
      getAnikotoEpisodes(slug).catch(() => []),
      new Promise<[]>((resolve) => setTimeout(() => resolve([]), 4000)),
    ]);
    const matchEp = eps.find((e) => Number(e.num) === ep);
    if (!matchEp) {
      setCache(cacheKey, [], 180);
      return [];
    }
    const servers = await Promise.race([
      getAnikotoServers(matchEp.id).catch(() => []),
      new Promise<AnikotoServer[]>((resolve) => setTimeout(() => resolve([]), 4000)),
    ]);
    if (servers.length > 0) {
      setCache(cacheKey, servers, 240);
    } else {
      setCache(cacheKey, [], 120);
    }
    return servers;
  } catch {
    return [];
  }
}

async function fetchLocalZokoAnimeData(
  alId: number | null,
  malId: number | null,
  ep: number,
  type: 'sub' | 'dub'
) {
  const keysToTry: string[] = [];
  if (malId) keysToTry.push(`mal::${malId}::${ep}::${type}`);
  if (alId) keysToTry.push(`anilist::${alId}::${ep}::${type}`);
  if (keysToTry.length === 0) return null;

  for (const key of keysToTry) {
    try {
      const stream = await getZokoAnimeStream(key);
      if (stream && stream.m3u8) {
        return {
          anilistId: alId || undefined,
          malId: malId || undefined,
          episode: ep,
          m3u8: stream.m3u8,
          embedUrl: stream.embedUrl,
          downloadUrl: stream.downloadUrl || undefined,
          subtitles: stream.subtitles.map((s) => ({
            url: s.src,
            lang: s.label || s.lang || 'Unknown',
            default: s.default,
          })),
          skip: stream.skip,
        };
      }
    } catch {
      // try next id type
    }
  }
  return null;
}

function storeLocalAnikotoServersMap(
  alId: number | null,
  malId: number | null,
  ep: number,
  servers: AnikotoServer[]
) {
  const idPart = `${alId || ''}:${malId || ''}`;
  for (const srv of servers) {
    if (srv.type !== 'sub' && srv.type !== 'dub') continue;
    const cleanName = cleanAnikotoServerName(srv.name).toLowerCase();
    const key = `anikoto_src:${idPart}:${ep}:${srv.type}:${cleanName}`;
    setCache(key, srv.sourceId, 300);
    const listKey = `anikoto_list:${idPart}:${ep}:${srv.type}`;
    const existing = getCache<AnikotoServer[]>(listKey) || [];
    if (!existing.some((e) => e.sourceId === srv.sourceId)) {
      setCache(listKey, [...existing, srv], 300);
    }
  }
}

async function fetchTitleAliasesAndFormat(alId: number | null, malId: number | null, fallbackTitle: string): Promise<{
  titles: string[];
  isMovie: boolean;
}> {
  const safeFallback = isPlaceholderTitleHint(fallbackTitle) ? '' : fallbackTitle.trim();
  const cacheKey = `title_aliases_v2:${alId || ''}:${malId || ''}:${safeFallback.toLowerCase()}`;
  const cached = getCache<{ titles: string[]; isMovie: boolean }>(cacheKey);
  if (cached) return cached;

  const titles: string[] = [];
  if (safeFallback) titles.push(safeFallback);
  let isMovie = false;

  if (alId || malId) {
    const gql = await aniListGraphQL<any>(
      alId
        ? `query ($id: Int) { Media(id: $id, type: ANIME) { format title { english romaji } synonyms } }`
        : `query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { format title { english romaji } synonyms } }`,
      alId ? { id: alId } : { idMal: malId },
      { ttlSec: 3600, timeoutMs: 4000 }
    );
    const m = gql?.Media;
    if (m) {
      if (m.format === 'MOVIE') isMovie = true;
      for (const t of [m.title?.english, m.title?.romaji, ...(Array.isArray(m.synonyms) ? m.synonyms : [])]) {
        if (typeof t === 'string' && t.trim() && !isPlaceholderTitleHint(t) && !titles.includes(t.trim())) {
          titles.push(t.trim());
        }
      }
    }
  }

  const res = { titles, isMovie };
  if (titles.length > 0) setCache(cacheKey, res, 1800);
  return res;
}

const categorizedInFlight = new Map<string, Promise<any>>();

function applyActiveTypeToCategorizedPayload(basePayload: any, activeType: 'sub' | 'dub') {
  const cats = basePayload.categories || { sub: [], englishDub: [], hindiDub: [], koreanDub: [], embed: [] };
  return {
    ...basePayload,
    activeType,
    categories: {
      ...cats,
      hls:
        activeType === 'sub'
          ? (cats.sub || []).filter((s: CategorizedServerItem) => s.playbackType !== 'iframe')
          : (cats.englishDub || []).filter((s: CategorizedServerItem) => s.playbackType !== 'iframe'),
    },
  };
}

export async function aniVaultGetCategorizedServers(params: {
  id?: string;
  title?: string;
  ep: number;
  type: 'sub' | 'dub';
  malId?: number;
  anilistId?: number;
}) {
  const ep = Math.max(1, Number(params.ep) || 1);
  const activeType: 'sub' | 'dub' = params.type === 'dub' ? 'dub' : 'sub';
  const cleanCallerTitle = isPlaceholderTitleHint(params.title) ? '' : String(params.title || '').trim();

  const hintAlId = params.anilistId && Number.isFinite(params.anilistId) ? Number(params.anilistId) : (params.id && /^\d+$/.test(String(params.id)) ? Number(params.id) : null);
  const hintMalId = params.malId && Number.isFinite(params.malId) ? Number(params.malId) : null;

  // Overlap ID resolution with title aliases lookup when numeric ID hints exist
  const [resolved, preAliases] = await Promise.all([
    resolveAnimeIdentifiers({
      id: params.id,
      title: cleanCallerTitle,
      malId: params.malId,
      anilistId: params.anilistId,
    }),
    hintAlId || hintMalId
      ? fetchTitleAliasesAndFormat(hintAlId, hintMalId, cleanCallerTitle)
      : Promise.resolve(null),
  ]);

  const alId = resolved?.anilistId ?? params.anilistId ?? null;
  const malId = resolved?.malId ?? params.malId ?? null;
  const animeTitle =
    (!isPlaceholderTitleHint(resolved?.title) ? resolved?.title : null) ||
    cleanCallerTitle ||
    preAliases?.titles?.[0] ||
    '';

  const catCacheKey = `cat_srv_v7:${alId || ''}:${malId || ''}:${!alId && !malId ? String(params.id || '').trim().toLowerCase() : ''}:${ep}:${animeTitle.toLowerCase().trim()}`;
  const cachedCat = getCache<any>(catCacheKey);
  if (cachedCat) {
    return applyActiveTypeToCategorizedPayload(cachedCat, activeType);
  }

  const existingInFlight = categorizedInFlight.get(catCacheKey);
  if (existingInFlight) {
    const res = await existingInFlight;
    return applyActiveTypeToCategorizedPayload(res, activeType);
  }

  const buildPromise = (async () => {
    const aliasResult =
      preAliases && (alId === hintAlId || malId === hintMalId) && preAliases.titles.length > 0
        ? preAliases
        : await fetchTitleAliasesAndFormat(alId, malId, animeTitle);

    const wawTitleCandidates = Array.from(
      new Set([animeTitle, resolved?.romajiTitle || '', ...aliasResult.titles].filter((t) => t && !isPlaceholderTitleHint(t)))
    );
    const isMovie = aliasResult.isMovie;

    const idParam = alId ? `anilistId=${alId}` : (malId ? `malId=${malId}` : '');

    // Probe ALL live healthy sources + Vercel backup + Emnex + AniKoto + WAW + DesiDub + Anivexa additively in parallel (keep animeheaven excluded due to placeholder MP4s):
    const megaplayTask = (async () => {
      const [rwSub, rwDub, bkpSub, bkpDub, localSubAvail, localDubAvail] = await Promise.all([
        idParam
          ? railwayFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=sub&source=megaplay`, { ttlSec: 180, timeoutMs: 4200 })
          : Promise.resolve({ ok: false, status: 0, data: null }),
        idParam
          ? railwayFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=dub&source=megaplay`, { ttlSec: 180, timeoutMs: 4200 })
          : Promise.resolve({ ok: false, status: 0, data: null }),
        idParam
          ? backupAniVaultFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=sub&source=megaplay`, { ttlSec: 180, timeoutMs: 4000 })
          : Promise.resolve({ ok: false, status: 0, data: null }),
        idParam
          ? backupAniVaultFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=dub&source=megaplay`, { ttlSec: 180, timeoutMs: 4000 })
          : Promise.resolve({ ok: false, status: 0, data: null }),
        alId || malId ? checkMegaPlayAvailability(malId, alId, ep, 'sub').catch(() => false) : Promise.resolve(false),
        alId || malId ? checkMegaPlayAvailability(malId, alId, ep, 'dub').catch(() => false) : Promise.resolve(false),
      ]);
      return { rwSub, rwDub, bkpSub, bkpDub, localSubAvail, localDubAvail };
    })();

    const anikotoTask = (async () => {
      if (!idParam) return { subEntries: [] as any[], dubEntries: [] as any[] };
      const [rwSub, rwDub, bkpSub, bkpDub] = await Promise.all([
        railwayFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=sub&source=anikoto`, { ttlSec: 180, timeoutMs: 4500 }),
        railwayFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=dub&source=anikoto`, { ttlSec: 180, timeoutMs: 4500 }),
        backupAniVaultFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=sub&source=anikoto`, { ttlSec: 180, timeoutMs: 4200 }),
        backupAniVaultFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=dub&source=anikoto`, { ttlSec: 180, timeoutMs: 4200 }),
      ]);
      const subEntries = [
        ...(rwSub.ok && rwSub.data && verifyUpstreamPayload(rwSub.data, { alId, malId, ep })
          ? collectNestedServerItems(rwSub.data, 'anikoto', 'sub')
          : []),
        ...(bkpSub.ok && bkpSub.data && verifyUpstreamPayload(bkpSub.data, { alId, malId, ep })
          ? collectNestedServerItems(bkpSub.data, 'anikoto', 'sub')
          : []),
      ].filter((e) => !e.category || e.category === 'sub');
      const dubEntries = [
        ...(rwDub.ok && rwDub.data && verifyUpstreamPayload(rwDub.data, { alId, malId, ep })
          ? collectNestedServerItems(rwDub.data, 'anikoto', 'englishDub')
          : []),
        ...(bkpDub.ok && bkpDub.data && verifyUpstreamPayload(bkpDub.data, { alId, malId, ep })
          ? collectNestedServerItems(bkpDub.data, 'anikoto', 'englishDub')
          : []),
      ].filter((e) => !e.category || e.category === 'englishDub');
      return { subEntries, dubEntries };
    })();

    const emnexTask = (async () => {
      if (!alId) return [] as Array<{ provider: string; type: 'sub' | 'dub' }>;
      try {
        const list = await Promise.race([
          emnexGetServers(alId, ep),
          new Promise<any[]>((resolve) => setTimeout(() => resolve([]), 4200)),
        ]);
        return Array.isArray(list) ? list : [];
      } catch {
        return [];
      }
    })();

    const zokoTask = (async () => {
      const [rwSub, rwDub, bkpSub, bkpDub] = await Promise.all([
        idParam
          ? railwayFetchJson<any>(`/api/watch?${idParam}&ep=${ep}&type=sub&source=zokoanime`, { ttlSec: 300, timeoutMs: 4500 })
          : Promise.resolve({ ok: false, status: 0, data: null }),
        idParam
          ? railwayFetchJson<any>(`/api/watch?${idParam}&ep=${ep}&type=dub&source=zokoanime`, { ttlSec: 300, timeoutMs: 4500 })
          : Promise.resolve({ ok: false, status: 0, data: null }),
        idParam
          ? backupAniVaultFetchJson<any>(`/api/watch?${idParam}&ep=${ep}&type=sub&source=zokoanime`, { ttlSec: 300, timeoutMs: 4000 })
          : Promise.resolve({ ok: false, status: 0, data: null }),
        idParam
          ? backupAniVaultFetchJson<any>(`/api/watch?${idParam}&ep=${ep}&type=dub&source=zokoanime`, { ttlSec: 300, timeoutMs: 4000 })
          : Promise.resolve({ ok: false, status: 0, data: null }),
      ]);

      const rwSubOk = rwSub.ok && rwSub.data && verifyUpstreamPayload(rwSub.data, { alId, malId, ep, titles: wawTitleCandidates, format: isMovie ? 'MOVIE' : resolved?.format }) && (rwSub.data.m3u8 || rwSub.data.hlsProxyUrl || rwSub.data.embedUrl);
      const rwDubOk = rwDub.ok && rwDub.data && verifyUpstreamPayload(rwDub.data, { alId, malId, ep, titles: wawTitleCandidates, format: isMovie ? 'MOVIE' : resolved?.format }) && (rwDub.data.m3u8 || rwDub.data.hlsProxyUrl || rwDub.data.embedUrl);
      const bkpSubOk = bkpSub.ok && bkpSub.data && verifyUpstreamPayload(bkpSub.data, { alId, malId, ep, titles: wawTitleCandidates, format: isMovie ? 'MOVIE' : resolved?.format }) && (bkpSub.data.m3u8 || bkpSub.data.hlsProxyUrl || bkpSub.data.embedUrl);
      const bkpDubOk = bkpDub.ok && bkpDub.data && verifyUpstreamPayload(bkpDub.data, { alId, malId, ep, titles: wawTitleCandidates, format: isMovie ? 'MOVIE' : resolved?.format }) && (bkpDub.data.m3u8 || bkpDub.data.hlsProxyUrl || bkpDub.data.embedUrl);

      const [localSub, localDub] = await Promise.all([
        !rwSubOk && !bkpSubOk && (alId || malId) ? fetchLocalZokoAnimeData(alId, malId, ep, 'sub').catch(() => null) : Promise.resolve(null),
        !rwDubOk && !bkpDubOk && (alId || malId) ? fetchLocalZokoAnimeData(alId, malId, ep, 'dub').catch(() => null) : Promise.resolve(null),
      ]);

      const subList = [
        ...(rwSubOk ? [rwSub.data] : []),
        ...(bkpSubOk ? [bkpSub.data] : []),
        ...(localSub ? [localSub] : []),
      ];
      const dubList = [
        ...(rwDubOk ? [rwDub.data] : []),
        ...(bkpDubOk ? [bkpDub.data] : []),
        ...(localDub ? [localDub] : []),
      ];

      return {
        subList,
        dubList,
      };
    })();

    const desidubTask = (async () => {
      const [rwDesi, bkpDesi] = await Promise.all([
        idParam
          ? railwayFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=all&source=desidub`, {
              ttlSec: 120,
              cache404TtlSec: 120,
              timeoutMs: 4500,
            })
          : Promise.resolve({ ok: false, status: 0, data: null }),
        idParam
          ? backupAniVaultFetchJson<any>(`/api/servers?${idParam}&ep=${ep}&type=all&source=desidub`, {
              ttlSec: 120,
              timeoutMs: 4200,
            })
          : Promise.resolve({ ok: false, status: 0, data: null }),
      ]);

      const rwEntries =
        rwDesi.ok && rwDesi.data && verifyUpstreamPayload(rwDesi.data, { alId, malId, ep })
          ? collectNestedServerItems(rwDesi.data, 'desidub', 'hindiDub')
          : [];
      const bkpEntries =
        bkpDesi.ok && bkpDesi.data && verifyUpstreamPayload(bkpDesi.data, { alId, malId, ep })
          ? collectNestedServerItems(bkpDesi.data, 'desidub', 'hindiDub')
          : [];

      let entries = [...rwEntries, ...bkpEntries];

      if (entries.length === 0 && !isDesidubInCooldown()) {
        const localDesi = await Promise.race([
          fetchLocalDesidubServersFallback(wawTitleCandidates, ep),
          new Promise<Array<{ name: string; sourceId: string; type: 'sub' | 'dub' | 'raw' }>>((resolve) =>
            setTimeout(() => resolve([]), 3800)
          ),
        ]);
        entries = localDesi.map((s) => ({ raw: s, source: 'desidub', category: s.type === 'sub' ? 'sub' : 'hindiDub' }));
      }
      return entries;
    })();

    const [
      megaplayResult,
      anikotoResult,
      emnexServers,
      zokoResult,
      desidubEntries,
      wawSources,
      externalDiscovered,
      anivexaDiscovered,
      renimeDiscovered,
    ] = await Promise.all([
      megaplayTask,
      anikotoTask,
      emnexTask,
      zokoTask,
      desidubTask,
      Promise.race([
        getWatchAnimeWorldEpisodeSources({ titles: wawTitleCandidates, title: animeTitle, isMovie }, ep),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 6500)),
      ]).catch(() => null),
      discoverExternalApiServers({
        id: params.id,
        anilistId: alId,
        malId,
        title: animeTitle,
        titles: wawTitleCandidates,
        ep,
        isMovie,
      }).catch(() => ({ sub: [], englishDub: [], hindiDub: [], koreanDub: [], embed: [], byCategory: {}, dubGroups: [] })),
      Promise.race([
        discoverAnivexaServers({
          anilistId: alId,
          malId,
          title: animeTitle,
          titles: wawTitleCandidates,
          ep,
        }),
        new Promise<{ sub: any[]; englishDub: any[]; hindiDub: any[]; koreanDub: any[]; embed: any[]; byCategory: Record<string, any[]>; dubGroups: any[] }>((resolve) =>
          setTimeout(() => resolve({ sub: [], englishDub: [], hindiDub: [], koreanDub: [], embed: [], byCategory: {}, dubGroups: [] }), 8500)
        ),
      ]).catch(() => ({ sub: [], englishDub: [], hindiDub: [], koreanDub: [], embed: [], byCategory: {}, dubGroups: [] })),
      Promise.race([
        getRenimeEpisodeSources({
          anilistId: alId,
          malId,
          title: animeTitle,
          titles: wawTitleCandidates,
          ep,
          season: 1,
          isMovie,
        }),
        new Promise<{ connected: boolean; items: any[]; hasMultiAudio: boolean }>((resolve) =>
          setTimeout(() => resolve({ connected: false, items: [], hasMultiAudio: false }), 7500)
        ),
      ]).catch(() => ({ connected: false, items: [], hasMultiAudio: false })),
    ]);

    const categoriesMap: Record<string, CategorizedServerItem[]> = {
      sub: [],
      englishDub: [],
      hindiDub: [],
      koreanDub: [],
      multiAudio: [],
      embed: [],
    };
    const addToCategory = (catKey: string, item: CategorizedServerItem) => {
      if (!categoriesMap[catKey]) categoriesMap[catKey] = [];
      pushUniqueCategorizedServer(categoriesMap[catKey], item);
    };

    const ctxCheck = { alId, malId, ep };
    const episodeDownloads: Array<ServerDownloadLink & { type?: string; lang?: string; serverName?: string }> = [];

    const recordDownloads = (
      links: ServerDownloadLink[],
      meta?: { type?: string; lang?: string; serverName?: string }
    ) => {
      for (const lnk of links) {
        const idx = episodeDownloads.findIndex((d) => d.url.toLowerCase() === lnk.url.toLowerCase());
        if (idx === -1) {
          episodeDownloads.push({
            ...lnk,
            type: meta?.type,
            lang: meta?.lang,
            serverName: meta?.serverName || lnk.label,
          });
        } else if (meta) {
          episodeDownloads[idx] = {
            ...episodeDownloads[idx],
            type: episodeDownloads[idx].type || meta.type,
            lang: episodeDownloads[idx].lang || meta.lang,
            serverName: episodeDownloads[idx].serverName || meta.serverName,
          };
        }
      }
    };

    const wawTracks = wawSources?.audioTracks || [];
    const wawAbyss = wawSources?.abyssEmbeds || [];

    // ------------------ 1. MEGAPLAY (SUB & ENGLISH DUB — Railway + Vercel Backup + Local Check) ------------------
    const { rwSub: megaplaySub, rwDub: megaplayDub, bkpSub: bkpMegaplaySub, bkpDub: bkpMegaplayDub, localSubAvail, localDubAvail } = megaplayResult;
    const mpSubEntries = [
      ...(megaplaySub.ok && megaplaySub.data && verifyUpstreamPayload(megaplaySub.data, ctxCheck)
        ? collectNestedServerItems(megaplaySub.data, 'megaplay', 'sub')
        : []),
      ...(bkpMegaplaySub.ok && bkpMegaplaySub.data && verifyUpstreamPayload(bkpMegaplaySub.data, ctxCheck)
        ? collectNestedServerItems(bkpMegaplaySub.data, 'megaplay', 'sub')
        : []),
    ];
    mpSubEntries.forEach(({ raw }, idx) => {
      const rawName = String(raw.name || raw.serverName || 'MegaPlay').replace(/\s*Direct$/i, '').trim() || 'MegaPlay';
      const dls = extractDownloadsFromObject(raw);
      recordDownloads(dls, { type: 'sub', lang: 'japanese', serverName: rawName });
      const idSlug = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      addToCategory('sub', {
        id: idx === 0 ? 'megaplay-sub' : `megaplay-${idSlug}-sub-${idx}`,
        name: rawName,
        category: 'sub',
        provider: 'megaplay',
        railwaySource: 'megaplay',
        railwayServerName: raw.name || rawName,
        type: 'sub',
        lang: 'japanese',
        playbackType: raw.playbackMode === 'iframe' || raw.playbackType === 'iframe' ? 'iframe' : 'hls',
        isAv: true,
        status: 'ready',
        tag: 'HLS',
        embedUrl: extractSafeHttpUrl(raw.embedUrl),
        downloadUrl: dls[0]?.url || extractSafeHttpUrl(raw.downloadUrl),
        downloads: dls.length > 0 ? dls : undefined,
      });
    });
    if (mpSubEntries.length === 0 && localSubAvail) {
      addToCategory('sub', {
        id: 'megaplay-sub',
        name: 'MegaPlay',
        category: 'sub',
        provider: 'megaplay',
        railwaySource: 'megaplay',
        railwayServerName: 'MegaPlay',
        type: 'sub',
        lang: 'japanese',
        playbackType: 'hls',
        isAv: true,
        status: 'ready',
        tag: 'HLS',
      });
    }

    const mpDubEntries = [
      ...(megaplayDub.ok && megaplayDub.data && verifyUpstreamPayload(megaplayDub.data, ctxCheck)
        ? collectNestedServerItems(megaplayDub.data, 'megaplay', 'englishDub')
        : []),
      ...(bkpMegaplayDub.ok && bkpMegaplayDub.data && verifyUpstreamPayload(bkpMegaplayDub.data, ctxCheck)
        ? collectNestedServerItems(bkpMegaplayDub.data, 'megaplay', 'englishDub')
        : []),
    ];
    mpDubEntries.forEach(({ raw }, idx) => {
      const rawName = String(raw.name || raw.serverName || 'MegaPlay').replace(/\s*Direct$/i, '').trim() || 'MegaPlay';
      const dls = extractDownloadsFromObject(raw);
      recordDownloads(dls, { type: 'dub', lang: 'english', serverName: rawName });
      const idSlug = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      addToCategory('englishDub', {
        id: idx === 0 ? 'megaplay-dub' : `megaplay-${idSlug}-dub-${idx}`,
        name: rawName,
        category: 'englishDub',
        provider: 'megaplay',
        railwaySource: 'megaplay',
        railwayServerName: raw.name || rawName,
        type: 'dub',
        lang: 'english',
        playbackType: raw.playbackMode === 'iframe' || raw.playbackType === 'iframe' ? 'iframe' : 'hls',
        isAv: true,
        status: 'ready',
        tag: 'HLS',
        embedUrl: extractSafeHttpUrl(raw.embedUrl),
        downloadUrl: dls[0]?.url || extractSafeHttpUrl(raw.downloadUrl),
        downloads: dls.length > 0 ? dls : undefined,
      });
    });
    if (mpDubEntries.length === 0 && localDubAvail) {
      addToCategory('englishDub', {
        id: 'megaplay-dub',
        name: 'MegaPlay',
        category: 'englishDub',
        provider: 'megaplay',
        railwaySource: 'megaplay',
        railwayServerName: 'MegaPlay',
        type: 'dub',
        lang: 'english',
        playbackType: 'hls',
        isAv: true,
        status: 'ready',
        tag: 'HLS',
      });
    }

    // ------------------ 2. ZOKOANIME (SUB & ENGLISH DUB + EMBED — ADDITIVE ACROSS RAILWAY + BACKUP) ------------------
    for (const zd of zokoResult.subList) {
      const zokoDls = extractDownloadsFromObject(zd);
      const zokoDlUrl = zokoDls[0]?.url || extractSafeHttpUrl(zd.downloadUrl);
      const zokoEmbedUrl = extractSafeHttpUrl(zd.embedUrl);
      recordDownloads(zokoDls, { type: 'sub', lang: 'japanese', serverName: 'ZokoAnime' });
      if (zd.m3u8 || zd.hlsProxyUrl) {
        addToCategory('sub', {
          id: 'zokoanime-sub',
          name: 'ZokoAnime',
          category: 'sub',
          provider: 'zokoanime:japanese',
          railwaySource: 'zokoanime',
          railwayServerName: 'ZokoAnime',
          type: 'sub',
          lang: 'japanese',
          playbackType: 'hls',
          isAv: true,
          status: 'ready',
          tag: 'HLS',
          embedUrl: zokoEmbedUrl,
          downloadUrl: zokoDlUrl,
          downloads: zokoDls.length > 0 ? zokoDls : undefined,
        });
      }
      if (Array.isArray(zd.availableServers)) {
        zd.availableServers.forEach((srvEntry: any, idx: number) => {
          const sName = String(typeof srvEntry === 'string' ? srvEntry : (srvEntry?.name || srvEntry?.serverName || '')).trim();
          if (!sName || sName.toLowerCase() === 'zokoanime' || isPlaceholderTitleHint(sName)) return;
          const slug = sName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
          const itemEmbed = extractSafeHttpUrl(srvEntry?.embedUrl) || zokoEmbedUrl;
          const itemDls = typeof srvEntry === 'object' ? extractDownloadsFromObject(srvEntry) : zokoDls;
          addToCategory('sub', {
            id: `zokoanime-${slug}-sub-${idx}`,
            name: sName,
            category: 'sub',
            provider: `zokoanime:${sName}:japanese`,
            railwaySource: 'zokoanime',
            railwayServerName: sName,
            type: 'sub',
            lang: 'japanese',
            playbackType: 'hls',
            isAv: true,
            status: 'ready',
            tag: 'HLS',
            embedUrl: itemEmbed,
            downloadUrl: itemDls[0]?.url || zokoDlUrl,
            downloads: itemDls.length > 0 ? itemDls : undefined,
          });
        });
      }
      if (zokoEmbedUrl) {
        addToCategory('embed', {
          id: 'zokoanime-embed-sub',
          name: 'ZokoAnime Embed',
          category: 'embed',
          provider: 'zokoanime:embed:japanese',
          railwaySource: 'zokoanime',
          railwayServerName: 'ZokoAnime Embed',
          type: 'sub',
          lang: 'japanese',
          playbackType: 'iframe',
          isAv: false,
          status: 'ready',
          tag: 'Embed',
          embedUrl: zokoEmbedUrl,
          streamUrl: zokoEmbedUrl,
          downloadUrl: zokoDlUrl,
          downloads: zokoDls.length > 0 ? zokoDls : undefined,
        });
      }
    }

    for (const zd of zokoResult.dubList) {
      const zokoDls = extractDownloadsFromObject(zd);
      const zokoDlUrl = zokoDls[0]?.url || extractSafeHttpUrl(zd.downloadUrl);
      const zokoEmbedUrl = extractSafeHttpUrl(zd.embedUrl);
      recordDownloads(zokoDls, { type: 'dub', lang: 'english', serverName: 'ZokoAnime' });
      if (zd.m3u8 || zd.hlsProxyUrl) {
        addToCategory('englishDub', {
          id: 'zokoanime-dub',
          name: 'ZokoAnime',
          category: 'englishDub',
          provider: 'zokoanime:english',
          railwaySource: 'zokoanime',
          railwayServerName: 'ZokoAnime',
          type: 'dub',
          lang: 'english',
          playbackType: 'hls',
          isAv: true,
          status: 'ready',
          tag: 'HLS',
          embedUrl: zokoEmbedUrl,
          downloadUrl: zokoDlUrl,
          downloads: zokoDls.length > 0 ? zokoDls : undefined,
        });
      }
      if (Array.isArray(zd.availableServers)) {
        zd.availableServers.forEach((srvEntry: any, idx: number) => {
          const sName = String(typeof srvEntry === 'string' ? srvEntry : (srvEntry?.name || srvEntry?.serverName || '')).trim();
          if (!sName || sName.toLowerCase() === 'zokoanime' || isPlaceholderTitleHint(sName)) return;
          const slug = sName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
          const itemEmbed = extractSafeHttpUrl(srvEntry?.embedUrl) || zokoEmbedUrl;
          const itemDls = typeof srvEntry === 'object' ? extractDownloadsFromObject(srvEntry) : zokoDls;
          addToCategory('englishDub', {
            id: `zokoanime-${slug}-dub-${idx}`,
            name: sName,
            category: 'englishDub',
            provider: `zokoanime:${sName}:english`,
            railwaySource: 'zokoanime',
            railwayServerName: sName,
            type: 'dub',
            lang: 'english',
            playbackType: 'hls',
            isAv: true,
            status: 'ready',
            tag: 'HLS',
            embedUrl: itemEmbed,
            downloadUrl: itemDls[0]?.url || zokoDlUrl,
            downloads: itemDls.length > 0 ? itemDls : undefined,
          });
        });
      }
      if (zokoEmbedUrl) {
        addToCategory('embed', {
          id: 'zokoanime-embed-dub',
          name: 'ZokoAnime Embed',
          category: 'embed',
          provider: 'zokoanime:embed:english',
          railwaySource: 'zokoanime',
          railwayServerName: 'ZokoAnime Embed',
          type: 'dub',
          lang: 'english',
          playbackType: 'iframe',
          isAv: false,
          status: 'ready',
          tag: 'Embed',
          embedUrl: zokoEmbedUrl,
          streamUrl: zokoEmbedUrl,
          downloadUrl: zokoDlUrl,
          downloads: zokoDls.length > 0 ? zokoDls : undefined,
        });
      }
    }

    // ------------------ 3. WATCHANIMEWORLD (ALL AUDIO TRACKS, MULTI-AUDIO HLS & ABYSS EMBEDS) ------------------
    if (wawSources?.masterM3u8Url) {
      if (wawTracks.length > 0) {
        for (const track of wawTracks) {
          const spec = getSpecForLangOrCategory(track.lang);
          addToCategory(spec.category, {
            id: `zephyrix-${spec.lang}`,
            name: `Zephyrix (${spec.shortLabel})`,
            category: spec.category,
            provider: `zephyrix:${spec.lang}`,
            railwaySource: 'watchanimeworld',
            railwayServerName: `Zephyrix ${spec.shortLabel}`,
            type: spec.type,
            lang: spec.lang,
            playbackType: 'hls',
            isAv: true,
            status: 'ready',
            tag: '1080p HLS',
            embedUrl: extractSafeHttpUrl(wawSources.zephyrixEmbedUrl),
          });
        }
        if (wawTracks.length > 1) {
          const multiLangs = Array.from(new Set(wawTracks.map((t) => getSpecForLangOrCategory(t.lang).lang)));
          addToCategory('multiAudio', {
            id: 'zephyrix-multi',
            name: `Zephyrix Multi-Audio (${multiLangs.length} Tracks)`,
            category: 'multiAudio',
            provider: 'zephyrix:multi',
            railwaySource: 'watchanimeworld',
            railwayServerName: 'Zephyrix Multi-Audio',
            type: 'dub',
            lang: 'multi',
            playbackType: 'hls',
            isAv: true,
            status: 'ready',
            tag: `1080p Multi (${wawTracks.map((t) => t.name).join('/')})`,
            embedUrl: extractSafeHttpUrl(wawSources.zephyrixEmbedUrl),
          });
        }
      } else {
        addToCategory('hindiDub', {
          id: 'zephyrix-hindi',
          name: 'Zephyrix (Hindi)',
          category: 'hindiDub',
          provider: 'zephyrix:hindi',
          railwaySource: 'watchanimeworld',
          railwayServerName: 'Zephyrix Hindi',
          type: 'dub',
          lang: 'hindi',
          playbackType: 'hls',
          isAv: true,
          status: 'ready',
          tag: '1080p HLS',
          embedUrl: extractSafeHttpUrl(wawSources.zephyrixEmbedUrl),
        });
      }
    }

    for (const abyss of wawAbyss) {
      const spec = getSpecForLangOrCategory(abyss.lang);
      const embedUrlSafe = extractSafeHttpUrl(abyss.embedUrl);
      if (!embedUrlSafe) continue;
      const abyssItem: CategorizedServerItem = {
        id: `abyss-${spec.lang}`,
        name: `Abyss (${spec.shortLabel})`,
        category: spec.category,
        provider: `abyss:${spec.lang}`,
        railwaySource: 'watchanimeworld',
        railwayServerName: `Abyss ${spec.shortLabel}`,
        type: spec.type,
        lang: spec.lang,
        playbackType: 'iframe',
        isAv: false,
        status: 'ready',
        tag: 'Embed',
        embedUrl: embedUrlSafe,
        streamUrl: embedUrlSafe,
      };
      addToCategory(spec.category, abyssItem);
      addToCategory('embed', { ...abyssItem, id: `embed-abyss-${spec.lang}`, category: 'embed' });
    }

    // ------------------ 4. DESIDUB SERVERS (SUB + HINDI + TAMIL + TELUGU + ALL REGIONAL LANGUAGES) ------------------
    for (const { raw } of desidubEntries) {
      const sName = String(raw.name || raw.serverName || raw.server || '').trim();
      if (!sName || isPlaceholderAnivexaName(sName)) continue;
      const lowerName = sName.toLowerCase();
      const rawType = String(raw.type || '').toLowerCase();
      const detectedDesi = detectLanguageFromSignals(
        {
          name: sName,
          lang: raw.lang || raw.language || raw.languageCode,
          dub: raw.dub,
          audio: raw.audio,
          category: raw.category,
          type: raw.type,
        },
        { hintCategory: rawType === 'sub' ? 'sub' : 'hindiDub', defaultType: rawType === 'sub' ? 'sub' : 'dub' }
      );

      const dls = extractDownloadsFromObject(raw);
      recordDownloads(dls, { type: detectedDesi.type, lang: detectedDesi.lang, serverName: sName });
      const directUrl = extractSafeHttpUrl(raw.embedUrl || raw.streamUrl || (typeof raw.sourceId === 'string' && raw.sourceId.startsWith('http') ? raw.sourceId : null));
      const isEmbedHost =
        lowerName.includes('babastream') ||
        lowerName.includes('abyss') ||
        lowerName.includes('filemoon') ||
        lowerName.includes('playerx') ||
        lowerName.includes('cloud') ||
        raw.playbackType === 'iframe';

      const desidubItem: CategorizedServerItem = {
        id: `desidub-${detectedDesi.lang}-${lowerName.replace(/[^a-z0-9]+/g, '-')}`,
        name: sName,
        category: detectedDesi.category,
        provider: `desidub:${sName}`,
        railwaySource: 'desidub',
        railwayServerName: sName,
        type: detectedDesi.type,
        lang: detectedDesi.lang,
        playbackType: isEmbedHost && !lowerName.includes('vmoly') && !lowerName.includes('ruby') && !lowerName.includes('mirror') ? 'iframe' : 'hls',
        isAv: true,
        status: 'ready',
        tag: isEmbedHost ? 'Embed' : `DesiDub (${detectedDesi.shortLabel})`,
        embedUrl: directUrl,
        streamUrl: directUrl,
        downloadUrl: dls[0]?.url || extractSafeHttpUrl(raw.downloadUrl),
        downloads: dls.length > 0 ? dls : undefined,
      };
      addToCategory(detectedDesi.category, desidubItem);

      if (lowerName.includes('babastream') || (isEmbedHost && directUrl)) {
        addToCategory('embed', {
          ...desidubItem,
          id: `embed-${desidubItem.id}`,
          category: 'embed',
          playbackType: 'iframe',
          tag: 'Embed',
        });
      }
    }

    // ------------------ 4b. EMNEXANIME API (HD-1 / HD-2 SUB & ENGLISH DUB) ------------------
    for (const emSrv of emnexServers) {
      const provName = String(emSrv?.provider || '').trim();
      if (!provName || isPlaceholderAnivexaName(provName)) continue;
      const t: 'sub' | 'dub' = emSrv?.type === 'dub' ? 'dub' : 'sub';
      const cat = t === 'dub' ? 'englishDub' : 'sub';
      const lang = t === 'dub' ? 'english' : 'japanese';
      const slug = provName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      addToCategory(cat, {
        id: `emnex-${slug}-${t}`,
        name: `Emnex ${provName}`,
        category: cat,
        provider: `emnex:${provName}`,
        railwaySource: 'emnex',
        railwayServerName: provName,
        type: t,
        lang,
        playbackType: 'hls',
        isAv: true,
        status: 'ready',
        tag: 'Emnex HLS',
      });
    }

    // ------------------ 4c. ANIKOTO (HD-2 / VIDPLAY / VIDSTREAM / KIWI STREAM — SUB & ENGLISH DUB) ------------------
    const addAnikotoGroup = (entries: Array<{ raw: any }>, t: 'sub' | 'dub') => {
      const cat = t === 'dub' ? 'englishDub' : 'sub';
      const lang = t === 'dub' ? 'english' : 'japanese';
      entries.forEach(({ raw }, idx) => {
        const rawSrv = cleanAnikotoServerName(String(raw?.name || raw?.serverName || raw?.server || '')).trim();
        if (!rawSrv || isPlaceholderAnivexaName(rawSrv)) return;
        const lower = rawSrv.toLowerCase();
        if (lower.includes('animeheaven') || lower.includes('gdmirror') || lower.includes('anihq') || lower.includes('kiwi')) return;
        const displayName = /^hd-\d+$/i.test(rawSrv) ? `${rawSrv} (AniKoto)` : rawSrv;
        const slug = rawSrv.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const dls = extractDownloadsFromObject(raw);
        recordDownloads(dls, { type: t, lang, serverName: displayName });
        addToCategory(cat, {
          id: `anikoto-${slug}-${t}${idx > 0 ? '' : ''}`,
          name: displayName,
          category: cat,
          provider: `anikoto:${rawSrv}`,
          railwaySource: 'anikoto',
          railwayServerName: rawSrv,
          type: t,
          lang,
          playbackType: 'hls',
          isAv: true,
          status: 'ready',
          tag: 'AniKoto HLS',
          embedUrl: extractSafeHttpUrl(raw?.embedUrl),
          downloadUrl: dls[0]?.url || extractSafeHttpUrl(raw?.downloadUrl),
          downloads: dls.length > 0 ? dls : undefined,
        });
      });
    };
    addAnikotoGroup(anikotoResult.subEntries, 'sub');
    addAnikotoGroup(anikotoResult.dubEntries, 'dub');

    // ------------------ 5. EXTENSIBLE EXTERNAL STREAM APIS (ALL DISCOVERED CATEGORIES) ------------------
    const extByCat: Record<string, typeof externalDiscovered.sub> =
      externalDiscovered.byCategory && Object.keys(externalDiscovered.byCategory).length > 0
        ? externalDiscovered.byCategory
        : {
            sub: externalDiscovered.sub || [],
            englishDub: externalDiscovered.englishDub || [],
            hindiDub: externalDiscovered.hindiDub || [],
            koreanDub: externalDiscovered.koreanDub || [],
            embed: externalDiscovered.embed || [],
          };

    for (const [catKey, items] of Object.entries(extByCat)) {
      for (const extItem of items || []) {
        if (extItem.downloads) recordDownloads(extItem.downloads);
        addToCategory(catKey, {
          id: extItem.id,
          name: extItem.name,
          category: extItem.category || catKey,
          provider: extItem.provider,
          railwaySource: 'external',
          type: extItem.type,
          lang: extItem.lang,
          playbackType: extItem.playbackType,
          isAv: true,
          status: 'ready',
          tag: extItem.tag,
          embedUrl: extItem.embedUrl || null,
          streamUrl: extItem.directStreamUrl || extItem.embedUrl || null,
          downloadUrl: extItem.downloadUrl || null,
          downloads: extItem.downloads,
        });
      }
    }

    // ------------------ 6. ANIVEXA ADDITIVE BACKUP SERVERS (ALL LANGUAGES, ZERO OVERWRITE) ------------------
    const avxByCat: Record<string, any[]> =
      anivexaDiscovered.byCategory && Object.keys(anivexaDiscovered.byCategory).length > 0
        ? anivexaDiscovered.byCategory
        : {
            sub: anivexaDiscovered.sub || [],
            englishDub: anivexaDiscovered.englishDub || [],
            hindiDub: anivexaDiscovered.hindiDub || [],
            koreanDub: anivexaDiscovered.koreanDub || [],
            embed: anivexaDiscovered.embed || [],
          };

    for (const [catKey, items] of Object.entries(avxByCat)) {
      for (const avxItem of items || []) {
        if (!avxItem || isPlaceholderAnivexaName(avxItem.name)) continue;
        if (avxItem.downloads) {
          recordDownloads(avxItem.downloads, { type: avxItem.type, lang: avxItem.lang, serverName: avxItem.name });
        }
        addToCategory(catKey, { ...avxItem, category: avxItem.category || catKey });
      }
    }

    // ------------------ 7. RENIME API 3 (AnimeSalt, WatchAnimeWorld, Tooniboy — Multi-Audio + Regional Dubs + Embeds) ------------------
    const renimeItems = Array.isArray(renimeDiscovered?.items) ? renimeDiscovered.items : [];
    for (const rItem of renimeItems) {
      if (!rItem || !rItem.name) continue;
      addToCategory(rItem.category || 'embed', rItem as CategorizedServerItem);
    }

    // Scan embed / englishDub / sub for any specifically-tagged dub language so none remain hidden inside Embed
    for (const candidate of [
      ...(categoriesMap.embed || []),
      ...(categoriesMap.englishDub || []),
      ...(categoriesMap.sub || []),
    ]) {
      const detected = detectLanguageFromSignals({
        name: candidate.name,
        lang: candidate.lang,
        tag: candidate.tag,
        category: candidate.category === 'embed' ? undefined : candidate.category,
        streamUrl: candidate.streamUrl,
      });
      if (detected.category !== 'sub' && detected.category !== 'embed' && detected.category !== candidate.category) {
        if (candidate.category === 'sub' && detected.lang === 'japanese') continue;
        addToCategory(detected.category, {
          ...candidate,
          id: candidate.id.startsWith('embed-') ? candidate.id.replace(/^embed-/, '') : candidate.id,
          category: detected.category,
          lang: detected.lang,
          type: 'dub',
        });
      }
    }

    const dubGroups = buildDubGroupsFromCategories(categoriesMap);
    const availableDubs = dubGroups.map((g) => g.category);
    const hasDub = dubGroups.some((g) => g.type === 'dub' && g.items.length > 0);
    const subList = categoriesMap.sub || [];
    const englishDubList = categoriesMap.englishDub || [];
    const hindiDubList = categoriesMap.hindiDub || [];
    const koreanDubList = categoriesMap.koreanDub || [];
    const multiAudioList = categoriesMap.multiAudio || [];
    const embedList = categoriesMap.embed || [];

    const mappedDubGroups = dubGroups.map((g) => ({
      category: g.category,
      lang: g.lang,
      label: g.label,
      shortLabel: g.shortLabel,
      type: g.type,
      count: g.items.length,
    }));

    const basePayload = {
      animeTitle,
      anilistId: alId,
      malId,
      episode: ep,
      activeType,
      renimeConnected: Boolean(renimeDiscovered?.connected),
      hasSub: subList.length > 0,
      hasEnglishDub: englishDubList.length > 0,
      hasDub,
      hasHindiDub: hindiDubList.length > 0,
      hasKoreanDub: koreanDubList.length > 0,
      hasTamilDub: (categoriesMap.tamilDub || []).length > 0,
      hasTeluguDub: (categoriesMap.teluguDub || []).length > 0,
      hasBengaliDub: (categoriesMap.bengaliDub || []).length > 0,
      hasMultiAudio: multiAudioList.length > 0 || Boolean(renimeDiscovered?.hasMultiAudio),
      hasEmbed: embedList.length > 0,
      availableDubs,
      dubGroups: mappedDubGroups,
      dubLanguageGroups: mappedDubGroups,
      hindiStatus: null,
      episodeDownloads,
      categories: {
        ...categoriesMap,
        hls: activeType === 'sub' ? subList.filter((s) => s.playbackType !== 'iframe') : englishDubList.filter((s) => s.playbackType !== 'iframe'),
      },
    };

    setCache(catCacheKey, basePayload, 180);
    return basePayload;
  })().finally(() => {
    categorizedInFlight.delete(catCacheKey);
  });

  categorizedInFlight.set(catCacheKey, buildPromise);
  const res = await buildPromise;
  return applyActiveTypeToCategorizedPayload(res, activeType);
}

export async function aniVaultResolveServerStream(params: {
  id?: string;
  serverId?: string;
  serverName?: string;
  provider?: string;
  category?: string;
  lang?: string;
  title?: string;
  malId?: number;
  anilistId?: number;
  ep: number;
  type: 'sub' | 'dub';
  embedUrl?: string;
  streamUrl?: string;
  downloadUrl?: string;
}) {
  const ep = Math.max(1, Number(params.ep) || 1);
  const category = String(params.category || '').trim();

  // Enforce exact language matching based on category & lang across ALL languages
  const hasExplicitLangHint = Boolean((params.lang && params.lang.trim()) || (category && category !== 'embed' && category !== 'hls'));
  const detectedReq = detectLanguageFromSignals(
    { lang: params.lang, category: category === 'embed' || category === 'hls' ? undefined : category },
    { defaultType: params.type }
  );
  const requestedLang = hasExplicitLangHint ? detectedReq.lang : '';
  const type: 'sub' | 'dub' = requestedLang
    ? (requestedLang === 'japanese' ? 'sub' : 'dub')
    : (params.type === 'sub' ? 'sub' : 'dub');

  const rawCallerTitle = String(params.title || '').trim();
  const safeCallerTitle = isPlaceholderTitleHint(rawCallerTitle) ? '' : rawCallerTitle;
  const resolved = await resolveAnimeIdentifiers({
    id: params.id,
    title: safeCallerTitle || undefined,
    malId: params.malId,
    anilistId: params.anilistId,
  });

  const alId = resolved?.anilistId ?? params.anilistId ?? null;
  const malId = resolved?.malId ?? params.malId ?? null;
  const animeTitle = (!isPlaceholderTitleHint(resolved?.title) ? resolved?.title : null) || safeCallerTitle || '';
  const { titles: wawTitleCandidates, isMovie } = await fetchTitleAliasesAndFormat(alId, malId, animeTitle);

  const hasExplicitCallerTitle = Boolean(safeCallerTitle);
  if (hasExplicitCallerTitle && (alId || malId)) {
    const authoritativeTitles = Array.from(
      new Set(
        [
          resolved?.title,
          resolved?.romajiTitle,
          ...wawTitleCandidates,
        ]
          .filter((t): t is string => typeof t === 'string' && !isPlaceholderTitleHint(t))
          .map((t) => t.trim())
      )
    );
    if (
      authoritativeTitles.length > 0 &&
      !authoritativeTitles.some((t) =>
        titlesRoughlyMatch(safeCallerTitle, t, { formatB: isMovie ? 'MOVIE' : resolved?.format })
      )
    ) {
      return {
        unavailable: true,
        error: `Requested anime "${safeCallerTitle}" does not match target AniList/MAL ID (${alId || malId}).`,
      };
    }
  }

  const wawInput = { titles: wawTitleCandidates, title: animeTitle, isMovie };
  const ctxCheck = { alId, malId, ep, titles: wawTitleCandidates, format: isMovie ? 'MOVIE' : resolved?.format };
  const streamIdentity = { episode: ep, anilistId: alId, malId, animeTitle, title: animeTitle };

  const rawServerId = String(params.serverId || '').trim().toLowerCase();
  let provRaw = String(params.provider || '').trim();

  // Direct embed server shortcut when embedUrl is explicitly requested on an embed category server
  const passedEmbedUrl = extractSafeHttpUrl(params.embedUrl);
  const passedStreamUrl =
    typeof params.streamUrl === 'string' && params.streamUrl.trim().startsWith('/api/anivault/proxy/hls')
      ? params.streamUrl.trim()
      : extractSafeHttpUrl(params.streamUrl);
  const passedDownloadUrl = extractSafeHttpUrl(params.downloadUrl);
  if ((category === 'embed' || provRaw.includes(':embed:')) && passedEmbedUrl) {
    const cleanCallerServerName = sanitizeAnivexaServerLabel(params.serverName || '', provRaw || rawServerId);
    const derivedEmbedName =
      cleanCallerServerName && !/^anivexa\s*api$/i.test(cleanCallerServerName)
        ? cleanCallerServerName
        : rawServerId.includes('zoko')
        ? 'ZokoAnime Embed'
        : rawServerId.includes('babastream')
        ? 'BabaStream'
        : rawServerId.includes('abyss')
        ? 'Abyss Embed'
        : 'Embed Server';
    return {
      ...streamIdentity,
      streamUrl: passedEmbedUrl,
      embedUrl: passedEmbedUrl,
      downloadUrl: passedDownloadUrl,
      playbackMode: 'iframe' as const,
      serverName: derivedEmbedName,
      provider: provRaw || rawServerId || 'embed',
      subtitles: [],
      detectedLanguage: requestedLang || (type === 'dub' ? 'english' : 'japanese'),
    };
  }

  // -1. ReNime API 3 (AnimeSalt, WatchAnimeWorld, Tooniboy — HLS Multi-Audio + Direct Embeds)
  if (
    provRaw.startsWith('renime:') ||
    rawServerId.startsWith('renime-') ||
    (!provRaw && !rawServerId && category === 'multiAudio')
  ) {
    if (passedStreamUrl && (passedStreamUrl.includes('.m3u8') || passedStreamUrl.includes('/proxy/hls'))) {
      const targetLang = requestedLang || (type === 'sub' ? 'japanese' : 'english');
      const finalStream = passedStreamUrl.startsWith('/api/anivault/proxy/hls')
        ? passedStreamUrl
        : buildRenimeHlsProxyUrl(passedStreamUrl, targetLang);
      return {
        ...streamIdentity,
        streamUrl: finalStream,
        m3u8: passedStreamUrl.startsWith('http') ? passedStreamUrl : null,
        embedUrl: passedEmbedUrl,
        downloadUrl: passedDownloadUrl,
        playbackMode: 'hls' as const,
        serverName: params.serverName || 'ReNime HD',
        provider: provRaw || 'renime',
        subtitles: [],
        detectedLanguage: targetLang || 'multi',
      };
    }

    const renimeData = await getRenimeEpisodeSources({
      anilistId: alId,
      malId,
      title: animeTitle,
      titles: wawTitleCandidates,
      ep,
      season: 1,
      isMovie,
    }).catch(() => ({ connected: false, items: [], hasMultiAudio: false }));

    const matchItem =
      renimeData.items.find((item) => item.id.toLowerCase() === rawServerId) ||
      renimeData.items.find(
        (item) =>
          (category === 'multiAudio' && item.category === 'multiAudio') ||
          (provRaw && item.provider.toLowerCase() === provRaw.toLowerCase() && item.category === category)
      ) ||
      renimeData.items.find((item) => requestedLang && item.lang === requestedLang && item.playbackType === 'hls') ||
      renimeData.items.find((item) => requestedLang && item.lang === requestedLang) ||
      (category === 'multiAudio' ? renimeData.items.find((item) => item.category === 'multiAudio') : undefined);

    if (matchItem && (matchItem.streamUrl || matchItem.embedUrl)) {
      const isHls = matchItem.playbackType === 'hls';
      return {
        ...streamIdentity,
        streamUrl: matchItem.streamUrl || matchItem.embedUrl || '',
        m3u8: matchItem.rawHlsUrl || null,
        embedUrl: matchItem.embedUrl || null,
        downloadUrl: passedDownloadUrl,
        playbackMode: isHls ? ('hls' as const) : ('iframe' as const),
        serverName: matchItem.name,
        provider: matchItem.provider,
        subtitles: [],
        audioLanguages: matchItem.audioLanguages,
        detectedLanguage: matchItem.lang || requestedLang || 'english',
      };
    }
    if (provRaw.startsWith('renime:') || rawServerId.startsWith('renime-')) {
      return {
        unavailable: true,
        error: `ReNime server (${params.serverName || rawServerId}) is currently unavailable for Episode ${ep}.`,
      };
    }
  }

  // 0. Pluggable External Stream APIs & Additive Anivexa Backup Provider
  if (provRaw.startsWith('anivexa:') || rawServerId.startsWith('anivexa-')) {
    const avxProv = provRaw.startsWith('anivexa:')
      ? provRaw
      : `anivexa:${rawServerId.replace(/^anivexa-/, '').split('-')[0]}:${type}:${ep}:${requestedLang}`;
    const avxRes = await resolveAnivexaServer({
      provider: avxProv,
      serverId: params.serverId,
      anilistId: alId,
      malId,
      title: animeTitle,
      titles: wawTitleCandidates,
      ep,
      type,
      lang: requestedLang,
    });
    if (avxRes) {
      return 'unavailable' in avxRes ? avxRes : { ...streamIdentity, ...avxRes };
    }
  }

  if (provRaw.startsWith('ext:')) {
    const extRes = await resolveExternalApiServer({
      provider: provRaw,
      serverId: params.serverId,
      category,
      lang: requestedLang,
      anilistId: alId,
      malId,
      title: animeTitle,
      ep,
    });
    if (extRes) {
      return 'unavailable' in extRes ? extRes : { ...streamIdentity, ...extRes };
    }
  }

  // 0b. EmnexAnime API (HD-1 / HD-2 Sub & English Dub)
  if (provRaw.startsWith('emnex:') || rawServerId.startsWith('emnex-')) {
    if (!alId) {
      return { unavailable: true, error: 'Emnex stream requires a valid AniList ID.' };
    }
    const emnexProvPart = provRaw.startsWith('emnex:')
      ? provRaw.slice(6).trim()
      : rawServerId.replace(/^emnex-/, '').replace(/-(sub|dub)$/, '').toUpperCase();
    const emnexProv = emnexProvPart || 'HD-1';
    const emnexType: 'sub' | 'dub' = type === 'dub' ? 'dub' : 'sub';
    const emnexPreferLang = emnexType === 'dub' ? 'english' : 'japanese';
    try {
      const emRes = await emnexResolveStream({
        id: alId,
        episode: ep,
        type: emnexType,
        provider: emnexProv,
      });
      if (emRes && emRes.hls) {
        const subs = Array.isArray(emRes.subtitles)
          ? emRes.subtitles
              .filter((s) => s?.url && !/thumbnails?/i.test(String(s?.lang || '')))
              .map((s) => ({
                url: `/api/anivault/proxy/subtitle?url=${encodeURIComponent(s.url)}`,
                lang: s.lang || 'English',
                label: s.lang || 'English',
                default: Boolean(s.default || /eng/i.test(String(s.lang || ''))),
              }))
          : [];
        return {
          ...streamIdentity,
          streamUrl: buildLocalHlsProxyUrl(emRes.hls, '', emnexPreferLang),
          m3u8: emRes.hls,
          embedUrl: null,
          downloadUrl: passedDownloadUrl,
          playbackMode: 'hls' as const,
          serverName: `Emnex ${emRes.provider || emnexProv}`,
          provider: `emnex:${emRes.provider || emnexProv}`,
          subtitles: subs,
          intro: emRes.intro || null,
          outro: emRes.outro || null,
          detectedLanguage: emnexPreferLang,
        };
      }
      return {
        unavailable: true,
        error: `Emnex ${emnexProv} (${emnexType.toUpperCase()}) returned no playable stream for Episode ${ep}.`,
      };
    } catch (err: any) {
      return {
        unavailable: true,
        error: `Emnex ${emnexProv} (${emnexType.toUpperCase()}) unavailable: ${err?.message || 'failed'}.`,
      };
    }
  }

  if (!provRaw && rawServerId) {
    if (rawServerId.startsWith('zephyrix-')) {
      provRaw = `zephyrix:${rawServerId.slice(9)}`;
    } else if (rawServerId.startsWith('abyss-') || rawServerId.startsWith('embed-abyss-')) {
      provRaw = `abyss:${rawServerId.replace(/^(embed-)?abyss-/, '')}`;
    } else if (rawServerId.startsWith('zokoanime-')) {
      const suffix = rawServerId.slice(10);
      provRaw = suffix === 'dub' ? 'zokoanime:english' : suffix === 'sub' ? 'zokoanime:japanese' : `zokoanime:${suffix}`;
    } else if (rawServerId.startsWith('desidub') || rawServerId.startsWith('embed-desidub')) {
      provRaw = 'desidub';
    } else if (rawServerId.startsWith('megaplay')) {
      provRaw = 'megaplay';
    } else if (rawServerId.startsWith('animeheaven-')) {
      provRaw = `animeheaven:${rawServerId.slice(12).replace(/-(sub|dub)$/, '')}`;
    } else if (rawServerId.startsWith('anikoto-')) {
      provRaw = `anikoto:${rawServerId.slice(8).replace(/-(sub|dub)$/, '')}`;
    }
  }

  // 1. DesiDub (Hindi, Tamil, Telugu, Malayalam, Bengali, etc.)
  if (provRaw.startsWith('desidub') || rawServerId.startsWith('desidub')) {
    const desidubLang = requestedLang || 'hindi';
    const serverName = provRaw.includes(':') ? provRaw.split(':').slice(1).join(':') : '';
    if (alId || malId) {
      const idParam = alId ? `anilistId=${alId}` : `malId=${malId}`;
      const srvParam = serverName ? `&server=${encodeURIComponent(serverName)}` : '';
      const desiReqType = desidubLang === 'japanese' ? 'sub' : 'dub';
      let watchRes = await railwayFetchJson<any>(
        `/api/watch?${idParam}&ep=${ep}&type=${desiReqType}&source=desidub${srvParam}`,
        { timeoutMs: 11000 }
      );
      if (
        (!watchRes.ok || !watchRes.data || !verifyUpstreamPayload(watchRes.data, ctxCheck))
      ) {
        const bkpDesi = await backupAniVaultFetchJson<any>(
          `/api/watch?${idParam}&ep=${ep}&type=${desiReqType}&source=desidub${srvParam}`,
          { timeoutMs: 7000 }
        );
        if (bkpDesi.ok && bkpDesi.data) watchRes = bkpDesi;
      }
      if (
        watchRes.ok &&
        watchRes.data &&
        verifyUpstreamPayload(watchRes.data, ctxCheck) &&
        (watchRes.data.hlsProxyUrl || watchRes.data.mp4ProxyUrl || watchRes.data.m3u8 || watchRes.data.embedUrl)
      ) {
        const d = watchRes.data;
        const dls = extractDownloadsFromObject(d);
        const rawHls = d.hlsProxyUrl
          ? (d.hlsProxyUrl.startsWith('http')
              ? d.hlsProxyUrl
              : `${getAniVaultBaseUrl()}${d.hlsProxyUrl.startsWith('/') ? '' : '/'}${d.hlsProxyUrl}`)
          : (d.m3u8 || '');
        const mode = d.playbackMode || (rawHls ? 'hls' : d.mp4ProxyUrl ? 'mp4' : 'iframe');
        const streamUrl = mode === 'hls' && rawHls
          ? buildLocalHlsProxyUrl(rawHls, d.hlsProxyUrl ? '' : (d.embedUrl || ''), desidubLang)
          : (d.mp4ProxyUrl || d.streamUrl || d.embedUrl || rawHls);
        return {
          ...streamIdentity,
          streamUrl,
          m3u8: d.m3u8 || null,
          embedUrl: d.embedUrl || null,
          downloadUrl: dls[0]?.url || extractSafeHttpUrl(d.downloadUrl) || passedDownloadUrl,
          downloads: dls.length > 0 ? dls : undefined,
          playbackMode: mode,
          serverName: d.server || serverName || 'DesiDub',
          provider: `desidub:${d.server || serverName || desidubLang}`,
          subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
          detectedLanguage: desidubLang,
        };
      }
    }

    const localServers = await fetchLocalDesidubServersFallback(wawTitleCandidates, ep).catch(() => []);
    const targetSrv =
      (serverName
        ? localServers.find((s) => s.name.toLowerCase().includes(serverName.toLowerCase()))
        : undefined) || localServers.find((s) => s.type === 'dub') || localServers[0];
    if (targetSrv) {
      const resolvedDesi = await getDesidubStream(targetSrv.sourceId).catch(() => null);
      if (resolvedDesi && (resolvedDesi.m3u8 || resolvedDesi.mp4 || resolvedDesi.embedUrl)) {
        const isHls = Boolean(resolvedDesi.m3u8);
        const isMp4 = Boolean(resolvedDesi.mp4);
        return {
          ...streamIdentity,
          streamUrl: isHls
            ? buildLocalHlsProxyUrl(resolvedDesi.m3u8!, resolvedDesi.referer || resolvedDesi.embedUrl, desidubLang)
            : (resolvedDesi.mp4 || resolvedDesi.embedUrl),
          m3u8: resolvedDesi.m3u8 || null,
          mp4: resolvedDesi.mp4 || null,
          embedUrl: resolvedDesi.embedUrl || null,
          downloadUrl: passedDownloadUrl,
          playbackMode: isHls ? 'hls' : isMp4 ? 'mp4' : 'iframe',
          serverName: targetSrv.name || resolvedDesi.serverName || 'DesiDub',
          provider: `desidub:${targetSrv.name}`,
          subtitles: Array.isArray(resolvedDesi.subtitles) ? resolvedDesi.subtitles : [],
          detectedLanguage: desidubLang,
        };
      }
      if (extractSafeHttpUrl(targetSrv.sourceId)) {
        return {
          ...streamIdentity,
          streamUrl: targetSrv.sourceId,
          embedUrl: targetSrv.sourceId,
          downloadUrl: passedDownloadUrl,
          playbackMode: 'iframe',
          serverName: targetSrv.name,
          provider: `desidub:${targetSrv.name}`,
          subtitles: [],
          detectedLanguage: desidubLang,
        };
      }
    }

    return {
      unavailable: true,
      error: `${getDubCategoryLabel(desidubLang)} server is unavailable for "${animeTitle || 'this anime'}" Episode ${ep}.`,
    };
  }

  // 2. WatchAnimeWorld Zephyrix HLS (Multi-Audio OR ANY language: Japanese, English, Hindi, Korean, Tamil, Telugu, etc.)
  if (provRaw.startsWith('zephyrix:')) {
    const rawZephToken = provRaw.split(':')[1] || requestedLang || (type === 'dub' ? 'english' : 'japanese');
    const isMultiReq = rawZephToken === 'multi' || requestedLang === 'multi' || category === 'multiAudio';
    const waw = await getWatchAnimeWorldEpisodeSources(wawInput, ep);
    if (waw?.masterM3u8Url) {
      if (isMultiReq) {
        const trackLangs = waw.audioTracks.map((t) => getSpecForLangOrCategory(t.lang).lang);
        const defaultPrefer = trackLangs.includes('hindi')
          ? 'hindi'
          : trackLangs.includes('english')
          ? 'english'
          : trackLangs[0] || 'hindi';
        return {
          ...streamIdentity,
          streamUrl: buildLocalHlsProxyUrl(waw.masterM3u8Url, 'https://play.zephyrix.org/', defaultPrefer),
          m3u8: waw.masterM3u8Url,
          embedUrl: waw.zephyrixEmbedUrl,
          downloadUrl: passedDownloadUrl,
          playbackMode: 'hls',
          serverName: `Zephyrix Multi-Audio${trackLangs.length > 1 ? ` (${trackLangs.length} Tracks)` : ''}`,
          provider: 'zephyrix:multi',
          subtitles: [],
          audioLanguages: trackLangs,
          detectedLanguage: defaultPrefer,
        };
      }
      const reqSpec = getSpecForLangOrCategory(rawZephToken);
      if (waw.audioTracks.length === 0 || waw.audioTracks.some((t) => t.lang === reqSpec.lang)) {
        return {
          ...streamIdentity,
          streamUrl: buildLocalHlsProxyUrl(waw.masterM3u8Url, 'https://play.zephyrix.org/', reqSpec.lang),
          m3u8: waw.masterM3u8Url,
          embedUrl: waw.zephyrixEmbedUrl,
          downloadUrl: passedDownloadUrl,
          playbackMode: 'hls',
          serverName: `Zephyrix (${reqSpec.shortLabel})`,
          provider: `zephyrix:${reqSpec.lang}`,
          subtitles: [],
          detectedLanguage: reqSpec.lang,
        };
      }
    }
    const errSpec = getSpecForLangOrCategory(rawZephToken);
    return {
      unavailable: true,
      error: `Zephyrix (${errSpec.shortLabel}) stream unavailable for "${animeTitle || 'this anime'}" Episode ${ep}.`,
    };
  }

  // 3. WatchAnimeWorld Abyss Embed (ANY language)
  if (provRaw.startsWith('abyss:')) {
    const reqSpec = getSpecForLangOrCategory(provRaw.split(':')[1] || requestedLang || (type === 'dub' ? 'english' : 'japanese'));
    const waw = await getWatchAnimeWorldEpisodeSources(wawInput, ep);
    const match = waw?.abyssEmbeds.find((a) => a.lang === reqSpec.lang);
    if (match?.embedUrl) {
      return {
        ...streamIdentity,
        streamUrl: match.embedUrl,
        embedUrl: match.embedUrl,
        downloadUrl: passedDownloadUrl,
        playbackMode: 'iframe',
        serverName: `Abyss (${match.name})`,
        provider: `abyss:${reqSpec.lang}`,
        subtitles: [],
        detectedLanguage: match.lang,
      };
    }
    return {
      unavailable: true,
      error: `Abyss (${reqSpec.shortLabel}) embed is unavailable for "${animeTitle || 'this anime'}" Episode ${ep}.`,
    };
  }

  // 3b. Dedicated non-English dub fallback resolution (Hindi, Korean, Tamil, Telugu, Spanish, French, etc.)
  if (requestedLang && requestedLang !== 'japanese' && requestedLang !== 'english') {
    const reqSpec = getSpecForLangOrCategory(requestedLang);
    const waw = await getWatchAnimeWorldEpisodeSources(wawInput, ep).catch(() => null);
    if (waw?.masterM3u8Url && waw.audioTracks.some((t) => t.lang === reqSpec.lang)) {
      return {
        ...streamIdentity,
        streamUrl: buildLocalHlsProxyUrl(waw.masterM3u8Url, 'https://play.zephyrix.org/', reqSpec.lang),
        m3u8: waw.masterM3u8Url,
        embedUrl: waw.zephyrixEmbedUrl,
        downloadUrl: passedDownloadUrl,
        playbackMode: 'hls',
        serverName: `Zephyrix (${reqSpec.shortLabel})`,
        provider: `zephyrix:${reqSpec.lang}`,
        subtitles: [],
        detectedLanguage: reqSpec.lang,
      };
    }
    const abyssMatch = waw?.abyssEmbeds.find((a) => a.lang === reqSpec.lang);
    if (abyssMatch?.embedUrl) {
      return {
        ...streamIdentity,
        streamUrl: abyssMatch.embedUrl,
        embedUrl: abyssMatch.embedUrl,
        downloadUrl: passedDownloadUrl,
        playbackMode: 'iframe',
        serverName: `Abyss (${reqSpec.shortLabel})`,
        provider: `abyss:${reqSpec.lang}`,
        subtitles: [],
        detectedLanguage: reqSpec.lang,
      };
    }
    const extDisc = await discoverExternalApiServers({
      id: params.id,
      anilistId: alId,
      malId,
      title: animeTitle,
      titles: wawTitleCandidates,
      ep,
      isMovie,
    }).catch(() => ({ byCategory: {} as Record<string, any[]> }));
    const extList = (extDisc as any).byCategory?.[reqSpec.category] || [];
    for (const extItem of extList) {
      const extStream = await resolveExternalApiServer({
        provider: extItem.provider,
        serverId: extItem.id,
        category: reqSpec.category,
        lang: reqSpec.lang,
        anilistId: alId,
        malId,
        title: animeTitle,
        ep,
      });
      if (extStream && !('unavailable' in extStream) && extStream.streamUrl) {
        return { ...streamIdentity, ...extStream };
      }
    }
    const avxLangFallback = await resolveAnivexaFallbackStream({
      anilistId: alId,
      malId,
      title: animeTitle,
      titles: wawTitleCandidates,
      ep,
      preferredLang: reqSpec.lang,
    }).catch(() => null);
    if (avxLangFallback && avxLangFallback.streamUrl) {
      return { ...streamIdentity, ...avxLangFallback };
    }
    return {
      unavailable: true,
      error: `${reqSpec.label} is not available for "${animeTitle || 'this anime'}" Episode ${ep}.`,
    };
  }

  // 4. ZokoAnime HLS + Embed + Download (Railway -> Backup -> local fallback; prioritize hlsProxyUrl to avoid direct CDN 403)
  if (provRaw === 'zokoanime' || provRaw.startsWith('zokoanime:')) {
    if (!alId && !malId) {
      return { unavailable: true, error: 'Could not map anime ID for ZokoAnime.' };
    }
    const idParam = alId ? `anilistId=${alId}` : `malId=${malId}`;
    const preferLang = type === 'dub' ? 'english' : 'japanese';
    const wantEmbedOnly = provRaw.includes(':embed');
    const zokoRes = await railwayFetchJson<any>(
      `/api/watch?${idParam}&ep=${ep}&type=${type}&source=zokoanime`,
      { timeoutMs: 5500, ttlSec: 300 }
    );
    const isZokoUsable = (res: any) =>
      Boolean(
        res?.ok &&
        res?.data &&
        verifyUpstreamPayload(res.data, ctxCheck) &&
        (res.data.hlsProxyUrl || res.data.m3u8 || res.data.embedUrl)
      );

    let d: any = isZokoUsable(zokoRes) ? zokoRes.data : null;
    let zokoProxyBase = getAniVaultBaseUrl();
    if (!d) {
      const bkpZoko = await backupAniVaultFetchJson<any>(
        `/api/watch?${idParam}&ep=${ep}&type=${type}&source=zokoanime`,
        { timeoutMs: 5500, ttlSec: 300 }
      );
      if (isZokoUsable(bkpZoko)) {
        d = bkpZoko.data;
        zokoProxyBase = getAniVaultBackupUrl();
      }
    }
    if (!d) {
      d = await fetchLocalZokoAnimeData(alId, malId, ep, type).catch(() => null);
    }

    if (d && (d.hlsProxyUrl || d.m3u8 || d.embedUrl)) {
      const dls = extractDownloadsFromObject(d);
      const dlUrl = dls[0]?.url || extractSafeHttpUrl(d.downloadUrl) || passedDownloadUrl;
      if (wantEmbedOnly && d.embedUrl) {
        return {
          ...streamIdentity,
          streamUrl: d.embedUrl,
          m3u8: d.m3u8 || null,
          embedUrl: d.embedUrl,
          downloadUrl: dlUrl,
          downloads: dls.length > 0 ? dls : undefined,
          playbackMode: 'iframe',
          serverName: 'ZokoAnime Embed',
          provider: `zokoanime:embed:${preferLang}`,
          subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
          detectedLanguage: preferLang,
        };
      }
      const rawHls = d.hlsProxyUrl
        ? (d.hlsProxyUrl.startsWith('http')
            ? d.hlsProxyUrl
            : `${zokoProxyBase}${d.hlsProxyUrl.startsWith('/') ? '' : '/'}${d.hlsProxyUrl}`)
        : (d.m3u8 || '');
      const streamUrl = rawHls
        ? buildLocalHlsProxyUrl(rawHls, d.hlsProxyUrl ? '' : (d.embedUrl || 'https://zokoanime.video/'), preferLang)
        : (d.embedUrl || '');
      return {
        ...streamIdentity,
        streamUrl,
        m3u8: d.m3u8 || null,
        embedUrl: d.embedUrl || null,
        downloadUrl: dlUrl,
        downloads: dls.length > 0 ? dls : undefined,
        playbackMode: rawHls ? 'hls' : 'iframe',
        serverName: 'ZokoAnime',
        provider: `zokoanime:${preferLang}`,
        subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
        intro: d.skip?.intro || d.intro || null,
        outro: d.skip?.outro || d.outro || null,
        detectedLanguage: preferLang,
      };
    }
    return {
      unavailable: true,
      error: zokoRes.error || `ZokoAnime (${type.toUpperCase()}) stream unavailable for Episode ${ep}.`,
    };
  }

  if (!alId && !malId) {
    return {
      unavailable: true,
      error: `Could not map "${animeTitle || params.id || 'anime'}" to AniList or MAL ID.`,
    };
  }

  const idParam = alId ? `anilistId=${alId}` : `malId=${malId}`;
  const isExplicitServerRequest = Boolean(params.serverId);

  let source: 'anikoto' | 'megaplay' | 'animeheaven' = 'megaplay';
  let serverName = '';

  if (!provRaw || provRaw === 'megaplay') {
    source = 'megaplay';
  } else if (provRaw.startsWith('animeheaven:')) {
    source = 'animeheaven';
    serverName = provRaw.split(':').slice(1).join(':');
  } else if (provRaw.startsWith('anikoto:')) {
    source = 'anikoto';
    serverName = provRaw.split(':').slice(1).join(':');
  } else {
    source = 'anikoto';
    serverName = provRaw;
  }

  const preferLang = type === 'dub' ? 'english' : 'japanese';
  const formatResolvedHlsUrl = (d: any, proxyHostBase: string = getAniVaultBaseUrl()): string => {
    const rawHls = d.hlsProxyUrl
      ? (d.hlsProxyUrl.startsWith('http')
          ? d.hlsProxyUrl
          : `${proxyHostBase}${d.hlsProxyUrl.startsWith('/') ? '' : '/'}${d.hlsProxyUrl}`)
      : (d.m3u8 || '');
    if (rawHls && (d.playbackMode === 'hls' || d.hlsProxyUrl || d.m3u8) && d.playbackMode !== 'mp4' && d.playbackMode !== 'iframe') {
      return buildLocalHlsProxyUrl(rawHls, d.hlsProxyUrl ? '' : (d.embedUrl || ''), preferLang);
    }
    return d.mp4ProxyUrl || d.streamUrl || d.embedUrl || rawHls;
  };

  const resolveLocalAnikotoStream = async (targetSrvName?: string) => {
    const idPart = `${alId || ''}:${malId || ''}`;
    let list = getCache<AnikotoServer[]>(`anikoto_list:${idPart}:${ep}:${type}`) || [];
    if (list.length === 0) {
      const allLocal = await fetchLocalAnikotoServersFallback(wawTitleCandidates, ep).catch(() => []);
      if (allLocal.length > 0) {
        storeLocalAnikotoServersMap(alId, malId, ep, allLocal);
        list = allLocal.filter((s) => s.type === type);
      }
    }
    if (list.length === 0) return null;

    let candidates = list;
    if (targetSrvName) {
      const targetClean = cleanAnikotoServerName(targetSrvName).toLowerCase();
      const exact = list.filter((s) => cleanAnikotoServerName(s.name).toLowerCase() === targetClean);
      if (exact.length > 0) {
        candidates = exact;
      } else if (isExplicitServerRequest) {
        const fuzzy = list.filter((s) => cleanAnikotoServerName(s.name).toLowerCase().includes(targetClean));
        if (fuzzy.length === 0) return null;
        candidates = fuzzy;
      }
    }

    for (const cand of candidates) {
      const stream = await getAnikotoEmbedUrl(cand.sourceId).catch(() => null);
      if (stream && (stream.m3u8 || stream.embedUrl)) {
        const cleanSrvName = cleanAnikotoServerName(cand.name || stream.serverName);
        return {
          ...streamIdentity,
          streamUrl: stream.m3u8
            ? buildLocalHlsProxyUrl(stream.m3u8, stream.referer || stream.embedUrl, preferLang)
            : stream.embedUrl,
          m3u8: stream.m3u8 || null,
          embedUrl: stream.embedUrl || null,
          downloadUrl: passedDownloadUrl,
          playbackMode: (stream.m3u8 ? 'hls' : 'iframe') as 'hls' | 'iframe',
          serverName: cleanSrvName,
          provider: `anikoto:${cleanSrvName}`,
          subtitles: Array.isArray(stream.subtitles) ? stream.subtitles : [],
          detectedLanguage: preferLang as 'english' | 'japanese',
        };
      }
      if (isExplicitServerRequest) break;
    }
    return null;
  };

  const resolveLocalMegaPlay = async () => {
    const mp = await getMegaPlayStream(malId, alId, ep, type).catch(() => null);
    if (!mp || (!mp.m3u8 && !mp.embedUrl)) return null;
    return {
      ...streamIdentity,
      streamUrl: mp.m3u8
        ? buildLocalHlsProxyUrl(mp.m3u8, mp.referer || mp.embedUrl, preferLang)
        : mp.embedUrl,
      m3u8: mp.m3u8 || null,
      embedUrl: mp.embedUrl || null,
      downloadUrl: passedDownloadUrl,
      playbackMode: (mp.m3u8 ? 'hls' : 'iframe') as 'hls' | 'iframe',
      serverName: 'MegaPlay',
      provider: 'megaplay',
      subtitles: Array.isArray(mp.subtitles) ? mp.subtitles : [],
      detectedLanguage: preferLang as 'english' | 'japanese',
    };
  };

  // Race/run Railway attempt, then explicitly try Vercel Backup if Railway returned empty/mismatched data
  const srvParam = serverName
    ? `&server=${encodeURIComponent(serverName)}${isExplicitServerRequest ? '&strict=1' : ''}`
    : '';
  const watchPath = `/api/watch?${idParam}&ep=${ep}&type=${type}&source=${source}${srvParam}`;
  let watchRes = await railwayFetchJson<any>(
    watchPath,
    { timeoutMs: source === 'megaplay' ? 6000 : 8000 }
  );
  let resolvedProxyHost = getAniVaultBaseUrl();

  const hasValidWatchPayload = (res: any) => {
    if (!res?.ok || !res?.data || !verifyUpstreamPayload(res.data, ctxCheck)) return false;
    const d = res.data;
    return Boolean(d.hlsProxyUrl || d.mp4ProxyUrl || d.streamUrl || d.m3u8 || d.embedUrl);
  };

  if (!hasValidWatchPayload(watchRes)) {
    const bkpWatch = await backupAniVaultFetchJson<any>(watchPath, { timeoutMs: 6500 });
    if (hasValidWatchPayload(bkpWatch)) {
      watchRes = bkpWatch;
      resolvedProxyHost = getAniVaultBackupUrl();
    }
  }

  if (hasValidWatchPayload(watchRes)) {
    const d = watchRes.data;
    const streamUrl = formatResolvedHlsUrl(d, resolvedProxyHost);
    const dls = extractDownloadsFromObject(d);
    const rawSrvLabel = String(d.server || serverName || source).trim();
    const displaySrvLabel =
      source === 'anikoto' && /^hd-\d+$/i.test(rawSrvLabel)
        ? `${rawSrvLabel} (AniKoto)`
        : sanitizeAnivexaServerLabel(rawSrvLabel, source);
    return {
      ...streamIdentity,
      streamUrl,
      m3u8: d.m3u8 || null,
      mp4: d.mp4ProxyUrl || d.mp4 || null,
      embedUrl: d.embedUrl || null,
      downloadUrl: dls[0]?.url || extractSafeHttpUrl(d.downloadUrl) || passedDownloadUrl,
      downloads: dls.length > 0 ? dls : undefined,
      playbackMode: d.playbackMode || (d.hlsProxyUrl || d.m3u8 ? 'hls' : d.mp4ProxyUrl || d.mp4 ? 'mp4' : 'iframe'),
      serverName: displaySrvLabel,
      provider: source === 'anikoto' && (d.server || serverName) ? `anikoto:${d.server || serverName}` : source,
      availableServers: d.availableServers || [],
      subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
      intro: d.intro || null,
      outro: d.outro || null,
      detectedLanguage: preferLang,
    };
  }

  // Direct local fallback for the requested provider when Railway + Backup fail/time out
  if (source === 'megaplay') {
    const localMp = await resolveLocalMegaPlay();
    if (localMp) return localMp;
  } else if (source === 'anikoto') {
    const localAni = await resolveLocalAnikotoStream(serverName);
    if (localAni) return localAni;
  }

  // Only perform automatic cross-source fallback if this was a generic auto-pick (NOT an explicit server button click!)
  if (!isExplicitServerRequest) {
    // 1. Try EmnexAnime (HD-1 / HD-2) before Zoko/WAW since Emnex delivers direct fast CDN HLS + VTT subtitles
    if (alId) {
      for (const emProv of ['HD-1', 'HD-2']) {
        try {
          const emRes = await emnexResolveStream({ id: alId, episode: ep, type, provider: emProv });
          if (emRes && emRes.hls) {
            const subs = Array.isArray(emRes.subtitles)
              ? emRes.subtitles
                  .filter((s) => s?.url && !/thumbnails?/i.test(String(s?.lang || '')))
                  .map((s) => ({
                    url: `/api/anivault/proxy/subtitle?url=${encodeURIComponent(s.url)}`,
                    lang: s.lang || 'English',
                    label: s.lang || 'English',
                    default: Boolean(s.default || /eng/i.test(String(s.lang || ''))),
                  }))
              : [];
            return {
              ...streamIdentity,
              streamUrl: buildLocalHlsProxyUrl(emRes.hls, '', preferLang),
              m3u8: emRes.hls,
              embedUrl: null,
              downloadUrl: passedDownloadUrl,
              playbackMode: 'hls' as const,
              serverName: `Emnex ${emRes.provider || emProv}`,
              provider: `emnex:${emRes.provider || emProv}`,
              subtitles: subs,
              intro: emRes.intro || null,
              outro: emRes.outro || null,
              detectedLanguage: preferLang,
            };
          }
        } catch {
          // Try next Emnex server
        }
      }
    }

    // 2. Try AniKoto via Railway / Backup / Local
    if (source !== 'anikoto') {
      const akWatchPath = `/api/watch?${idParam}&ep=${ep}&type=${type}&source=anikoto`;
      let akRes = await railwayFetchJson<any>(akWatchPath, { timeoutMs: 5500 });
      let akHost = getAniVaultBaseUrl();
      if (!hasValidWatchPayload(akRes)) {
        const bkpAk = await backupAniVaultFetchJson<any>(akWatchPath, { timeoutMs: 5000 });
        if (hasValidWatchPayload(bkpAk)) {
          akRes = bkpAk;
          akHost = getAniVaultBackupUrl();
        }
      }
      if (hasValidWatchPayload(akRes)) {
        const d = akRes.data;
        const dls = extractDownloadsFromObject(d);
        return {
          ...streamIdentity,
          streamUrl: formatResolvedHlsUrl(d, akHost),
          m3u8: d.m3u8 || null,
          mp4: d.mp4ProxyUrl || d.mp4 || null,
          embedUrl: d.embedUrl || null,
          downloadUrl: dls[0]?.url || extractSafeHttpUrl(d.downloadUrl) || passedDownloadUrl,
          downloads: dls.length > 0 ? dls : undefined,
          playbackMode: d.playbackMode || (d.hlsProxyUrl || d.m3u8 ? 'hls' : 'iframe'),
          serverName: sanitizeAnivexaServerLabel(d.server || 'AniKoto', 'anikoto'),
          provider: d.server ? `anikoto:${d.server}` : 'anikoto',
          subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
          intro: d.intro || null,
          outro: d.outro || null,
          detectedLanguage: preferLang,
        };
      }
    }

    // 3. Try ZokoAnime (Railway -> Backup -> local)
    const zokoFb = await fetchLocalZokoAnimeData(alId, malId, ep, type).catch(() => null);
    if (zokoFb && zokoFb.m3u8) {
      return {
        ...streamIdentity,
        streamUrl: buildLocalHlsProxyUrl(zokoFb.m3u8, zokoFb.embedUrl || 'https://zokoanime.video/', preferLang),
        m3u8: zokoFb.m3u8,
        embedUrl: zokoFb.embedUrl || null,
        downloadUrl: extractSafeHttpUrl(zokoFb.downloadUrl) || passedDownloadUrl,
        playbackMode: 'hls' as const,
        serverName: 'ZokoAnime',
        provider: `zokoanime:${preferLang}`,
        subtitles: Array.isArray(zokoFb.subtitles) ? zokoFb.subtitles : [],
        intro: zokoFb.skip?.intro || null,
        outro: zokoFb.skip?.outro || null,
        detectedLanguage: preferLang,
      };
    }

    // 4. Fallback to WatchAnimeWorld Zephyrix / Abyss for English/Japanese
    const waw = await getWatchAnimeWorldEpisodeSources(wawInput, ep).catch(() => null);
    if (waw?.masterM3u8Url && waw.audioTracks.some((t) => t.lang === preferLang)) {
      return {
        ...streamIdentity,
        streamUrl: buildLocalHlsProxyUrl(waw.masterM3u8Url, 'https://play.zephyrix.org/', preferLang),
        m3u8: waw.masterM3u8Url,
        embedUrl: waw.zephyrixEmbedUrl,
        downloadUrl: passedDownloadUrl,
        playbackMode: 'hls' as const,
        serverName: `Zephyrix (${preferLang.charAt(0).toUpperCase() + preferLang.slice(1)})`,
        provider: `zephyrix:${preferLang}`,
        subtitles: [],
        detectedLanguage: preferLang,
      };
    }
    const abyssFb = waw?.abyssEmbeds.find((a) => a.lang === preferLang);
    if (abyssFb?.embedUrl) {
      return {
        ...streamIdentity,
        streamUrl: abyssFb.embedUrl,
        embedUrl: abyssFb.embedUrl,
        downloadUrl: passedDownloadUrl,
        playbackMode: 'iframe' as const,
        serverName: `Abyss (${abyssFb.name})`,
        provider: `abyss:${preferLang}`,
        subtitles: [],
        detectedLanguage: preferLang,
      };
    }

    // 4. Check registered external APIs before final Anivexa failover
    const extDisc = await discoverExternalApiServers({
      id: params.id,
      anilistId: alId,
      malId,
      title: animeTitle,
      titles: wawTitleCandidates,
      ep,
      isMovie,
    }).catch(() => ({ byCategory: {} as Record<string, any[]> }));
    const targetExtCat = type === 'sub' ? 'sub' : 'englishDub';
    const extList = (extDisc as any).byCategory?.[targetExtCat] || [];
    for (const extItem of extList) {
      const extStream = await resolveExternalApiServer({
        provider: extItem.provider,
        serverId: extItem.id,
        category: targetExtCat,
        lang: preferLang,
        anilistId: alId,
        malId,
        title: animeTitle,
        ep,
      });
      if (extStream && !('unavailable' in extStream) && extStream.streamUrl) {
        return { ...streamIdentity, ...extStream };
      }
    }

    // 5. Final backup failover via Anivexa API (only when all primary/local/external sources failed)
    const avxFallback = await resolveAnivexaFallbackStream({
      anilistId: alId,
      malId,
      title: animeTitle,
      titles: wawTitleCandidates,
      ep,
      preferredLang: preferLang,
    }).catch(() => null);
    if (avxFallback && avxFallback.streamUrl) {
      return { ...streamIdentity, ...avxFallback };
    }
  }

  return {
    unavailable: true,
    error: watchRes.error || `${sanitizeAnivexaServerLabel(serverName || source, source)} (${type === 'dub' ? 'English Dub' : 'Sub'}) failed to resolve a stream for Episode ${ep}.`,
  };
}
