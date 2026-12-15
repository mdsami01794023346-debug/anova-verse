const PLACEHOLDER_TITLES = new Set([
  '',
  'loading',
  'loading anime',
  'loading anime...',
  'unknown',
  'unknown anime',
  'untitled',
  'n/a',
  'none',
  'null',
  'undefined',
]);

const SEQUEL_SUBTITLE_MARKERS = new Set([
  'shippuden',
  'shippuuden',
  'brotherhood',
  'alicization',
  'underworld',
  'eclipse',
  'ordinal',
  'progressive',
  'aria',
  'scherzo',
  'ggo',
  'alternative',
  'mugen',
  'entertainment',
  'swordsmith',
  'hashira',
  'infinity',
  'tybw',
  'thousand',
  'shibuya',
  'culling',
  'hidden',
  'inventory',
  'shadow',
  'arise',
  'boruto',
  'generations',
  'kai',
  'super',
  'daima',
  'gt',
  'zero',
  'after',
  'story',
  'climax',
  'final',
  'finals',
  'end',
  'returns',
  'reborn',
  're',
  'root',
  'tokyo',
  'deluxe',
  'remake',
  'rebuild',
  'awakening',
  'resurrection',
  'prelude',
  'encore',
  'side',
  'gaiden',
  'chronicle',
  'chronicles',
  'red',
  'stampede',
  'gold',
  'strong',
  'film',
  'movie',
  'ova',
  'ona',
  'special',
  'specials',
  'recap',
]);

const STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'with',
  'and',
  'or',
  'by',
  'from',
  'no',
  'wa',
  'ga',
  'wo',
  'ni',
  'de',
  'tv',
]);

export type NormalizedFormat = 'MOVIE' | 'OVA' | 'ONA' | 'SPECIAL' | 'TV' | null;

export interface TitleMetadata {
  raw: string;
  normalized: string;
  coreNormalized: string;
  season: number | null;
  part: number | null;
  hasZeroMarker: boolean;
  format: NormalizedFormat;
  subtitlePart: string;
  sequelMarkers: string[];
  allTokens: string[];
  coreTokens: string[];
}

export function isPlaceholderTitle(title?: string | null): boolean {
  const cleaned = String(title || '')
    .toLowerCase()
    .replace(/[.!?…]+/g, '')
    .trim();
  return PLACEHOLDER_TITLES.has(cleaned);
}

export function normalizeAnimeFormat(format?: string | null): NormalizedFormat {
  const f = String(format || '')
    .trim()
    .toUpperCase();
  if (!f) return null;
  if (f === 'MOVIE' || f === 'FILM' || f.includes('MOVIE')) return 'MOVIE';
  if (f === 'OVA') return 'OVA';
  if (f === 'ONA') return 'ONA';
  if (f === 'SPECIAL' || f === 'TV_SHORT') return 'SPECIAL';
  if (f === 'TV' || f === 'SERIES' || f === 'ANIME') return 'TV';
  return null;
}

function romanToNumber(roman: string): number | null {
  const map: Record<string, number> = {
    ii: 2,
    iii: 3,
    iv: 4,
    v: 5,
    vi: 6,
    vii: 7,
    viii: 8,
    ix: 9,
    x: 10,
  };
  return map[roman.toLowerCase()] ?? null;
}

