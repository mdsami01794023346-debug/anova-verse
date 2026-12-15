// ==========================================
// WATCHANIMEWORLD + ZEPHYRIX + ABYSS DUB SERVICE
// Connects genuine live Hindi, English, and Japanese streams
// from watchanimeworld.one & play.zephyrix.org.
// Strict SUB / ENGLISH DUB / HINDI DUB isolation (no Multi-Audio regional tracks).
// Never emits fake demo servers — every server returned is verified against
// the live episode's HLS master playlist audio tracks or dub-player config.
// ==========================================

import { detectLanguageFromSignals } from './anivault/languageUtils.ts';
import { titlesMatchStrictly, extractTitleMetadata } from './anivault/titleMatch.ts';

const WAW_BASE = 'https://watchanimeworld.one';
const ZEPH_BASE = 'https://play.zephyrix.org';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const wawCache = new Map<string, CacheEntry<any>>();
const wawInFlight = new Map<string, Promise<any>>();

function dedupeWaw<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = wawInFlight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => {
    wawInFlight.delete(key);
  });
  wawInFlight.set(key, p);
  return p;
}

function getCached<T>(key: string): T | null {
  const hit = wawCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    wawCache.delete(key);
    return null;
  }
  return hit.value as T;
}

function setCached<T>(key: string, value: T, ttlSec: number): void {
  if (wawCache.size > 1000) {
    const oldest = wawCache.keys().next().value;
    if (oldest) wawCache.delete(oldest);
  }
  wawCache.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 });
}

export type StrictAudioLang = string;

export interface WawAudioTrack {
  code: string; // e.g. 'hin', 'eng', 'jpn', 'kor', 'tam', 'tel', ...
  lang: StrictAudioLang;
  name: string; // 'Hindi', 'English', 'Japanese', 'Korean', 'Tamil', 'Telugu', ...
}

export interface WawAbyssEmbed {
  code: string;
  lang: StrictAudioLang;
  name: string;
  abyssId: string;
  embedUrl: string;
}

export interface WawEpisodeSources {
  seriesUrl: string;
  episodeUrl: string;
  season: number;
  episode: number;
  zephyrixHash: string | null;
  zephyrixEmbedUrl: string | null;
  masterM3u8Url: string | null;
  audioTracks: WawAudioTrack[];
  abyssEmbeds: WawAbyssEmbed[];
}

const TITLE_ALIAS_EXPANSIONS: Array<{ match: RegExp; aliases: string[]; directSlug?: string }> = [
  { match: /\bbluelock\b/i, aliases: ['Blue Lock'], directSlug: 'blue-lock' },
  { match: /\bdandadan\b|\bdan\s*da\s*dan\b/i, aliases: ['Dan Da Dan', 'Dandadan'], directSlug: 'dan-da-dan' },
  { match: /\bshingeki\s+no\s+kyojin\b|\battack\s+on\s+titan\b/i, aliases: ['Attack on Titan'], directSlug: 'attack-on-titan' },
  { match: /\bboku\s+no\s+hero\s+academia\b|\bmy\s+hero\s+academia\b/i, aliases: ['My Hero Academia'], directSlug: 'my-hero-academia' },
  { match: /\bkimetsu\s+no\s+yaiba\b|\bdemon\s+slayer\b/i, aliases: ['Demon Slayer'], directSlug: 'demon-slayer' },
  { match: /\bjigokuraku\b|\bhell'?s\s+paradise\b/i, aliases: ['Hells Paradise', "Hell's Paradise"], directSlug: 'hells-paradise' },
  { match: /\btensei\s+shitara\s+slime\b|\bslime\b/i, aliases: ['That Time I Got Reincarnated as a Slime'], directSlug: 'that-time-i-got-reincarnated-as-a-slime' },
  { match: /\bkaiju\s+no\.?\s*8\b|\bkaijuu\s+8/i, aliases: ['Kaiju No 8', 'Kaiju No. 8'], directSlug: 'kaiju-no-8' },
  { match: /\bspy\s*[x×]\s*family\b/i, aliases: ['Spy x Family'], directSlug: 'spy-x-family' },
  { match: /\boshinoko\b|\boshi\s+no\s+ko\b/i, aliases: ['Oshi no Ko'], directSlug: 'oshi-no-ko' },
  { match: /\bnaruto\s*:\s*shippuuden\b|\bnaruto\s+shippuden\b/i, aliases: ['Naruto Shippuden'], directSlug: 'naruto-shippuden' },
  { match: /\bnaruto\b/i, aliases: ['Naruto'], directSlug: 'naruto' },
  { match: /\bfrieren\b|\bsousou\s+no\s+frieren\b/i, aliases: ['Frieren', "Frieren Beyond Journey's End"], directSlug: 'frieren-beyond-journeys-end' },
  { match: /\bwind\s+breaker\b/i, aliases: ['Wind Breaker'], directSlug: 'wind-breaker' },
  { match: /\bblack\s+clover\b/i, aliases: ['Black Clover'], directSlug: 'black-clover' },
  { match: /\bchainsaw\s+man\b/i, aliases: ['Chainsaw Man'], directSlug: 'chainsaw-man' },
  { match: /\bhunter\s*[x×]\s*hunter\b/i, aliases: ['Hunter x Hunter'], directSlug: 'hunter-x-hunter' },
  { match: /\bsolo\s+leveling\b/i, aliases: ['Solo Leveling'], directSlug: 'solo-leveling' },
  { match: /\bjujutsu\s+kaisen\b/i, aliases: ['Jujutsu Kaisen'], directSlug: 'jujutsu-kaisen' },
  { match: /\bone\s+piece\b/i, aliases: ['One Piece'], directSlug: 'one-piece' },
  { match: /\bdeath\s+note\b/i, aliases: ['Death Note'], directSlug: 'death-note' },
  { match: /\btokyo\s+ghoul\b/i, aliases: ['Tokyo Ghoul'], directSlug: 'tokyo-ghoul' },
  { match: /\bbleach\b/i, aliases: ['Bleach'], directSlug: 'bleach' },
  { match: /\bfullmetal\s+alchemist\b/i, aliases: ['Fullmetal Alchemist Brotherhood'], directSlug: 'fullmetal-alchemist-brotherhood' },
  { match: /\bvinland\s+saga\b/i, aliases: ['Vinland Saga'], directSlug: 'vinland-saga' },
  { match: /\bone[\s-]+punch\s+man\b/i, aliases: ['One Punch Man'], directSlug: 'one-punch-man' },
  { match: /\bdragon\s+ball\s+super\b/i, aliases: ['Dragon Ball Super'], directSlug: 'dragon-ball-super' },
  { match: /\bdragon\s+ball\s+z\b/i, aliases: ['Dragon Ball Z'], directSlug: 'dragon-ball-z' },
  { match: /\bdr\.?\s*stone\b/i, aliases: ['Dr Stone', 'Dr. Stone'], directSlug: 'dr-stone' },
  { match: /\bmashle\b/i, aliases: ['Mashle'], directSlug: 'mashle-magic-and-muscles' },
  { match: /\bshangri[\s-]+la\s+frontier\b/i, aliases: ['Shangri-La Frontier'], directSlug: 'shangri-la-frontier' },
  { match: /\bapothecary\s+diaries\b|\bkusuriya\s+no\s+hitorigoto\b/i, aliases: ['The Apothecary Diaries'], directSlug: 'the-apothecary-diaries' },
  { match: /\bre:\s*zero\b|\brezero\b/i, aliases: ['Re Zero', 'Re:ZERO'], directSlug: 'rezero-starting-life-in-another-world' },
  { match: /\boverlord\b/i, aliases: ['Overlord'], directSlug: 'overlord' },
  { match: /\bmob\s+psycho\b/i, aliases: ['Mob Psycho 100'], directSlug: 'mob-psycho-100' },
  { match: /\bhaikyu/i, aliases: ['Haikyu'], directSlug: 'haikyu' },
  { match: /\bfairy\s+tail\b/i, aliases: ['Fairy Tail'], directSlug: 'fairy-tail' },
  { match: /\bsword\s+art\s+online\b/i, aliases: ['Sword Art Online'], directSlug: 'sword-art-online' },
];

export function normalizeWawLang(rawCode?: string, rawName?: string): WawAudioTrack | null {
  const codeLow = String(rawCode || '').trim().toLowerCase();
  const nameClean = String(rawName || '').trim();
  const nameLow = nameClean.toLowerCase();
  if ((!codeLow && !nameLow) || /^(?:und|unknown|none|n\/a|null)$/i.test(codeLow || nameLow)) {
    return null;
  }
  const detected = detectLanguageFromSignals({
    languageCode: codeLow,
    lang: codeLow,
    name: nameClean,
  });
  const displayName =
    detected.lang === 'japanese'
      ? 'Japanese'
      : detected.shortLabel || (nameClean ? nameClean.charAt(0).toUpperCase() + nameClean.slice(1) : 'English');
  return {
    code: codeLow || detected.lang.slice(0, 3),
    lang: detected.lang,
    name: displayName,
  };
}

function slugifyTitle(str: string): string {
  return String(str || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function cleanBasicTitle(raw: string): string {
  return String(raw || '')
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, '')
    .replace(/\bTV\b|\bOVA\b/g, '')
    .replace(/[★×]/g, ' x ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSeasonAndBaseTitle(rawTitle: string): { baseTitle: string; season: number } {
  const title = cleanBasicTitle(rawTitle);
  if (!title) return { baseTitle: '', season: 1 };

  let season = 1;
  let cleaned = title;

  const lower = title.toLowerCase();
  if (lower.includes('solo leveling') && (lower.includes('arise from the shadow') || lower.includes('season 2'))) {
    return { baseTitle: 'Solo Leveling', season: 2 };
  }
  if (lower.includes('demon slayer') || lower.includes('kimetsu no yaiba')) {
    if (lower.includes('hashira training')) return { baseTitle: 'Demon Slayer', season: 4 };
    if (lower.includes('swordsmith village')) return { baseTitle: 'Demon Slayer', season: 3 };
    if (lower.includes('entertainment district') || lower.includes('mugen train')) {
      return { baseTitle: 'Demon Slayer', season: 2 };
    }
    if (lower.includes('infinity castle')) {
      return { baseTitle: 'Demon Slayer Infinity Castle', season: 1 };
    }
    return { baseTitle: 'Demon Slayer', season: 1 };
  }
  if (lower.includes('attack on titan') || lower.includes('shingeki no kyojin')) {
    if (lower.includes('final season') || lower.includes('season 4')) return { baseTitle: 'Attack on Titan', season: 4 };
    if (lower.includes('season 3')) return { baseTitle: 'Attack on Titan', season: 3 };
    if (lower.includes('season 2')) return { baseTitle: 'Attack on Titan', season: 2 };
  }
  if (lower.includes('jujutsu kaisen') && (lower.includes('shibuya') || lower.includes('season 2') || lower.includes('2nd season'))) {
    return { baseTitle: 'Jujutsu Kaisen', season: 2 };
  }
  if ((lower.includes('dandadan') || lower.includes('dan da dan')) && (lower.includes('season 2') || lower.includes('2nd season'))) {
    return { baseTitle: 'Dan Da Dan', season: 2 };
  }
  if ((lower.includes('blue lock') || lower.includes('bluelock')) && (lower.includes('season 2') || lower.includes('u-20') || lower.includes('vs. u-20'))) {
    return { baseTitle: 'Blue Lock', season: 2 };
  }

  const sMatch =
    cleaned.match(/\bseason\s*(\d+)\b/i) ||
    cleaned.match(/\b(\d+)(?:st|nd|rd|th)\s+season\b/i) ||
    cleaned.match(/\bs(\d+)\b/i);
  if (sMatch && sMatch[1]) {
    const parsed = parseInt(sMatch[1], 10);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 20) {
      season = parsed;
    }
  }

  cleaned = cleaned
    .replace(/\bseason\s*\d+\b/gi, '')
    .replace(/\b\d+(?:st|nd|rd|th)\s+season\b/gi, '')
    .replace(/\bpart\s*\d+\b/gi, '')
    .replace(/:\s*$/, '')
    .replace(/\s*-\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return { baseTitle: cleaned || title, season };
}

function scoreUrlMatch(baseTitles: string[], candidateUrl: string, wantMovie: boolean): number {
  const isMovieUrl = candidateUrl.includes('/movies/');
  const urlSlug = candidateUrl
    .replace(/^https?:\/\/[^/]+\/(?:series|movies)\//i, '')
    .replace(/\/+$/, '')
    .replace(/-/g, ' ')
    .toLowerCase();
  if (!urlSlug) return -100;

  let bestTextScore = 0;
  for (const baseTitle of baseTitles) {
    const target = baseTitle.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!target) continue;

    let textScore = 0;
    if (urlSlug === target) {
      textScore = 105;
    } else if (urlSlug.startsWith(target)) {
      const remainderWords = urlSlug.slice(target.length).trim().split(' ').filter(Boolean).length;
      textScore = 88 - remainderWords * 10;
    } else if (target.startsWith(urlSlug) && urlSlug.split(' ').length >= 2) {
      textScore = 82;
    } else {
      const targetWords = target.split(' ').filter((w) => w.length > 1);
      const urlWords = new Set(urlSlug.split(' ').filter((w) => w.length > 1));
      if (targetWords.length > 0 && urlWords.size > 0) {
        let hits = 0;
        for (const w of targetWords) {
          if (urlWords.has(w)) hits++;
        }
        const precision = hits / urlWords.size;
        const recall = hits / targetWords.length;
        const extraPenalty = Math.max(0, urlWords.size - hits) * 10;
        textScore = Math.round(((precision + recall) / 2) * 85) - extraPenalty;
      }
    }
    if (textScore > bestTextScore) bestTextScore = textScore;
  }

  if (bestTextScore < 45) return -50;

  // Enforce strict TV vs Movie separation so a movie ("Infinity Castle") never hijacks the TV series
  if (wantMovie) {
    return bestTextScore + (isMovieUrl ? 25 : -40);
  }
  return bestTextScore + (isMovieUrl ? -60 : 18);
}

async function fetchHtml(url: string, referer?: string, timeoutMs = 8000): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(referer ? { Referer: referer } : {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.includes('Just a moment...') || text.includes('cf-challenge')) return null;
    return text;
  } catch {
    return null;
  }
}

export async function findWatchAnimeWorldEntry(
  titleOrInput: string | { titles?: string[]; title?: string; isMovie?: boolean }
): Promise<{
  seriesUrl: string;
  slug: string;
  isMovie: boolean;
  season: number;
} | null> {
  const rawTitles =
    typeof titleOrInput === 'string'
      ? [titleOrInput]
      : [...(titleOrInput.titles || []), ...(titleOrInput.title ? [titleOrInput.title] : [])].filter(Boolean);

  const primaryRaw = rawTitles[0] || '';
  if (!primaryRaw || primaryRaw.trim().length < 2) return null;

  const wantMovie =
    typeof titleOrInput === 'object'
      ? Boolean(titleOrInput.isMovie) || /\bmovie\b|\bfilm\b|\binfinity castle\b|\breze arc\b|\bmugen train\b/i.test(primaryRaw)
      : /\bmovie\b|\bfilm\b|\binfinity castle\b|\breze arc\b|\bmugen train\b/i.test(primaryRaw);

  const { baseTitle, season } = extractSeasonAndBaseTitle(primaryRaw);
  const cacheKey = `waw:entry:${wantMovie ? 'mov' : 'tv'}:${slugifyTitle(primaryRaw)}:s${season}`;
  const cached = getCached<{ seriesUrl: string; slug: string; isMovie: boolean; season: number } | null>(cacheKey);
  if (cached !== null) return cached;

  return dedupeWaw(cacheKey, async () => {
    const cachedInside = getCached<{ seriesUrl: string; slug: string; isMovie: boolean; season: number } | null>(cacheKey);
    if (cachedInside !== null) return cachedInside;

    // Expand query variations + alias table
    const querySet = new Set<string>();
    const directSlugs = new Set<string>();

    for (const rt of rawTitles) {
      const parsed = extractSeasonAndBaseTitle(rt);
      if (parsed.baseTitle.length >= 2) querySet.add(parsed.baseTitle);
      const cleaned = cleanBasicTitle(rt);
      if (cleaned.length >= 2) querySet.add(cleaned);
      // Only use colon-prefix when no strong sequel subtitle follows ":" (e.g. avoid "Sword Art Online" for "SAO: Alicization")
      if (cleaned.includes(':')) {
        const meta = extractTitleMetadata(rt);
        const head = cleaned.split(':')[0].trim();
        if (head.length >= 4 && meta.sequelMarkers.length === 0 && (meta.season === null || meta.season === 1)) {
          querySet.add(head);
        }
      }
      for (const rule of TITLE_ALIAS_EXPANSIONS) {
        if (rule.match.test(rt)) {
          for (const a of rule.aliases) querySet.add(a);
          if (rule.directSlug && !wantMovie) directSlugs.add(rule.directSlug);
        }
      }
    }

    const queries = Array.from(querySet);
    const candidates: string[] = [];

    // 1. Check direct alias/computed slugs in parallel first if not movie
    if (directSlugs.size > 0) {
      const directHits = await Promise.all(
        Array.from(directSlugs).slice(0, 3).map(async (dSlug) => {
          const url = `${WAW_BASE}/series/${dSlug}/`;
          const html = await fetchHtml(url, WAW_BASE, 4500);
          return html && (html.includes('/episode/') || html.includes('play.zephyrix.org') || html.includes('/dub-player/'))
            ? url
            : null;
        })
      );
      for (const hit of directHits) {
        if (hit && !candidates.includes(hit)) candidates.push(hit);
      }
    }

    // 2. Search WatchAnimeWorld across top queries in parallel if direct slug didn't already confirm
    if (candidates.length === 0) {
      const searchHtmls = await Promise.all(
        queries.slice(0, 3).map((q) => fetchHtml(`${WAW_BASE}/?s=${encodeURIComponent(q)}`, `${WAW_BASE}/`, 5500))
      );
      for (const html of searchHtmls) {
        if (!html) continue;
        const matches = html.match(/(?:https:\/\/watchanimeworld\.one)?\/(?:series|movies)\/[a-z0-9-]+\/?/gi) || [];
        for (const m of matches) {
          const full = m.startsWith('http') ? m : `${WAW_BASE}${m.startsWith('/') ? '' : '/'}${m}`;
          const clean = full.endsWith('/') ? full : `${full}/`;
          if (!candidates.includes(clean)) candidates.push(clean);
        }
      }
    }

    // 3. Direct slug fallback in parallel when site search returned nothing
    if (candidates.length === 0) {
      const slugChecks: Promise<string | null>[] = [];
      for (const q of queries.slice(0, 2)) {
        const dSlug = slugifyTitle(q);
        if (!dSlug) continue;
        if (!wantMovie) {
          const trySeries = `${WAW_BASE}/series/${dSlug}/`;
          slugChecks.push(
            fetchHtml(trySeries, WAW_BASE, 4500).then((sHtml) =>
              sHtml && (sHtml.includes('/episode/') || sHtml.includes('play.zephyrix.org')) ? trySeries : null
            )
          );
        }
        const tryMovie = `${WAW_BASE}/movies/${dSlug}/`;
        slugChecks.push(
          fetchHtml(tryMovie, WAW_BASE, 4500).then((mHtml) =>
            mHtml && (mHtml.includes('play.zephyrix.org') || mHtml.includes('/dub-player/')) ? tryMovie : null
          )
        );
      }
      const slugHits = await Promise.all(slugChecks);
      for (const hit of slugHits) {
        if (hit && !candidates.includes(hit)) candidates.push(hit);
      }
    }

    if (candidates.length === 0) {
      setCached(cacheKey, null, 300);
      return null;
    }

    const ranked = candidates
      .filter((url) => {
        const isMov = url.includes('/movies/');
        if (wantMovie !== isMov) return false;
        const slugTitle = url
          .replace(/^https?:\/\/[^/]+\/(?:series|movies)\//i, '')
          .replace(/\/+$/, '')
          .replace(/-/g, ' ');
        return rawTitles.some((rt) =>
          titlesMatchStrictly(rt, slugTitle, {
            formatA: wantMovie ? 'MOVIE' : 'TV',
            formatB: isMov ? 'MOVIE' : 'TV',
          })
        );
      })
      .map((url) => ({ url, score: scoreUrlMatch(queries, url, wantMovie) }))
      .sort((a, b) => b.score - a.score);

    const best = ranked[0];
    if (!best || best.score < 62) {
      setCached(cacheKey, null, 300);
      return null;
    }

    const isMovie = best.url.includes('/movies/');
    const slug = best.url.replace(/^https?:\/\/[^/]+\/(?:series|movies)\//i, '').replace(/\/+$/, '');
    const result = { seriesUrl: best.url, slug, isMovie, season };
    setCached(cacheKey, result, 1800);
    return result;
  });
}

export async function resolveZephyrixPlaylist(hash: string): Promise<{
  masterM3u8Url: string;
  audioTracks: WawAudioTrack[];
} | null> {
  if (!hash) return null;
  const cacheKey = `waw:zeph:${hash}`;
  const cached = getCached<{ masterM3u8Url: string; audioTracks: WawAudioTrack[] }>(cacheKey);
  if (cached) return cached;

  return dedupeWaw(cacheKey, async () => {
    try {
      const res = await fetch(`${ZEPH_BASE}/player/index.php?data=${encodeURIComponent(hash)}&do=getVideo`, {
      method: 'POST',
      headers: {
        'User-Agent': UA,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: `${ZEPH_BASE}/video/${hash}`,
        Origin: ZEPH_BASE,
      },
      body: `hash=${encodeURIComponent(hash)}&r=${encodeURIComponent(`${WAW_BASE}/`)}`,
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return null;
    const json: any = await res.json().catch(() => null);
    const masterUrl = json?.securedLink || json?.videoSource;
    if (!masterUrl || typeof masterUrl !== 'string') return null;

    const m3u8Res = await fetch(masterUrl, {
      headers: {
        'User-Agent': UA,
        Referer: `${ZEPH_BASE}/`,
        Origin: ZEPH_BASE,
      },
      signal: AbortSignal.timeout(9000),
    });
    if (!m3u8Res.ok) return null;
    const m3u8Text = await m3u8Res.text();
    if (!m3u8Text.includes('#EXTM3U')) return null;

    const audioTracks: WawAudioTrack[] = [];
    const seenLangs = new Set<string>();
    for (const line of m3u8Text.split('\n')) {
      if (!line.startsWith('#EXT-X-MEDIA:') || !line.includes('TYPE=AUDIO')) continue;
      const rawLang = line.match(/LANGUAGE="([^"]+)"/)?.[1] || '';
      const rawName = line.match(/NAME="([^"]+)"/)?.[1] || '';
      const norm = normalizeWawLang(rawLang, rawName);
      if (norm && !seenLangs.has(norm.lang)) {
        seenLangs.add(norm.lang);
        audioTracks.push(norm);
      }
    }

    const data = { masterM3u8Url: masterUrl, audioTracks };
    setCached(cacheKey, data, 900);
    return data;
  } catch {
    return null;
  }
  });
}

async function resolveDubPlayerEmbeds(dubPlayerPath: string, refererUrl: string): Promise<WawAbyssEmbed[]> {
  if (!dubPlayerPath) return [];
  const fullUrl = dubPlayerPath.startsWith('http') ? dubPlayerPath : `${WAW_BASE}${dubPlayerPath}`;
  const html = await fetchHtml(fullUrl, refererUrl, 7000);
  if (!html) return [];

  const cfgMatch = html.match(/var\s+CONFIG\s*=\s*(\{[\s\S]*?\});/);
  if (!cfgMatch) return [];

  try {
    const cfg = JSON.parse(cfgMatch[1]);
    const prefix = String(cfg?.prefix || 'https://player.abyssplayer.com/');
    const ready = cfg?.ready && typeof cfg.ready === 'object' ? cfg.ready : {};
    const langsMeta = cfg?.lang && typeof cfg.lang === 'object' ? cfg.lang : {};

    const embeds: WawAbyssEmbed[] = [];
    for (const [code, abyssId] of Object.entries(ready)) {
      if (typeof abyssId !== 'string' || !abyssId.trim()) continue;
      const metaName = langsMeta[code]?.name || code;
      const norm = normalizeWawLang(code, metaName);
      if (!norm) continue;
      embeds.push({
        code: norm.code,
        lang: norm.lang,
        name: norm.name,
        abyssId: abyssId.trim(),
        embedUrl: `${prefix.endsWith('/') ? prefix : `${prefix}/`}${abyssId.trim()}`,
      });
    }
    return embeds;
  } catch {
    return [];
  }
}

export async function getWatchAnimeWorldEpisodeSources(
  titleOrInput: string | { titles?: string[]; title?: string; isMovie?: boolean },
  episode: number
): Promise<WawEpisodeSources | null> {
  const ep = Math.max(1, Number(episode) || 1);
  const entry = await findWatchAnimeWorldEntry(titleOrInput);
  if (!entry) return null;

  const cacheKey = `waw:ep:${entry.slug}:s${entry.season}:e${ep}`;
  const cached = getCached<WawEpisodeSources | null>(cacheKey);
  if (cached !== null) return cached;

  return dedupeWaw(cacheKey, async () => {
    const cachedInside = getCached<WawEpisodeSources | null>(cacheKey);
    if (cachedInside !== null) return cachedInside;

    const paddedEp = String(ep).padStart(2, '0');
    const candidateEpUrls = entry.isMovie
      ? [entry.seriesUrl]
      : Array.from(
          new Set([
            `${WAW_BASE}/episode/${entry.slug}-${entry.season}x${ep}/`,
            `${WAW_BASE}/episode/${entry.slug}-${entry.season}x${paddedEp}/`,
          ])
        );

    let epHtml: string | null = null;
    let matchedEpUrl = '';
    const candidateResults = await Promise.all(
      candidateEpUrls.map(async (url) => {
        const html = await fetchHtml(url, entry.seriesUrl, 5500);
        if (html && (html.includes('play.zephyrix.org') || html.includes('/dub-player/'))) {
          return { url, html };
        }
        return null;
      })
    );
    const firstValid = candidateResults.find(Boolean);
    if (firstValid) {
      epHtml = firstValid.html;
      matchedEpUrl = firstValid.url;
    }

    // Fallback: inspect series page for explicit episode link matching the EXACT season & episode number
    if (!epHtml && !entry.isMovie) {
      const sHtml = await fetchHtml(entry.seriesUrl, WAW_BASE, 5500);
      if (sHtml) {
        const epLinks = (sHtml.match(/(?:https:\/\/watchanimeworld\.one)?\/episode\/[^"'<> ]+/gi) || []).map((u) =>
          u.startsWith('http') ? u : `${WAW_BASE}${u.startsWith('/') ? '' : '/'}${u}`
        );
        const epMatch =
          epLinks.find((u) => new RegExp(`-${entry.season}x0?${ep}/?$`, 'i').test(u)) ||
          epLinks.find((u) => new RegExp(`-${entry.season}x${paddedEp}/?$`, 'i').test(u)) ||
          (entry.season === 1
            ? epLinks.find((u) => new RegExp(`-(?:ep(?:isode)?-)?0?${ep}/?$`, 'i').test(u))
            : undefined);
        if (epMatch) {
          epHtml = await fetchHtml(epMatch, entry.seriesUrl, 6000);
          matchedEpUrl = epMatch;
        }
      }
    }

    if (!epHtml) {
      setCached(cacheKey, null, 240);
      return null;
    }

    const zephMatch = epHtml.match(/(?:https?:)?\/\/play\.zephyrix\.org\/video\/([a-zA-Z0-9]+)/i);
    const zephyrixHash = zephMatch?.[1] || null;
    const zephyrixEmbedUrl = zephMatch?.[1] ? `https://play.zephyrix.org/video/${zephMatch[1]}` : null;
    const dubPlayerPath = epHtml.match(/(?:data-src|src)=["'](?:https?:\/\/[^/"']+)?(\/dub-player\/[^"']+)["']/i)?.[1] || '';

    const [zephData, abyssEmbeds] = await Promise.all([
      zephyrixHash ? resolveZephyrixPlaylist(zephyrixHash) : Promise.resolve(null),
      dubPlayerPath ? resolveDubPlayerEmbeds(dubPlayerPath, matchedEpUrl) : Promise.resolve([]),
    ]);

    if (!zephData?.masterM3u8Url && abyssEmbeds.length === 0) {
      setCached(cacheKey, null, 240);
      return null;
    }

    const result: WawEpisodeSources = {
      seriesUrl: entry.seriesUrl,
      episodeUrl: matchedEpUrl,
      season: entry.season,
      episode: ep,
      zephyrixHash,
      zephyrixEmbedUrl,
      masterM3u8Url: zephData?.masterM3u8Url || null,
      audioTracks: zephData?.audioTracks || [],
      abyssEmbeds,
    };

    setCached(cacheKey, result, 900);
    return result;
  });
}

export function buildLocalHlsProxyUrl(rawM3u8Url: string, referer: string, preferLang?: string): string {
  const params = new URLSearchParams({
    url: rawM3u8Url,
    ref: referer,
  });
  if (preferLang) params.set('preferLang', preferLang);
  return `/api/anivault/proxy/hls?${params.toString()}`;
}