export function normalizeTitleBasic(title: string): string {
  return String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\[(?:sub|dub|eng|english|hindi|tamil|telugu|multi|multi-audio|dual audio|uncensored|bd|hd|raw|completed)\]/gi, ' ')
    .replace(/\((?:sub|dub|eng|english|hindi|tamil|telugu|multi|multi-audio|dual audio|uncensored|bd|hd|raw|completed|tv)\)/gi, ' ')
    .replace(/[&+]/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9:\-\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractTitleMetadata(title: string, explicitFormat?: string | null): TitleMetadata {
  const raw = String(title || '').trim();
  const normalized = normalizeTitleBasic(raw);

  let format = normalizeAnimeFormat(explicitFormat);
  if (!format) {
    if (/\b(?:the\s+)?(?:movie|film|gekijouban)\b/i.test(normalized)) {
      format = 'MOVIE';
    } else if (/\bova\b/i.test(normalized)) {
      format = 'OVA';
    } else if (/\bona\b/i.test(normalized)) {
      format = 'ONA';
    } else if (/\bspecial(?:s)?\b/i.test(normalized)) {
      format = 'SPECIAL';
    }
  }

  let season: number | null = null;
  const sMatch =
    normalized.match(/\bseason\s*(\d{1,2})\b/i) ||
    normalized.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/i) ||
    normalized.match(/\bs(\d{1,2})\b/i);
  if (sMatch) {
    const parsed = parseInt(sMatch[1], 10);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 30) {
      season = parsed;
    }
  }

  let part: number | null = null;
  const pMatch =
    normalized.match(/\bpart\s*(\d{1,2})\b/i) ||
    normalized.match(/\bcour\s*(\d{1,2})\b/i);
  if (pMatch) {
    const parsed = parseInt(pMatch[1], 10);
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 20) {
      part = parsed;
    }
  }

  const trailingRomanMatch = normalized.match(/\b(ii|iii|iv|v|vi|vii|viii|ix|x)\b\s*$/i);
  if (season === null && trailingRomanMatch) {
    season = romanToNumber(trailingRomanMatch[1]);
  }

  const hasZeroMarker =
    /\b0\b/.test(normalized) && !/\b(?:re\s*zero|fate\s*zero|steins\s*gate\s*0|edens\s*zero|aldnoah\s*zero|zero\s*no)\b/i.test(normalized);

  const trailingNumMatch = normalized.match(/\s([2-9]|1\d)\s*$/);
  if (season === null && trailingNumMatch) {
    const n = parseInt(trailingNumMatch[1], 10);
    if (n >= 2 && n <= 15) {
      season = n;
    }
  }

  const colonIdx = normalized.indexOf(':');
  const subtitlePart =
    colonIdx >= 0
      ? normalized
          .slice(colonIdx + 1)
          .replace(/[^a-z0-9\s]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
      : '';

  const flat = normalized.replace(/[:\-]/g, ' ').replace(/\s+/g, ' ').trim();
  const allTokens = flat.split(' ').filter(Boolean);
  const sequelMarkers = Array.from(new Set(allTokens.filter((t) => SEQUEL_SUBTITLE_MARKERS.has(t))));

  let coreNorm = flat
    .replace(/\bseason\s*\d{1,2}\b/gi, ' ')
    .replace(/\b\d{1,2}(?:st|nd|rd|th)\s+season\b/gi, ' ')
    .replace(/\bs\d{1,2}\b/gi, ' ')
    .replace(/\b(?:part|cour)\s*\d{1,2}\b/gi, ' ')
    .replace(/\b(?:ii|iii|iv|v|vi|vii|viii|ix|x)\b\s*$/gi, ' ')
    .replace(/\b(?:the\s+)?(?:movie|film|ova|ona|specials?)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (season !== null && season >= 2 && season <= 15) {
    coreNorm = coreNorm.replace(new RegExp(`\\s+${season}$`), '').trim();
  }

  const coreTokens = coreNorm
    .split(' ')
    .filter((t) => t.length > 0 && !STOPWORDS.has(t));

  return {
    raw,
    normalized: flat,
    coreNormalized: coreNorm,
    season,
    part,
    hasZeroMarker,
    format,
    subtitlePart,
    sequelMarkers,
    allTokens,
    coreTokens,
  };
}

export interface StrictTitleMatchOptions {
  formatA?: string | null;
  formatB?: string | null;
  allowSeason1Default?: boolean;
}

export function titlesMatchStrictly(
  titleA?: string | null,
  titleB?: string | null,
  options: StrictTitleMatchOptions = {}
): boolean {
  if (!titleA || !titleB) return false;
  if (isPlaceholderTitle(titleA) || isPlaceholderTitle(titleB)) return false;

  const metaA = extractTitleMetadata(titleA, options.formatA);
  const metaB = extractTitleMetadata(titleB, options.formatB);

  if (!metaA.normalized || !metaB.normalized) return false;

  if (metaA.format && metaB.format) {
    if (metaA.format === 'MOVIE' && metaB.format !== 'MOVIE') return false;
    if (metaB.format === 'MOVIE' && metaA.format !== 'MOVIE') return false;
  } else if (
    (metaA.format === 'MOVIE' && !/\b(?:movie|film)\b/i.test(metaB.raw) && metaB.format === 'TV') ||
    (metaB.format === 'MOVIE' && !/\b(?:movie|film)\b/i.test(metaA.raw) && metaA.format === 'TV')
  ) {
    return false;
  }

  if (metaA.hasZeroMarker !== metaB.hasZeroMarker) return false;

  const allowS1Default = options.allowSeason1Default !== false;
  const effSeasonA = metaA.season ?? (allowS1Default ? 1 : null);
  const effSeasonB = metaB.season ?? (allowS1Default ? 1 : null);
  if (metaA.season !== null || metaB.season !== null) {
    if (effSeasonA !== effSeasonB) return false;
  }

  if (metaA.part !== null || metaB.part !== null) {
    const effPartA = metaA.part ?? 1;
    const effPartB = metaB.part ?? 1;
    if (effPartA !== effPartB) return false;
  }

  const markersA = new Set(metaA.sequelMarkers);
  const markersB = new Set(metaB.sequelMarkers);
  for (const m of markersA) {
    if (!markersB.has(m)) return false;
  }
  for (const m of markersB) {
    if (!markersA.has(m)) return false;
  }

  if (metaA.subtitlePart && metaB.subtitlePart) {
    const subA = metaA.subtitlePart.replace(/\bseason\s*\d+\b/gi, '').trim();
    const subB = metaB.subtitlePart.replace(/\bseason\s*\d+\b/gi, '').trim();
    if (subA && subB && subA !== subB && !subA.includes(subB) && !subB.includes(subA)) {
      return false;
    }
  }

  if (metaA.normalized === metaB.normalized) return true;
  if (metaA.coreNormalized && metaA.coreNormalized === metaB.coreNormalized) {
    return true;
  }

  const tokA = metaA.coreTokens.length > 0 ? metaA.coreTokens : metaA.allTokens;
  const tokB = metaB.coreTokens.length > 0 ? metaB.coreTokens : metaB.allTokens;
  if (tokA.length === 0 || tokB.length === 0) return false;

  if (tokA.length === 1 || tokB.length === 1) {
    return tokA.length === 1 && tokB.length === 1 && tokA[0] === tokB[0];
  }

  const setA = new Set(tokA);
  const setB = new Set(tokB);
  let overlap = 0;
  for (const t of setA) {
    if (setB.has(t)) overlap++;
  }

  const minLen = Math.min(setA.size, setB.size);
  const unionLen = new Set([...setA, ...setB]).size;
  const jaccard = unionLen > 0 ? overlap / unionLen : 0;
  const coverage = minLen > 0 ? overlap / minLen : 0;

  if (overlap >= 2 && coverage >= 0.8 && jaccard >= 0.6) {
    return true;
  }

  if (
    minLen >= 3 &&
    overlap === minLen &&
    jaccard >= 0.55 &&
    (metaA.coreNormalized.includes(metaB.coreNormalized) || metaB.coreNormalized.includes(metaA.coreNormalized))
  ) {
    return true;
  }

  return false;
}

export function titlesMatchAny(
  candidateTitle?: string | null,
  expectedTitles: Array<string | null | undefined> = [],
  options: StrictTitleMatchOptions = {}
): boolean {
  if (!candidateTitle || isPlaceholderTitle(candidateTitle)) return false;
  const validExpected = expectedTitles.filter((t): t is string => Boolean(t && !isPlaceholderTitle(t)));
  if (validExpected.length === 0) return false;
  return validExpected.some((exp) => titlesMatchStrictly(candidateTitle, exp, options));
}
