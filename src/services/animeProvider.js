import { getCustomAnimes } from '../lib/firebaseSync';
import { sanitizePosterUrl, sanitizeBannerUrl } from '../lib/api';
import { titlesMatchStrictly as strictTitleMatch, isPlaceholderTitle } from '../lib/animeMatch';
import { buildAnimeIdentityQueryParams } from '../lib/animeNavigation';

/**
 * Unified API Adapter Layer (`services/animeProvider.js`)
 *
 * Standardized Internal Schema:
 * {
 *   id: string,
 *   title: string,
 *   poster: string,
 *   banner?: string,
 *   type: 'movie' | 'series',
 *   network: 'disney-hotstar' | 'crunchyroll' | 'disney-channel' | 'hungama',
 *   language: string,
 *   episodes: [{ number: number, title: string, streamUrl: string, server: string, playbackType?: 'hls' | 'mp4' | 'iframe', language?: string }]
 * }
 */

export const NETWORKS = [
  {
    id: 'disney-hotstar',
    slug: 'disney-hotstar',
    name: 'Disney+ Hotstar',
    shortName: 'Disney+ hotstar',
    tagline: 'Exclusive anime streams, dark thrillers, and blockbuster theatrical films',
    accentColor: '#1f80e0',
    gradientFrom: '#04123b',
    gradientTo: '#09246b',
  },
  {
    id: 'crunchyroll',
    slug: 'crunchyroll',
    name: 'Crunchyroll',
    shortName: 'crunchyroll',
    tagline: 'Simulcasts, shounen hits, seasonal drops, and fan favorites',
    accentColor: '#F47521',
    gradientFrom: '#3d1904',
    gradientTo: '#1c0c04',
  },
  {
    id: 'disney-channel',
    slug: 'disney-channel',
    name: 'Disney Channel',
    shortName: 'Disney CHANNEL',
    tagline: 'Animated classics, family adventures, and Studio Ghibli wonders',
    accentColor: '#00A8E8',
    gradientFrom: '#03324d',
    gradientTo: '#051e30',
  },
  {
    id: 'hungama',
    slug: 'hungama',
    name: 'Hungama',
    shortName: 'hungama',
    tagline: 'Hindi dubbed legends, nostalgic action series, and all-time favorites',
    accentColor: '#FFB800',
    gradientFrom: '#3b2402',
    gradientTo: '#1e1202',
  },
  {
    id: 'netflix',
    slug: 'netflix',
    name: 'Netflix',
    shortName: 'NETFLIX',
    tagline: 'Original anime series, cyberpunk thrillers, and exclusive global premieres',
    accentColor: '#E50914',
    gradientFrom: '#3b0408',
    gradientTo: '#140204',
  },
  {
    id: 'prime-video',
    slug: 'prime-video',
    name: 'Prime Video',
    shortName: 'prime video',
    tagline: 'Acclaimed anime films, action sagas, and cult theatrical gems',
    accentColor: '#00A8E1',
    gradientFrom: '#04273b',
    gradientTo: '#071426',
  },
  {
    id: 'cartoon-network',
    slug: 'cartoon-network',
    name: 'Cartoon Network',
    shortName: 'CN',
    tagline: 'Iconic action cartoons, Dragon Ball battles, and classic TV favorites',
    accentColor: '#ffffff',
    gradientFrom: '#1f1f24',
    gradientTo: '#09090d',
  },
  {
    id: 'sony-yay',
    slug: 'sony-yay',
    name: 'Sony YAY!',
    shortName: 'Sony YAY!',
    tagline: 'Hindi & regional anime hits, Ninja adventures, and weekend marathons',
    accentColor: '#A855F7',
    gradientFrom: '#2d0b4f',
    gradientTo: '#130524',
  },
];

const NETWORK_ALIAS_MAP = {
  'disney-hotstar': 'disney-hotstar',
  'disney+ hotstar': 'disney-hotstar',
  'disney plus hotstar': 'disney-hotstar',
  hotstar: 'disney-hotstar',
  disneyplus: 'disney-hotstar',
  'disney+': 'disney-hotstar',
  crunchyroll: 'crunchyroll',
  cr: 'crunchyroll',
  funimation: 'crunchyroll',
  'disney-channel': 'disney-channel',
  'disney channel': 'disney-channel',
  disneychannel: 'disney-channel',
  'disney xd': 'disney-channel',
  disneyxd: 'disney-channel',
  cartoon: 'cartoon-network',
  cartoons: 'cartoon-network',
  'cartoon-network': 'cartoon-network',
  'cartoon network': 'cartoon-network',
  cartoonnetwork: 'cartoon-network',
  cn: 'cartoon-network',
  toonami: 'cartoon-network',
  hungama: 'hungama',
  'hungama tv': 'hungama',
  hungamatv: 'hungama',
  netflix: 'netflix',
  nf: 'netflix',
  'prime-video': 'prime-video',
  'prime video': 'prime-video',
  primevideo: 'prime-video',
  amazon: 'prime-video',
  'amazon prime': 'prime-video',
  'amazon prime video': 'prime-video',
  'sony-yay': 'sony-yay',
  'sony yay': 'sony-yay',
  'sony yay!': 'sony-yay',
  sonyyay: 'sony-yay',
  animax: 'sony-yay',
};

const NETWORK_KEYWORDS = {
  netflix: [
    'cyberpunk', 'edgerunners', 'castlevania', 'devilman', 'baki', 'kengan ashura',
    'seven deadly sins', 'nanatsu no taizai', 'beastars', 'pluto', 'delicious in dungeon',
    'dungeon meshi', 'sakamoto days', 'ranma', 'violet evergarden', 'great pretender',
    'komi can\'t communicate', 'blue box', 'dorohedoro', 'blue period', 'carole & tuesday',
    'aggregator', 'aggretsuko', 'neon genesis evangelion', 'a silent voice', 'bubble',
    'scott pilgrim', 'arcane', 'record of ragnarok', 'kakegurui', 'spriggan',
  ],
  'prime-video': [
    'chainsaw man', 'vinland saga', 'dororo', 'made in abyss', 'banana fish', 'look back',
    'wotakoi', 'kabaneri', 're:creators', 'psycho-pass', 'ghost in the shell', 'akira',
    'rebuild of evangelion', 'evangelion', 'blade of the immortal', 'inuyashiki',
    'grand blue', 'hello world', 'weathering with you', 'your name', 'suzume',
    'i want to eat your pancreas', 'jujutsu kaisen 0', 'the boy and the heron',
  ],
  'cartoon-network': [
    'dragon ball', 'dragon ball z', 'dragon ball super', 'broly', 'ben 10', 'teen titans',
    'adventure time', 'regular show', 'gumball', 'samurai jack', 'powerpuff girls', 'dexter',
    'johnny bravo', 'courage', 'scooby-doo', 'generator rex', 'transformers',
    'pokemon', 'pokémon', 'beyblade', 'bakugan', 'inazuma eleven', 'yu-gi-oh',
    'naruto', 'one piece', 'we bare bears', 'the loud house',
  ],
  'sony-yay': [
    'naruto', 'shippuden', 'boruto', 'shin-chan', 'shinchan', 'crayon shin', 'ninja hattori', 'kochikame',
    'perman', 'kiteretsu', 'jujutsu kaisen 0', 'paap-o-meter', 'obocchama', 'kicko',
    'honey bunny', 'taarak mehta', 'harry & bunnie', 'prince jai',
  ],
  hungama: [
    'shin-chan', 'shinchan', 'crayon shin', 'doraemon', 'stand by me',
    'ninja hattori', 'perman', 'kiteretsu', 'kochikame', 'lucky man', 'ultra b',
    'beyblade', 'pokemon', 'pokémon', 'digimon', 'inazuma eleven', 'chhota bheem',
    'motu patlu', 'roll no 21', 'oggy', 'bakugan', 'hantaro', 'kiteretsu daihyakka',
  ],
  'disney-channel': [
    'phineas and ferb', 'gravity falls', 'kim possible', 'ducktales', 'owl house',
    'amphibia', 'star vs', 'randy cunningham', 'kick buttowski', 'kid vs kat',
    'avatar: the last airbender', 'avatar the last airbender',
    'legend of korra', 'big hero 6', 'spirited away', 'howl\'s moving castle',
    'howls moving castle', 'princess mononoke', 'my neighbor totoro', 'ponyo',
    'kiki\'s delivery service', 'castle in the sky', 'nausicaa', 'milo murphy',
    'mickey mouse', 'jake and the never land pirates', 'soFIA the first',
  ],
  'disney-hotstar': [
    'bleach', 'thousand-year blood war', 'tokyo revengers', 'summer time rendering',
    'heavenly delusion', 'undead unluck', 'sand land', 'go! go! loser ranger',
    'code geass', 'mission: yozakura', 'ishura', 'black rock shooter',
    'star wars visions', 'marvel', 'parasyte', 'erased', 'monster', 'another',
    'overlord', 'your name', 'suzume', 'weathering with you', 'a silent voice',
    'i want to eat your pancreas', '5 centimeters per second', 'the garden of words',
    'the boy and the heron',
  ],
  crunchyroll: [
    'solo leveling', 'jujutsu kaisen', 'demon slayer', 'kimetsu no yaiba',
    'mugen train', 'attack on titan', 'frieren', 'kaiju no. 8', 'kaiju no 8',
    'dandadan', 'dan da dan', 'blue lock', 'bluelock', 'chainsaw man',
    'reze arc', 'one piece', 'spy x family', 'wind breaker', 'black clover',
    'vinland saga', 'hunter x hunter', 'fullmetal alchemist', 'haikyu',
    'my hero academia', 'mob psycho', 'hell\'s paradise', 'hells paradise',
    'oshi no ko', 'apothecary diaries', 'shangri-la frontier', 're:zero',
    'sword art online', 'that time i got reincarnated as a slime', 'mashle',
    'mushoku tensei', 'black torch', 'heaven official', 'kuroko',
    'gantz', 'arifureta', 'thunder 3',
  ],
};

const RENIME_NETWORK_SLUG_MAP = {
  hungama: 'hungama-tv',
  'sony-yay': 'sony-yay',
  'disney-hotstar': 'disney',
  'disney-channel': 'disney-channel',
  'cartoon-network': 'cartoon-network',
  crunchyroll: 'crunchyroll',
  netflix: 'netflix',
  'prime-video': 'prime-video',
};

function normalizeLangMatchKey(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/\[.*?\]|\(.*?\)/g, ' ')
    .replace(/\b(hindi|english|sub|dub|dual|multi[\s-]*audio|season\s*\d+|part\s*\d+|hd|4k)\b/g, ' ')
    .replace(/[^a-z0-9]/g, '');
}

let cachedRenimeLangIndex = null;
let cachedRenimeLangPromise = null;
const RENIME_LANG_INDEX_TTL_MS = 10 * 60 * 1000;

export async function getVerifiedRenimeLanguageIndex() {
  if (
    cachedRenimeLangIndex &&
    Date.now() - cachedRenimeLangIndex.fetchedAt < RENIME_LANG_INDEX_TTL_MS
  ) {
    return cachedRenimeLangIndex;
  }
  if (cachedRenimeLangPromise) return cachedRenimeLangPromise;

  cachedRenimeLangPromise = (async () => {
    try {
      const json = await fetchJsonWithTimeout('/api/renime/language-index', {}, 4500);
      const data = json?.data;
      if (data && typeof data === 'object') {
        const toSet = (arr) =>
          new Set((Array.isArray(arr) ? arr : []).map(normalizeLangMatchKey).filter((k) => k.length >= 2));
        cachedRenimeLangIndex = {
          hindiSet: toSet(data.hindiTitles),
          englishSet: toSet(data.englishTitles),
          hungamaSet: toSet(data.hungamaTitles),
          sonyYaySet: toSet(data.sonyYayTitles),
          fetchedAt: Date.now(),
        };
        return cachedRenimeLangIndex;
      }
    } catch {}
    return {
      hindiSet: new Set(),
      englishSet: new Set(),
      hungamaSet: new Set(),
      sonyYaySet: new Set(),
      fetchedAt: Date.now(),
    };
  })().finally(() => {
    cachedRenimeLangPromise = null;
  });

  return cachedRenimeLangPromise;
}

/**
 * Resolve any network slug/alias into a canonical network ID.
 */
export function resolveNetworkId(rawNetwork) {
  if (!rawNetwork) return null;
  const key = String(rawNetwork).trim().toLowerCase();
  if (NETWORK_ALIAS_MAP[key]) return NETWORK_ALIAS_MAP[key];
  const slug = key.replace(/[^a-z0-9+]+/g, '-').replace(/^-+|-+$/g, '');
  if (NETWORK_ALIAS_MAP[slug]) return NETWORK_ALIAS_MAP[slug];
  if (slug.includes('hotstar')) return 'disney-hotstar';
  if (slug.includes('crunchy')) return 'crunchyroll';
  if (slug.includes('disney') && slug.includes('channel')) return 'disney-channel';
  if (slug.includes('hungama')) return 'hungama';
  if (slug.includes('netflix')) return 'netflix';
  if (slug.includes('prime') || slug.includes('amazon')) return 'prime-video';
  if (slug.includes('cartoon-network') || slug === 'cn') return 'cartoon-network';
  if (slug.includes('sony') || slug.includes('yay')) return 'sony-yay';
  return null;
}

export function getNetworks() {
  return NETWORKS;
}

export function getNetworkById(networkId) {
  const resolved = resolveNetworkId(networkId) || 'crunchyroll';
  return NETWORKS.find((n) => n.id === resolved) || NETWORKS[1];
}

/**
 * Infer normalized media type ('movie' | 'series') from any API response.
 */
export function normalizeMediaType(raw) {
  if (!raw) return 'series';
  const rawType = String(raw.type || raw.format || raw.mediaType || '').trim().toLowerCase();
  if (rawType === 'movie' || rawType === 'film' || rawType === 'theatrical') {
    return 'movie';
  }
  if (raw.categories && (raw.categories.movies === true || raw.categories.movie === true)) {
    return 'movie';
  }
  const genres = Array.isArray(raw.genres)
    ? raw.genres.map((g) => String(g).toLowerCase())
    : typeof raw.genres === 'string'
    ? raw.genres.toLowerCase().split(/[,/|;]+/).map((s) => s.trim())
    : [];
  if (genres.some((g) => g === 'movie' || g === 'film')) {
    return 'movie';
  }
  return 'series';
}

/**
 * Automatic Network-Detection Helper
 * Maps shows to Disney+ Hotstar, Crunchyroll, Disney Channel, or Hungama using
 * explicit metadata, tags, studio/franchise keywords, and graceful deterministic fallback.
 */
export function detectNetwork(rawShow) {
  if (!rawShow || typeof rawShow !== 'object') return 'crunchyroll';

  // 1. Check explicit network / platform / streaming tags
  const explicitCandidates = [
    rawShow.network,
    rawShow.platform,
    rawShow.channel,
    rawShow.streamingOn,
    ...(Array.isArray(rawShow.networks) ? rawShow.networks : []),
    ...(Array.isArray(rawShow.tags) ? rawShow.tags : []),
  ];
  for (const cand of explicitCandidates) {
    const resolved = resolveNetworkId(cand);
    if (resolved) return resolved;
  }

  // 2. Check categories object
  if (rawShow.categories && typeof rawShow.categories === 'object') {
    for (const [k, v] of Object.entries(rawShow.categories)) {
      if (v === true) {
        const resolved = resolveNetworkId(k);
        if (resolved) return resolved;
      }
    }
    if (rawShow.categories.cartoon || rawShow.categories.cartoons || rawShow.categories['just-in-cartoons']) {
      return 'disney-channel';
    }
  }

  // 3. Keyword matching across title, alt titles, studio, genres, description
  const haystack = [
    rawShow.title,
    rawShow.titleEnglish,
    rawShow.titles?.english,
    rawShow.titles?.romaji,
    rawShow.name,
    rawShow.studio,
    Array.isArray(rawShow.studios) ? rawShow.studios.map((s) => s?.name || s).join(' ') : '',
    Array.isArray(rawShow.genres) ? rawShow.genres.join(' ') : rawShow.genres,
    rawShow.isCartoon ? 'cartoon' : '',
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  for (const netId of [
    'netflix',
    'prime-video',
    'cartoon-network',
    'sony-yay',
    'hungama',
    'disney-channel',
    'disney-hotstar',
    'crunchyroll',
  ]) {
    const kws = NETWORK_KEYWORDS[netId] || [];
    if (kws.some((kw) => haystack.includes(kw))) {
      return netId;
    }
  }

  // 4. Studio & Genre deterministic rules (zero random hash bucketing)
  const mediaType = normalizeMediaType(rawShow);
  const studioStr = String(rawShow.studio || rawShow.studios?.[0]?.name || '').toLowerCase();
  if (studioStr.includes('ghibli') || studioStr.includes('disney') || studioStr.includes('pixar')) {
    return 'disney-channel';
  }
  if (studioStr.includes('trigger') || studioStr.includes('wit') || studioStr.includes('science saru')) {
    return 'netflix';
  }
  if (studioStr.includes('mappa') || studioStr.includes('khara') || studioStr.includes('kinema')) {
    return 'prime-video';
  }
  if (studioStr.includes('comix wave') || studioStr.includes('kyoto animation') || studioStr.includes('lidenfilms')) {
    return 'disney-hotstar';
  }
  if (haystack.includes('disney') || haystack.includes('pixar')) {
    return 'disney-channel';
  }
  if (haystack.includes('kids') || haystack.includes('western animation') || haystack.includes('cartoon')) {
    return 'cartoon-network';
  }

  const genresStr = Array.isArray(rawShow.genres) ? rawShow.genres.join(' ').toLowerCase() : String(rawShow.genres || '').toLowerCase();
  if (genresStr.includes('sci-fi') || genresStr.includes('mecha') || genresStr.includes('cyberpunk')) {
    return 'netflix';
  }
  if (genresStr.includes('thriller') || genresStr.includes('mystery') || genresStr.includes('psychological')) {
    return 'disney-hotstar';
  }
  if (mediaType === 'movie') {
    return 'prime-video';
  }
  return 'crunchyroll';
}

/**
 * Determine secondary affiliated networks using explicit tags and deterministic keyword rules.
 */
function detectAffiliatedNetworks(rawShow, primaryNetwork) {
  const set = new Set([primaryNetwork]);
  const haystack = [
    rawShow?.title,
    rawShow?.titleEnglish,
    rawShow?.titles?.english,
    rawShow?.studio,
    Array.isArray(rawShow?.genres) ? rawShow.genres.join(' ') : rawShow?.genres,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (Array.isArray(rawShow?.networks)) {
    for (const n of rawShow.networks) {
      const r = resolveNetworkId(n);
      if (r) set.add(r);
    }
  }

  for (const netId of Object.keys(NETWORK_KEYWORDS)) {
    if (netId !== primaryNetwork && NETWORK_KEYWORDS[netId].some((kw) => haystack.includes(kw))) {
      set.add(netId);
    }
  }

  if (normalizeMediaType(rawShow) === 'movie') {
    if (primaryNetwork === 'disney-hotstar' && (haystack.includes('jujutsu') || haystack.includes('demon slayer') || haystack.includes('one piece'))) {
      set.add('crunchyroll');
    }
    if (primaryNetwork === 'prime-video' && (haystack.includes('your name') || haystack.includes('suzume') || haystack.includes('weathering'))) {
      set.add('netflix');
    }
    if (primaryNetwork === 'disney-channel' && (haystack.includes('ghibli') || haystack.includes('spirited away') || haystack.includes('howl'))) {
      set.add('netflix');
    }
  }
  return Array.from(set);
}

function safeSelfHostedApiUrl(envVal, fallback) {
  const raw = String(envVal || '').trim();
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        !/(?:^|\.)(?:railway\.app|vercel\.app)$/i.test(parsed.hostname)
      ) {
        return raw.replace(/\/+$/, '');
      }
    } catch {}
  }
  return fallback;
}

const PRIMARY_ANIVAULT_URL = safeSelfHostedApiUrl(
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_ANIVAULT_API_URL,
  'https://api.anova.cc.cd'
);
const BACKUP_ANIVAULT_URL = safeSelfHostedApiUrl(
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_ANIVAULT_BACKUP_URL,
  ''
);
const ANIVEXA_BACKUP_URL = safeSelfHostedApiUrl(
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_ANIVEXA_API_URL,
  'https://api2.anova.cc.cd'
);

const ANIVEXA_BLOCKED_PROVIDERS = new Set([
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

export function isPlaceholderServerLabel(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return true;
  return /^(?:anivexa(?:\s+api)?\s+unknown|api\s+unknown|unknown(?:\s+(?:title|server|api|source|provider))?|loading(?:\s+anime)?\.{0,3}|anime\s+stream|untitled(?:\s+anime)?|anime\s*#?\s*\d+|title\s*#?\s*\d+|undefined|null|none|n\/a)$/i.test(s);
}

export function sanitizeServerLabel(rawOrObj, fallback = 'Server') {
  const obj = rawOrObj && typeof rawOrObj === 'object' ? rawOrObj : { name: rawOrObj };
  const candidates = [
    obj.name,
    obj.serverName,
    obj.server,
    obj.label,
    obj.provider,
    obj.source,
    obj.sourceApiName,
  ];
  for (const cand of candidates) {
    if (typeof cand !== 'string') continue;
    const stripped = cand
      .replace(/anivexa\s*api\s*unknown/gi, '')
      .replace(/\bunknown\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (stripped && !isPlaceholderServerLabel(stripped)) {
      if (/^anivexa:/i.test(stripped)) {
        const tok = stripped.split(':')[1] || '';
        const cleanTok = formatProviderToken(tok);
        if (cleanTok) return cleanTok;
      }
      return stripped;
    }
  }
  const token = formatProviderToken(obj.provider || obj.source || obj.railwaySource || '');
  if (token) return token;
  if (fallback && !isPlaceholderServerLabel(fallback)) return fallback;
  return '';
}

function formatProviderToken(rawTok) {
  const clean = String(rawTok || '').trim().replace(/^ext:[^:]+:/i, '').replace(/^anivexa:/i, '').split(':')[0];
  if (!clean || isPlaceholderServerLabel(clean)) return '';
  const low = clean.toLowerCase();
  if (low === 'reanime') return 'ReAnime';
  if (low === 'animesalt') return 'AnimeSalt';
  if (low === 'kaa' || low === 'kickassanime') return 'KAA Stream';
  if (low === 'mmani') return 'MMani HD';
  if (low === 'animegg') return 'AnimeGG';
  if (low === 'animedunya') return 'AnimeDunya';
  if (low === 'megaplay') return 'MegaPlay';
  if (low === 'zokoanime') return 'ZokoAnime';
  if (low === 'desidub') return 'DesiDub';
  if (low === 'emnex') return 'Emnex';
  if (low === 'anikoto') return 'AniKoto';
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function toSafeHttpUrl(val) {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/')) {
    if (trimmed.includes('/api/anivault/proxy/') && !trimmed.includes('url=')) return '';
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {}
  return '';
}

function isBrokenUpstreamServerOrUrl(url, name = '', provider = '') {
  const lowUrl = String(url || '').trim().toLowerCase();
  const lowName = String(name || '').trim().toLowerCase();
  const lowProv = String(provider || '').trim().toLowerCase();
  if (
    lowUrl.includes('error=224003') ||
    lowUrl.includes('gdmirror') ||
    lowUrl.includes('gd_mirror') ||
    lowUrl.includes('gd-mirror') ||
    lowUrl.includes('drive.google') ||
    lowUrl.includes('docs.google') ||
    lowUrl.includes('cloudy') ||
    lowUrl.includes('upns') ||
    lowUrl.includes('animeheaven') ||
    (lowUrl.includes('/api/anivault/proxy/') && !lowUrl.includes('url='))
  ) {
    return true;
  }
  const combined = `${lowName} ${lowProv}`;
  if (/\b(anihq|aniwaves|anizone|pahenime|animenosub|animeonsen|anipm|animeheaven|gdmirror|gd_mirror|gd-mirror|upns|cloudy|kiwi stream)\b/i.test(combined)) {
    return true;
  }
  return false;
}

function titlesMatchStrictly(expectedTitle, actualTitle, options = {}) {
  if (!expectedTitle || !actualTitle) return true;
  if (isPlaceholderTitle(expectedTitle) || isPlaceholderTitle(actualTitle)) return false;
  return strictTitleMatch(expectedTitle, actualTitle, options);
}

function matchesRequestedAnimeAndEp({ anilistId, malId, title, format, ep, payload }) {
  if (!payload || typeof payload !== 'object') return false;
  const pEp = payload.episode ?? payload.ep;
  if (pEp !== undefined && pEp !== null && pEp !== '') {
    const numEp = Number(pEp);
    if (Number.isFinite(numEp) && numEp > 0 && numEp !== ep) return false;
  }
  const pAl = payload.anilistId ?? payload.al_id;
  if (anilistId && pAl && Number(pAl) > 0 && Number(pAl) !== Number(anilistId)) return false;
  const pMal = payload.malId ?? payload.mal_id;
  if (malId && pMal && Number(pMal) > 0 && Number(pMal) !== Number(malId)) return false;
  const pTitle = payload.animeTitle || payload.title || payload.anime;
  if (title && !isPlaceholderTitle(title) && typeof pTitle === 'string' && !isPlaceholderTitle(pTitle)) {
    if (!titlesMatchStrictly(title, pTitle, { formatA: format, formatB: payload.format || payload.type })) {
      return false;
    }
  }
  return true;
}

function collectDownloadEntries(rawPayload, fallbackLabel = 'Download') {
  const results = [];
  const seen = new Set();
  const pushDl = (label, rawUrl, quality, serverName) => {
    const url = toSafeHttpUrl(rawUrl);
    if (!url || seen.has(url.toLowerCase())) return;
    seen.add(url.toLowerCase());
    results.push({
      label: String(label || fallbackLabel || 'Download').trim() || 'Download',
      url,
      quality: quality ? String(quality) : undefined,
      serverName: serverName ? String(serverName) : undefined,
    });
  };

  const walkDl = (node, keyHint = '', parentName = '', depth = 0) => {
    if (!node || depth > 6) return;
    if (typeof node === 'string') {
      if (keyHint.toLowerCase().includes('download') || keyHint.toLowerCase().includes('link')) {
        pushDl(parentName || fallbackLabel, node, undefined, parentName);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walkDl(item, keyHint, parentName, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;

    const curName = node.serverName || node.name || node.server || parentName;
    if (typeof node.downloadUrl === 'string') pushDl(node.downloadLabel || node.label || curName || fallbackLabel, node.downloadUrl, node.quality, curName);
    if (typeof node.download_url === 'string') pushDl(node.downloadLabel || node.label || curName || fallbackLabel, node.download_url, node.quality, curName);
    if (typeof node.download === 'string') pushDl(node.label || curName || fallbackLabel, node.download, node.quality, curName);
    if (typeof node.url === 'string' && keyHint.toLowerCase().includes('download')) {
      pushDl(node.label || node.quality || curName || fallbackLabel, node.url, node.quality, curName);
    }

    for (const [k, v] of Object.entries(node)) {
      const kLow = k.toLowerCase();
      if (kLow === 'download' || kLow === 'downloads' || kLow === 'downloadlinks' || kLow === 'links') {
        walkDl(v, 'download', curName, depth + 1);
      } else if (v && typeof v === 'object' && depth < 3) {
        walkDl(v, keyHint, curName, depth + 1);
      }
    }
  };

  walkDl(rawPayload);
  return results;
}

const CLIENT_LANGUAGE_SPECS = [
  { lang: 'japanese', category: 'sub', label: 'Japanese (Sub)', shortLabel: 'Sub', type: 'sub', aliases: ['japanese', 'jpn', 'ja', 'jp', 'sub', 'raw', 'orig', 'original'] },
  { lang: 'english', category: 'englishDub', label: 'English Dub', shortLabel: 'English', type: 'dub', aliases: ['english', 'eng', 'en', 'en-us', 'en-gb', 'englishdub', 'engdub'] },
  { lang: 'hindi', category: 'hindiDub', label: 'Hindi Dub', shortLabel: 'Hindi', type: 'dub', aliases: ['hindi', 'hin', 'hi', 'hi-in', 'hindidub', 'desidub'] },
  { lang: 'korean', category: 'koreanDub', label: 'Korean Dub', shortLabel: 'Korean', type: 'dub', aliases: ['korean', 'kor', 'ko', 'ko-kr', 'koreandub'] },
  { lang: 'tamil', category: 'tamilDub', label: 'Tamil Dub', shortLabel: 'Tamil', type: 'dub', aliases: ['tamil', 'tam', 'ta', 'ta-in', 'tamildub'] },
  { lang: 'telugu', category: 'teluguDub', label: 'Telugu Dub', shortLabel: 'Telugu', type: 'dub', aliases: ['telugu', 'tel', 'te', 'te-in', 'telugudub'] },
  { lang: 'malayalam', category: 'malayalamDub', label: 'Malayalam Dub', shortLabel: 'Malayalam', type: 'dub', aliases: ['malayalam', 'mal', 'ml', 'ml-in', 'malayalamdub'] },
  { lang: 'bengali', category: 'bengaliDub', label: 'Bengali Dub', shortLabel: 'Bengali', type: 'dub', aliases: ['bengali', 'bangla', 'ben', 'bn', 'bn-in', 'bn-bd', 'bengalidub', 'bangladub'] },
  { lang: 'marathi', category: 'marathiDub', label: 'Marathi Dub', shortLabel: 'Marathi', type: 'dub', aliases: ['marathi', 'mar', 'mr', 'mr-in', 'marathidub'] },
  { lang: 'kannada', category: 'kannadaDub', label: 'Kannada Dub', shortLabel: 'Kannada', type: 'dub', aliases: ['kannada', 'kan', 'kn', 'kn-in', 'kannadadub'] },
  { lang: 'punjabi', category: 'punjabiDub', label: 'Punjabi Dub', shortLabel: 'Punjabi', type: 'dub', aliases: ['punjabi', 'pan', 'pa', 'punjabidub'] },
  { lang: 'gujarati', category: 'gujaratiDub', label: 'Gujarati Dub', shortLabel: 'Gujarati', type: 'dub', aliases: ['gujarati', 'guj', 'gu', 'gujaratidub'] },
  { lang: 'spanish', category: 'spanishDub', label: 'Spanish Dub', shortLabel: 'Spanish', type: 'dub', aliases: ['spanish', 'espanol', 'español', 'latino', 'castellano', 'spa', 'es', 'es-la', 'es-es', 'es-419', 'spanishdub'] },
  { lang: 'portuguese', category: 'portugueseDub', label: 'Portuguese Dub', shortLabel: 'Portuguese', type: 'dub', aliases: ['portuguese', 'portugues', 'português', 'dublado', 'por', 'pt', 'pt-br', 'pt-pt', 'portuguesedub'] },
  { lang: 'french', category: 'frenchDub', label: 'French Dub', shortLabel: 'French', type: 'dub', aliases: ['french', 'francais', 'français', 'vf', 'fre', 'fra', 'fr', 'fr-fr', 'frenchdub'] },
  { lang: 'german', category: 'germanDub', label: 'German Dub', shortLabel: 'German', type: 'dub', aliases: ['german', 'deutsch', 'ger', 'deu', 'de', 'de-de', 'germandub'] },
  { lang: 'italian', category: 'italianDub', label: 'Italian Dub', shortLabel: 'Italian', type: 'dub', aliases: ['italian', 'italiano', 'ita', 'it', 'it-it', 'italiandub'] },
  { lang: 'russian', category: 'russianDub', label: 'Russian Dub', shortLabel: 'Russian', type: 'dub', aliases: ['russian', 'rus', 'ru', 'ru-ru', 'russiandub'] },
  { lang: 'arabic', category: 'arabicDub', label: 'Arabic Dub', shortLabel: 'Arabic', type: 'dub', aliases: ['arabic', 'ara', 'ar', 'ar-sa', 'arabicdub'] },
  { lang: 'chinese', category: 'chineseDub', label: 'Chinese Dub', shortLabel: 'Chinese', type: 'dub', aliases: ['chinese', 'mandarin', 'cantonese', 'chi', 'zho', 'zh', 'zh-cn', 'zh-tw', 'cmn', 'chinesedub'] },
  { lang: 'indonesian', category: 'indonesianDub', label: 'Indonesian Dub', shortLabel: 'Indonesian', type: 'dub', aliases: ['indonesian', 'bahasa', 'ind', 'id', 'id-id', 'indonesiandub'] },
  { lang: 'thai', category: 'thaiDub', label: 'Thai Dub', shortLabel: 'Thai', type: 'dub', aliases: ['thai', 'tha', 'th', 'th-th', 'thaidub'] },
  { lang: 'vietnamese', category: 'vietnameseDub', label: 'Vietnamese Dub', shortLabel: 'Vietnamese', type: 'dub', aliases: ['vietnamese', 'vie', 'vi', 'vi-vn', 'vietnamesedub'] },
  { lang: 'turkish', category: 'turkishDub', label: 'Turkish Dub', shortLabel: 'Turkish', type: 'dub', aliases: ['turkish', 'turkce', 'türkçe', 'tur', 'tr', 'turkishdub'] },
  { lang: 'polish', category: 'polishDub', label: 'Polish Dub', shortLabel: 'Polish', type: 'dub', aliases: ['polish', 'polski', 'pol', 'pl', 'polishdub'] },
  { lang: 'multi', category: 'multiAudio', label: 'Multi-Audio', shortLabel: 'Multi-Audio', type: 'dub', aliases: ['multi', 'multi-audio', 'multiaudio', 'multi-dub', 'multidub', 'dual-audio', 'dualaudio'] },
];

const CLIENT_SPEC_BY_ALIAS = new Map();
for (const sp of CLIENT_LANGUAGE_SPECS) {
  CLIENT_SPEC_BY_ALIAS.set(sp.lang.toLowerCase(), sp);
  CLIENT_SPEC_BY_ALIAS.set(sp.category.toLowerCase(), sp);
  for (const al of sp.aliases) CLIENT_SPEC_BY_ALIAS.set(al.toLowerCase(), sp);
}

const CLIENT_LONG_NAME_KEYWORDS = [
  { re: /\bhindi\b|\bdesidub\b/i, lang: 'hindi' },
  { re: /\btamil\b/i, lang: 'tamil' },
  { re: /\btelugu\b/i, lang: 'telugu' },
  { re: /\bmalayalam\b/i, lang: 'malayalam' },
  { re: /\bbengali\b|\bbangla\b/i, lang: 'bengali' },
  { re: /\bmarathi\b/i, lang: 'marathi' },
  { re: /\bkannada\b/i, lang: 'kannada' },
  { re: /\bpunjabi\b/i, lang: 'punjabi' },
  { re: /\bgujarati\b/i, lang: 'gujarati' },
  { re: /\bkorean\b/i, lang: 'korean' },
  { re: /\bspanish\b|\bespa[nñ]ol\b|\blatino\b|\bcastellano\b/i, lang: 'spanish' },
  { re: /\bportuguese\b|\bportugu[eê]s\b|\bdublado\b/i, lang: 'portuguese' },
  { re: /\bfrench\b|\bfran[cç]ais\b/i, lang: 'french' },
  { re: /\bgerman\b|\bdeutsch\b/i, lang: 'german' },
  { re: /\bitalian\b|\bitaliano\b/i, lang: 'italian' },
  { re: /\brussian\b/i, lang: 'russian' },
  { re: /\barabic\b/i, lang: 'arabic' },
  { re: /\bchinese\b|\bmandarin\b|\bcantonese\b/i, lang: 'chinese' },
  { re: /\bindonesian\b|\bbahasa\b/i, lang: 'indonesian' },
  { re: /\bthai\b/i, lang: 'thai' },
  { re: /\bvietnamese\b/i, lang: 'vietnamese' },
  { re: /\bturkish\b|\bt[uü]rk[cç]e\b/i, lang: 'turkish' },
  { re: /\bpolish\b|\bpolski\b/i, lang: 'polish' },
  { re: /\bmulti[-\s]?audio\b|\bdual[-\s]?audio\b|\bmulti[-\s]?dub\b/i, lang: 'multi' },
  { re: /\benglish\b/i, lang: 'english' },
  { re: /\bjapanese\b/i, lang: 'japanese' },
];

const CLIENT_CODE_KEYWORDS = [
  { re: /\b(hin|hindi)\b/i, lang: 'hindi' },
  { re: /\b(tam|tamil)\b/i, lang: 'tamil' },
  { re: /\b(tel|telugu)\b/i, lang: 'telugu' },
  { re: /\b(mal|malayalam)\b/i, lang: 'malayalam' },
  { re: /\b(ben|bengali|bangla)\b/i, lang: 'bengali' },
  { re: /\b(mar|marathi)\b/i, lang: 'marathi' },
  { re: /\b(kan|kannada)\b/i, lang: 'kannada' },
  { re: /\b(kor|korean)\b/i, lang: 'korean' },
  { re: /\b(spa|spanish)\b/i, lang: 'spanish' },
  { re: /\b(por|portuguese)\b/i, lang: 'portuguese' },
  { re: /\b(fre|fra|french)\b/i, lang: 'french' },
  { re: /\b(ger|deu|german)\b/i, lang: 'german' },
  { re: /\b(ita|italian)\b/i, lang: 'italian' },
  { re: /\b(rus|russian)\b/i, lang: 'russian' },
  { re: /\b(ara|arabic)\b/i, lang: 'arabic' },
  { re: /\b(chi|zho|chinese)\b/i, lang: 'chinese' },
  { re: /\b(eng|english)\b/i, lang: 'english' },
  { re: /\b(jpn|japanese)\b/i, lang: 'japanese' },
];

export function getClientLanguageSpec(token) {
  const trimmed = String(token || '').trim().toLowerCase();
  if (!trimmed || trimmed === 'dub') return CLIENT_SPEC_BY_ALIAS.get('english');
  if (trimmed === 'sub') return CLIENT_SPEC_BY_ALIAS.get('japanese');
  if (CLIENT_SPEC_BY_ALIAS.has(trimmed)) return CLIENT_SPEC_BY_ALIAS.get(trimmed);
  const noDub = trimmed.replace(/[\s_-]*dub$/i, '').trim();
  if (noDub && CLIENT_SPEC_BY_ALIAS.has(noDub)) return CLIENT_SPEC_BY_ALIAS.get(noDub);
  const baseTag = trimmed.split(/[-_]/)[0];
  if (baseTag && CLIENT_SPEC_BY_ALIAS.has(baseTag)) return CLIENT_SPEC_BY_ALIAS.get(baseTag);
  const clean = (noDub || trimmed).replace(/[^a-z0-9]/g, '') || 'english';
  const root = clean.charAt(0).toUpperCase() + clean.slice(1);
  return { lang: clean, category: `${clean}Dub`, label: `${root} Dub`, shortLabel: root, type: 'dub', aliases: [clean] };
}

export function getClientDubLabel(categoryOrLang) {
  const low = String(categoryOrLang || '').trim().toLowerCase();
  if (low === 'embed' || low === 'embeds' || low === 'iframe') return 'Embed';
  if (low === 'sub' || low === 'japanese' || low === 'jpn' || low === 'ja') return 'Japanese (Sub)';
  return getClientLanguageSpec(low).label;
}

export function sortClientDubCategories(keys) {
  const order = CLIENT_LANGUAGE_SPECS.map((s) => s.category);
  return [...keys].sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
}

export function buildClientDubGroups(categories = {}) {
  const keys = Object.keys(categories || {}).filter(
    (k) => k !== 'embed' && k !== 'hls' && Array.isArray(categories[k]) && categories[k].length > 0
  );
  return sortClientDubCategories(keys).map((cat) => {
    const sp = getClientLanguageSpec(cat);
    return {
      category: cat,
      lang: sp.lang,
      label: sp.label,
      shortLabel: sp.shortLabel,
      type: sp.type,
      count: categories[cat].length,
    };
  });
}

function extractUrlLangHint(urlStr) {
  if (typeof urlStr !== 'string' || !urlStr) return '';
  const qIdx = urlStr.indexOf('?');
  if (qIdx === -1) return '';
  try {
    const sp = new URLSearchParams(urlStr.slice(qIdx + 1));
    return (sp.get('preferLang') || sp.get('lang') || sp.get('audio') || sp.get('dub') || '').trim();
  } catch {
    return '';
  }
}

export function detectLanguageAndCategory(raw, hintCategory = '', defaultType = 'dub') {
  const obj = raw && typeof raw === 'object' ? raw : { name: String(raw || '') };
  const rawCat = String(obj.category || hintCategory || '').trim();
  const lowCat = rawCat.toLowerCase();
  const rawName = String(obj.name || obj.serverName || obj.server || obj.label || obj.title || '').trim();
  const lowName = rawName.toLowerCase();
  const rawTypeField = String(obj.type || '').trim().toLowerCase();
  const urlLang = extractUrlLangHint(obj.hlsProxyUrl || obj.streamUrl || obj.url);

  const isEmbed =
    lowCat === 'embed' ||
    lowCat === 'embeds' ||
    lowCat === 'iframe' ||
    lowCat === 'iframes' ||
    lowName.includes('babastream') ||
    (String(obj.playbackType || obj.playbackMode || '').toLowerCase() === 'iframe' &&
      !lowCat.endsWith('dub') &&
      lowCat !== 'sub');

  const explicitFields = [
    obj.languageCode,
    obj.lang,
    obj.language,
    obj.locale,
    obj.audio,
    obj.audioType,
    obj.dub,
    obj.dubGroup,
    obj.version,
    urlLang,
    obj.category,
    hintCategory,
    obj.tag,
  ];

  let spec = null;
  for (const field of explicitFields) {
    if (typeof field !== 'string' || !field.trim()) continue;
    const trimmed = field.trim().toLowerCase();
    if (['hls', 'mp4', 'iframe', 'embed', 'embeds', 'dub', 'sub'].includes(trimmed)) continue;
    if (CLIENT_SPEC_BY_ALIAS.has(trimmed)) {
      spec = CLIENT_SPEC_BY_ALIAS.get(trimmed);
      break;
    }
    const baseTag = trimmed.split(/[-_\s]/)[0];
    if (baseTag && CLIENT_SPEC_BY_ALIAS.has(baseTag)) {
      spec = CLIENT_SPEC_BY_ALIAS.get(baseTag);
      break;
    }
    for (const { re, lang } of CLIENT_CODE_KEYWORDS) {
      if (re.test(trimmed)) {
        spec = getClientLanguageSpec(lang);
        break;
      }
    }
    if (spec) break;
    if (/^[a-z]{3,20}(?:-[a-z0-9]{2,4})?$/i.test(trimmed) && !/^(server|auto|ready|stream|backup|unknown|external|direct)$/i.test(trimmed)) {
      spec = getClientLanguageSpec(trimmed);
      break;
    }
  }

  if (!spec) {
    const haystack = [rawName, obj.tag, obj.dubGroup, obj.version, obj.dub, obj.audio, obj.provider, obj.railwaySource]
      .filter((v) => typeof v === 'string' && v.trim())
      .join(' ');
    for (const { re, lang } of CLIENT_LONG_NAME_KEYWORDS) {
      if (re.test(haystack)) {
        spec = getClientLanguageSpec(lang);
        break;
      }
    }
    if (!spec) {
      for (const { re, lang } of CLIENT_CODE_KEYWORDS) {
        if (re.test(haystack)) {
          spec = getClientLanguageSpec(lang);
          break;
        }
      }
    }
  }

  if (!spec) {
    const audioTok = String(obj.audio || obj.audioType || rawTypeField || lowCat || '').toLowerCase();
    const isDubHint =
      obj.isDub === true ||
      obj.dub === true ||
      audioTok === 'dub' ||
      audioTok === 'englishdub' ||
      lowCat === 'englishdub' ||
      lowCat === 'dub' ||
      /\(dub\)/i.test(rawName);
    const isSubHint = audioTok === 'sub' || audioTok === 'raw' || lowCat === 'sub' || /\(sub\)/i.test(rawName);
    if (isSubHint && !isDubHint) spec = CLIENT_SPEC_BY_ALIAS.get('japanese');
    else if (isDubHint) spec = CLIENT_SPEC_BY_ALIAS.get('english');
    else if (defaultType === 'sub') spec = CLIENT_SPEC_BY_ALIAS.get('japanese');
    else spec = CLIENT_SPEC_BY_ALIAS.get('english');
  }

  return {
    lang: spec.lang,
    category: isEmbed ? 'embed' : spec.category,
    langCategory: spec.category,
    label: isEmbed ? 'Embed' : spec.label,
    shortLabel: spec.shortLabel,
    type: spec.type,
    isEmbed,
  };
}

/**
 * Recursively collect EVERY server, dub option, embed server, and download link from nested API responses
 * without dropping ANY language, slicing, or overwriting entries.
 */
export function extractNormalizedServers(payload, options = {}) {
  const defaultType = options.type === 'sub' ? 'sub' : 'dub';
  const collected = [];
  const allDownloads = collectDownloadEntries(payload);
  const seenExactKeys = new Set();

  const classifyEntry = (raw, hintCategory) => {
    const cleanedName = sanitizeServerLabel(raw, '');
    const rawCat = String(raw.category || hintCategory || '').trim().toLowerCase();
    const rawProvCheck = String(raw.provider || raw.railwaySource || raw.source || '').trim();

    const embedUrl = toSafeHttpUrl(raw.embedUrl || raw.embed_url || (rawCat === 'embed' ? raw.url : ''));
    const hlsOrDirect = toSafeHttpUrl(raw.hlsProxyUrl || raw.streamUrl || raw.m3u8 || raw.mp4ProxyUrl || raw.mp4 || raw.url);
    const streamUrl = hlsOrDirect || embedUrl || '';

    if (isBrokenUpstreamServerOrUrl(streamUrl, cleanedName, rawProvCheck)) {
      return null;
    }

    const hasResolvableBackendId = Boolean(
      raw.isAv ||
      (!isPlaceholderServerLabel(raw.provider) && raw.provider) ||
      (!isPlaceholderServerLabel(raw.railwaySource) && raw.railwaySource)
    );
    if (!streamUrl && !hasResolvableBackendId) {
      return null;
    }

    const explicitPlayback = String(raw.playbackType || raw.playbackMode || '').trim().toLowerCase();
    const playbackType =
      rawCat === 'embed' ||
      rawCat === 'embeds' ||
      rawCat === 'iframe' ||
      cleanedName.toLowerCase().includes('babastream') ||
      explicitPlayback === 'iframe'
        ? 'iframe'
        : explicitPlayback === 'mp4'
        ? 'mp4'
        : explicitPlayback === 'hls'
        ? 'hls'
        : !raw.m3u8 && !raw.hlsProxyUrl && !raw.mp4 && !raw.mp4ProxyUrl && !raw.streamUrl && Boolean(embedUrl)
        ? 'iframe'
        : hlsOrDirect && hlsOrDirect.toLowerCase().includes('.mp4')
        ? 'mp4'
        : 'hls';

    const detected = detectLanguageAndCategory(
      { ...raw, name: cleanedName, streamUrl: hlsOrDirect || embedUrl || '' },
      hintCategory,
      defaultType
    );

    const displayName =
      cleanedName ||
      (detected.isEmbed ? 'Embed Server' : `${detected.shortLabel} Server`);
    if (isPlaceholderServerLabel(displayName)) {
      return null;
    }

    const dls = collectDownloadEntries(raw, displayName || 'Download');
    const primaryDownload = dls[0]?.url || toSafeHttpUrl(raw.downloadUrl || raw.download_url || raw.download) || null;
    const provider = !isPlaceholderServerLabel(rawProvCheck) ? rawProvCheck : displayName;
    const id = String(raw.id || `${detected.category}-${displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${collected.length}`);

    return {
      ...raw,
      id,
      name: displayName,
      category: detected.category,
      lang: detected.lang,
      type: detected.type,
      provider,
      playbackType,
      streamUrl,
      embedUrl: embedUrl || (playbackType === 'iframe' ? streamUrl : null),
      downloadUrl: primaryDownload,
      downloads: dls.length > 0 ? dls : primaryDownload ? [{ label: 'Download', url: primaryDownload }] : [],
      status: raw.status || 'ready',
    };
  };

  const pushUnique = (item) => {
    if (!item || !item.name || isPlaceholderServerLabel(item.name)) return;
    const dedupKey = [
      item.category,
      item.playbackType,
      item.name.trim().toLowerCase(),
      item.provider.trim().toLowerCase(),
      String(item.streamUrl || item.embedUrl || '').trim().toLowerCase(),
    ].join('::');

    if (seenExactKeys.has(dedupKey)) return;
    seenExactKeys.add(dedupKey);
    collected.push(item);
  };

  const walk = (node, hintCategory = '', depth = 0) => {
    if (!node || depth > 7) return;
    if (Array.isArray(node)) {
      for (const item of node) {
        if (typeof item === 'string') {
          const safeUrl = toSafeHttpUrl(item);
          if (safeUrl) {
            pushUnique(classifyEntry({ name: hintCategory === 'embed' ? 'Embed Server' : 'Stream Server', url: safeUrl }, hintCategory));
          } else if (item.trim() && !isPlaceholderServerLabel(item.trim())) {
            pushUnique(classifyEntry({ name: item.trim() }, hintCategory));
          }
        } else {
          walk(item, hintCategory, depth + 1);
        }
      }
      return;
    }
    if (typeof node !== 'object') return;

    const looksLikeServer =
      typeof node.name === 'string' ||
      typeof node.serverName === 'string' ||
      typeof node.server === 'string' ||
      typeof node.sourceId === 'string' ||
      typeof node.streamUrl === 'string' ||
      typeof node.hlsProxyUrl === 'string' ||
      typeof node.m3u8 === 'string' ||
      typeof node.embedUrl === 'string';

    if (looksLikeServer) {
      pushUnique(classifyEntry(node, hintCategory));
    }

    for (const [k, v] of Object.entries(node)) {
      if (!v || typeof v !== 'object') continue;
      const kLow = k.toLowerCase();
      if (/^(embed|embeds|iframe|iframes)$/i.test(kLow)) {
        walk(v, 'embed', depth + 1);
      } else if (/^(hls|servers|sources|streams|availableservers|links|data|categories|results|mirrors|videosources|backupservers|bycategory)$/i.test(kLow)) {
        walk(v, hintCategory, depth + 1);
      } else if (CLIENT_SPEC_BY_ALIAS.has(kLow) || /dub$/i.test(kLow)) {
        walk(v, getClientLanguageSpec(kLow).category, depth + 1);
      }
    }
  };

  walk(payload);

  // Build dynamic category buckets without dropping ANY language
  const categories = {
    sub: [],
    englishDub: [],
    hindiDub: [],
    koreanDub: [],
    embed: [],
  };
  const bucketSeen = new Map();
  const pushToBucket = (catKey, entry) => {
    if (!categories[catKey]) categories[catKey] = [];
    if (!bucketSeen.has(catKey)) bucketSeen.set(catKey, new Set());
    const ek = `${entry.name.trim().toLowerCase()}::${String(entry.provider || '').trim().toLowerCase()}::${String(entry.playbackType || '')}::${String(entry.embedUrl || entry.streamUrl || '').trim().toLowerCase()}`;
    if (bucketSeen.get(catKey).has(ek)) return;
    bucketSeen.get(catKey).add(ek);
    categories[catKey].push(entry);
  };

  for (const entry of collected) {
    pushToBucket(entry.category, entry);
    // Also surface language-tagged embeds / sub entries inside their true dub bucket
    const detected = detectLanguageAndCategory({
      name: entry.name,
      lang: entry.lang,
      tag: entry.tag,
      category: entry.category === 'embed' ? '' : entry.category,
      streamUrl: entry.streamUrl,
    });
    if (detected.langCategory !== 'sub' && detected.langCategory !== entry.category) {
      if (!(entry.category === 'sub' && detected.lang === 'japanese')) {
        pushToBucket(detected.langCategory, {
          ...entry,
          category: detected.langCategory,
          lang: detected.lang,
          type: 'dub',
        });
      }
    }
  }

  const embedRaw = collected.filter((s) => s.category === 'embed' || s.playbackType === 'iframe' || (Boolean(s.embedUrl) && !s.streamUrl));
  const embedUnique = [];
  const embedKeys = new Set();
  for (const eItem of embedRaw) {
    const ek = `${eItem.name.trim().toLowerCase()}::${String(eItem.embedUrl || eItem.streamUrl || '').trim().toLowerCase()}`;
    if (!embedKeys.has(ek)) {
      embedKeys.add(ek);
      embedUnique.push(eItem);
    }
  }
  categories.embed = embedUnique;
  const hls = collected.filter((s) => s.category !== 'embed' && s.playbackType !== 'iframe');

  const dubGroups = buildClientDubGroups(categories);
  const availableDubs = dubGroups.map((g) => g.category);

  return {
    all: collected,
    ...categories,
    hls,
    embed: embedUnique,
    downloads: allDownloads,
    hasSub: (categories.sub || []).length > 0,
    hasEnglishDub: (categories.englishDub || []).length > 0,
    hasHindiDub: (categories.hindiDub || []).length > 0,
    hasKoreanDub: (categories.koreanDub || []).length > 0,
    hasEmbed: embedUnique.length > 0,
    availableDubs,
    dubGroups,
  };
}

/**
 * Accurate multi-signal Hindi Dub availability detector across metadata, tracks, servers, and episodes.
 */
export function detectHindiAvailability(rawShow, extractedServers = null) {
  if (!rawShow || typeof rawShow !== 'object') return Boolean(extractedServers?.hasHindiDub);
  if (rawShow.hindiAvailable === true || rawShow.hasHindiDub === true || rawShow.categories?.['hindi-dubbed'] === true) {
    return true;
  }
  if (extractedServers?.hasHindiDub) return true;
  if (/\bhindi\b/i.test(String(rawShow.language || ''))) return true;

  const tracks = Array.isArray(rawShow.audioTracks) ? rawShow.audioTracks : Array.isArray(rawShow.availableLanguages) ? rawShow.availableLanguages : [];
  if (tracks.some((t) => /\b(hi|hin|hindi)\b/i.test(String(typeof t === 'string' ? t : t?.lang || t?.code || t?.name || '')))) {
    return true;
  }

  if (Array.isArray(rawShow.episodes)) {
    for (const ep of rawShow.episodes) {
      if (ep?.hindiAvailable === true || ep?.hasHindiDub === true) return true;
      if (ep?.videoSources?.hindi_dub?.url || ep?.videoSources?.hindi?.url) return true;
      const epServers = extractNormalizedServers(ep);
      if (epServers.hasHindiDub) return true;
    }
  }

  const rootServers = extractNormalizedServers(rawShow);
  return rootServers.hasHindiDub;
}

/**
 * Normalize an external episode entry preserving ALL servers, dubs, embeds, and download links.
 */
export function normalizeEpisode(rawEp, index = 0, fallbackServer = 'AniVault') {
  if (!rawEp || typeof rawEp !== 'object') {
    const num = index + 1;
    return {
      number: num,
      title: `Episode ${num}`,
      streamUrl: '',
      server: fallbackServer,
      playbackType: 'hls',
      servers: [],
      downloads: [],
    };
  }
  const num = Number(rawEp.number ?? rawEp.episodeNumber ?? rawEp.ep ?? index + 1) || index + 1;
  const extracted = extractNormalizedServers(rawEp);
  const streamUrl = String(
    rawEp.streamUrl ||
      rawEp.hlsProxyUrl ||
      rawEp.m3u8 ||
      rawEp.mp4ProxyUrl ||
      rawEp.mp4 ||
      rawEp.embedUrl ||
      rawEp.url ||
      rawEp.videoSources?.hindi_dub?.url ||
      rawEp.videoSources?.eng_dub?.url ||
      rawEp.videoSources?.sub?.url ||
      extracted.all[0]?.streamUrl ||
      ''
  ).trim();

  let playbackType = rawEp.playbackType || rawEp.playbackMode || '';
  if (!playbackType && streamUrl) {
    const lower = streamUrl.toLowerCase();
    if (lower.includes('.m3u8') || lower.includes('/proxy/hls')) playbackType = 'hls';
    else if (lower.includes('.mp4') || lower.includes('/proxy/video')) playbackType = 'mp4';
    else playbackType = 'iframe';
  }

  const downloads = extracted.downloads;
  const primaryDownload = downloads[0]?.url || toSafeHttpUrl(rawEp.downloadUrl || rawEp.download) || null;

  return {
    ...rawEp,
    number: num,
    episodeNumber: num,
    title: String(rawEp.title || `Episode ${num}`),
    streamUrl,
    server: sanitizeServerLabel(rawEp, extracted.all[0]?.name || fallbackServer) || fallbackServer,
    playbackType: playbackType || 'hls',
    language: rawEp.language ? String(rawEp.language) : undefined,
    subtitles: Array.isArray(rawEp.subtitles) ? rawEp.subtitles : [],
    servers: extracted.all,
    serverCategories: {
      ...Object.fromEntries(
        Object.entries(extracted).filter(([k, v]) => Array.isArray(v) && k !== 'all' && k !== 'downloads' && k !== 'availableDubs' && k !== 'dubGroups')
      ),
      sub: extracted.sub || [],
      englishDub: extracted.englishDub || [],
      hindiDub: extracted.hindiDub || [],
      koreanDub: extracted.koreanDub || [],
      embed: extracted.embed || [],
      hls: extracted.hls || [],
    },
    availableDubs: extracted.availableDubs || [],
    dubGroups: extracted.dubGroups || [],
    hindiAvailable: extracted.hasHindiDub || Boolean(rawEp.hindiAvailable || /\bhindi\b/i.test(String(rawEp.language || ''))),
    koreanAvailable: extracted.hasKoreanDub || Boolean(rawEp.koreanAvailable || /\b(korean|kor)\b/i.test(String(rawEp.language || ''))),
    downloadUrl: primaryDownload,
    downloads,
  };
}

function buildLanguageLabel(rawShow) {
  if (rawShow?.language && typeof rawShow.language === 'string' && rawShow.language.trim()) {
    return rawShow.language.trim();
  }
  if (Array.isArray(rawShow?.dubGroups) && rawShow.dubGroups.length > 0) {
    const labels = rawShow.dubGroups.map((g) => g.label || getClientDubLabel(g.category)).filter(Boolean);
    if (labels.length > 0) return labels.join(' / ');
  }
  const parts = [];
  if (rawShow?.subAvailable !== false) parts.push('Sub');
  if (rawShow?.dubAvailable === true) parts.push('English Dub');
  if (detectHindiAvailability(rawShow)) parts.push('Hindi Dub');
  if (rawShow?.koreanAvailable === true) parts.push('Korean Dub');
  if (Array.isArray(rawShow?.availableDubs)) {
    for (const cat of rawShow.availableDubs) {
      const lbl = getClientDubLabel(cat);
      if (lbl && !parts.includes(lbl)) parts.push(lbl);
    }
  }
  return parts.length > 0 ? parts.join(' / ') : 'Sub';
}

/**
 * Standardize any external API show response into the exact internal schema:
 * { id, title, poster, type ('movie' | 'series'), network, language, episodes: [{ number, title, streamUrl, server }] }
 */
export function normalizeShow(rawShow, providerId = 'anivault', providerName = 'AnOvA Live API', liveLangIndex = null) {
  if (!rawShow || typeof rawShow !== 'object') return null;

  const id = String(rawShow.id || rawShow.anilistId || rawShow.al_id || rawShow.malId || rawShow.mal_id || '').trim();
  const title = String(
    rawShow.titleEnglish ||
      rawShow.titles?.english ||
      rawShow.title ||
      rawShow.titles?.romaji ||
      rawShow.name ||
      ''
  ).trim();
  if (!id || !title || isPlaceholderServerLabel(title) || title.startsWith('Image ')) {
    return null;
  }

  const rawPoster = rawShow.images?.poster || rawShow.poster || rawShow.coverImage?.extraLarge || rawShow.coverImage?.large || rawShow.image || '';
  const rawBanner = rawShow.images?.banner || rawShow.banner || rawShow.bannerImage || rawPoster;
  const poster = sanitizePosterUrl(rawPoster, title, id);
  const banner = sanitizeBannerUrl(rawBanner, poster, title, id);
  const type = normalizeMediaType(rawShow);

  const rawEpisodes = Array.isArray(rawShow.episodes)
    ? rawShow.episodes
    : Array.isArray(rawShow.episodeList)
    ? rawShow.episodeList
    : [];
  const episodes = rawEpisodes.map((ep, idx) => normalizeEpisode(ep, idx, providerName));
  const episodesCount =
    typeof rawShow.episodes === 'number'
      ? rawShow.episodes
      : Number(rawShow.episodesCount || rawShow.episodes_count || episodes.length || (type === 'movie' ? 1 : 12));

  // Cross-tag real audio availability against verified ReNime Hindi / English / network sets
  const matchKeys = [
    normalizeLangMatchKey(title),
    normalizeLangMatchKey(rawShow.romajiTitle || rawShow.titles?.romaji),
    normalizeLangMatchKey(rawShow.titleEnglish || rawShow.titles?.english),
  ].filter((k) => k.length >= 2);

  const inHindiIndex = Boolean(liveLangIndex?.hindiSet && matchKeys.some((k) => liveLangIndex.hindiSet.has(k)));
  const inEnglishIndex = Boolean(liveLangIndex?.englishSet && matchKeys.some((k) => liveLangIndex.englishSet.has(k)));
  const inHungamaIndex = Boolean(liveLangIndex?.hungamaSet && matchKeys.some((k) => liveLangIndex.hungamaSet.has(k)));
  const inSonyYayIndex = Boolean(liveLangIndex?.sonyYaySet && matchKeys.some((k) => liveLangIndex.sonyYaySet.has(k)));

  const resolvedHindiAvailable = Boolean(detectHindiAvailability({ ...rawShow, episodes }) || inHindiIndex);
  const langStrLower = String(rawShow.language || '').toLowerCase();
  const resolvedDubAvailable =
    rawShow.dubAvailable === true ||
    inEnglishIndex ||
    /\b(english|eng\s*dub|multi[\s-]*audio)\b/i.test(langStrLower)
      ? true
      : rawShow.dubAvailable === false
      ? false
      : undefined;

  let network = detectNetwork(rawShow);
  if (inHungamaIndex && (!rawShow.network || rawShow.network === 'crunchyroll')) {
    network = 'hungama';
  } else if (inSonyYayIndex && (!rawShow.network || rawShow.network === 'crunchyroll')) {
    network = 'sony-yay';
  }
  const networks = detectAffiliatedNetworks(rawShow, network);
  if (inHungamaIndex && !networks.includes('hungama')) networks.push('hungama');
  if (inSonyYayIndex && !networks.includes('sony-yay')) networks.push('sony-yay');

  const language = buildLanguageLabel({
    ...rawShow,
    hindiAvailable: resolvedHindiAvailable,
    dubAvailable: resolvedDubAvailable,
    episodes,
  });

  const rawStudios = Array.isArray(rawShow.studios)
    ? rawShow.studios.map((s) => (typeof s === 'string' ? s : s?.name)).filter(Boolean)
    : (rawShow.studio ? [String(rawShow.studio)] : []);
  const director =
    rawShow.director ||
    (Array.isArray(rawShow.directors) && rawShow.directors[0]
      ? (typeof rawShow.directors[0] === 'string' ? rawShow.directors[0] : rawShow.directors[0]?.name)
      : undefined) ||
    undefined;

  return {
    id,
    title,
    romajiTitle: rawShow.romajiTitle || rawShow.titles?.romaji || undefined,
    japaneseTitle: rawShow.japaneseTitle || rawShow.titles?.native || undefined,
    poster,
    banner,
    type,
    format: type === 'movie' ? 'MOVIE' : (rawShow.format || 'TV'),
    network,
    networks,
    language,
    episodes,
    episodesCount,
    rating: rawShow.rating ? String(rawShow.rating) : undefined,
    year: rawShow.year || rawShow.seasonYear || rawShow.season_year,
    season_year: rawShow.season_year || rawShow.seasonYear || rawShow.year,
    season: rawShow.season || rawShow.premiered || undefined,
    duration: rawShow.duration || rawShow.episodeDuration || rawShow.runtime || undefined,
    genres: Array.isArray(rawShow.genres) ? rawShow.genres : [],
    studio: rawStudios[0] || rawShow.studio || undefined,
    studios: rawStudios.length > 0 ? rawStudios : undefined,
    director,
    relations: Array.isArray(rawShow.relations) ? rawShow.relations : undefined,
    watchOrder: Array.isArray(rawShow.watchOrder) ? rawShow.watchOrder : (Array.isArray(rawShow.relations) ? rawShow.relations : undefined),
    recommendations: Array.isArray(rawShow.recommendations) ? rawShow.recommendations : undefined,
    status: rawShow.status || (type === 'movie' ? 'Completed' : 'Streaming'),
    description: rawShow.description || rawShow.synopsis || '',
    anilistId: rawShow.anilistId || rawShow.al_id,
    al_id: rawShow.al_id || rawShow.anilistId,
    malId: rawShow.malId || rawShow.mal_id,
    mal_id: rawShow.mal_id || rawShow.malId,
    subAvailable: rawShow.subAvailable !== undefined ? Boolean(rawShow.subAvailable) : true,
    dubAvailable: resolvedDubAvailable,
    hindiAvailable: resolvedHindiAvailable,
    koreanAvailable: Boolean(rawShow.koreanAvailable || /\b(korean|kor)\b/i.test(String(rawShow.language || ''))),
    categories: rawShow.categories || {},
    provider: rawShow.provider,
    renimeProvider: rawShow.renimeProvider,
    providerId: rawShow.providerId || providerId,
    providerName: rawShow.providerName || providerName,
    source: rawShow.source || providerId,
  };
}

// =============================================================================
// PLUGGABLE PROVIDER ADAPTERS
// =============================================================================

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Default Active Provider: AnOvA Live API Adapter
 * Combines live AniVault (/api/anivault/*, /api/emnex/*) and ReNime (/api/renime/*) endpoints with custom Firebase DB.
 */
export const aniVaultProviderAdapter = {
  id: 'anivault',
  name: 'AnOvA Live API',
  baseUrl: PRIMARY_ANIVAULT_URL,
  priority: 1,

  async fetchCatalog({ query = '', type = 'ALL', network = '', page = 1, perPage = 50 } = {}) {
    const targetNet = network ? resolveNetworkId(network) : null;
    const isIndianTvNet = targetNet === 'hungama' || targetNet === 'sony-yay';
    const liveLangIndex = await getVerifiedRenimeLanguageIndex().catch(() => null);

    const pool = [];
    let upstreamHasMore = false;
    let totalCount = 0;

    const tagRenimeCategoryItems = (arr, netOverride = null, hindiFlag = true) =>
      (Array.isArray(arr) ? arr : []).map((raw) => ({
        ...raw,
        network: netOverride || raw?.network,
        networks: netOverride ? [netOverride] : raw?.networks,
        hindiAvailable: hindiFlag ? true : raw?.hindiAvailable,
        subAvailable: true,
        provider: 'renime',
        renimeProvider: 'animesalt',
      }));

    if (query && query.trim().length >= 2) {
      const [dirSearch, avSearch, emSearch] = await Promise.all([
        fetchJsonWithTimeout(`/api/anivault/directory?q=${encodeURIComponent(query.trim())}&page=${page}&perPage=${perPage}`),
        fetchJsonWithTimeout(`/api/anivault/search?q=${encodeURIComponent(query.trim())}&limit=30&page=${page}`),
        page === 1 ? fetchJsonWithTimeout(`/api/emnex/search?q=${encodeURIComponent(query.trim())}`) : Promise.resolve(null),
      ]);
      if (Array.isArray(dirSearch?.data)) {
        pool.push(...dirSearch.data);
        upstreamHasMore = Boolean(dirSearch?.pageInfo?.hasNextPage);
        totalCount = Number(dirSearch?.pageInfo?.total || 0);
      }
      if (Array.isArray(avSearch?.data)) {
        pool.push(...avSearch.data);
        if (avSearch?.pageInfo?.hasNextPage) upstreamHasMore = true;
        if (avSearch?.pageInfo?.total) totalCount = Math.max(totalCount, Number(avSearch.pageInfo.total));
      }
      if (Array.isArray(emSearch?.data)) pool.push(...emSearch.data);
    } else if (isIndianTvNet) {
      // Hungama & Sony YAY: strictly live ReNime network/kids/Hindi feeds (never random Japanese Sub-only directory pages)
      const renimeSlug = RENIME_NETWORK_SLUG_MAP[targetNet];
      const reqs = [
        renimeSlug
          ? fetchJsonWithTimeout(`/api/renime/category/network/${encodeURIComponent(renimeSlug)}?provider=animesalt&page=${page}`, {}, 6000)
          : Promise.resolve(null),
        fetchJsonWithTimeout(`/api/renime/category/language/hindi?provider=animesalt&page=${page}`, {}, 6000),
      ];
      if (page === 1) {
        reqs.push(fetchJsonWithTimeout('/api/renime/home?provider=animesalt', {}, 6000));
      }
      const [netCatJson, hindiCatJson, saltHomeJson] = await Promise.all(reqs);

      const netItems = Array.isArray(netCatJson?.data) ? netCatJson.data : [];
      pool.push(...tagRenimeCategoryItems(netItems, targetNet, true));

      const hindiItems = Array.isArray(hindiCatJson?.data) ? hindiCatJson.data : [];
      const matchingHindi = hindiItems.filter((item) => {
        const hay = String(item?.title || '').toLowerCase();
        return (NETWORK_KEYWORDS[targetNet] || []).some((kw) => hay.includes(kw));
      });
      pool.push(...tagRenimeCategoryItems(matchingHindi, targetNet, true));

      if (page === 1 && saltHomeJson?.data) {
        const cartoons = [
          ...(Array.isArray(saltHomeJson.data.cartoonSeries) ? saltHomeJson.data.cartoonSeries : []),
          ...(Array.isArray(saltHomeJson.data.cartoonFilms) ? saltHomeJson.data.cartoonFilms : []),
        ];
        if (targetNet === 'hungama') {
          pool.push(...tagRenimeCategoryItems(cartoons, 'hungama', true));
        } else {
          const matchingCartoons = cartoons.filter((c) => {
            const hay = String(c?.title || '').toLowerCase();
            return (NETWORK_KEYWORDS['sony-yay'] || []).some((kw) => hay.includes(kw));
          });
          pool.push(...tagRenimeCategoryItems(matchingCartoons, 'sony-yay', true));
        }
      }

      upstreamHasMore = Boolean(netCatJson?.hasNextPage) || Boolean(hindiCatJson?.hasNextPage && page < 15);
    } else if (targetNet) {
      // Standard networks (Crunchyroll, Netflix, Prime Video, Disney+ Hotstar, Disney Channel, Cartoon Network):
      // combine live ReNime category page + paginated AniVault directory pages with loop-until-filled pagination
      const renimeSlug = RENIME_NETWORK_SLUG_MAP[targetNet];
      const renimePromise = renimeSlug
        ? fetchJsonWithTimeout(`/api/renime/category/network/${encodeURIComponent(renimeSlug)}?provider=animesalt&page=${page}`, {}, 6000)
        : Promise.resolve(null);

      if (page === 1) {
        const [renimeNetJson, avCat, homeJson, movieGenreJson, dirPage1] = await Promise.all([
          renimePromise,
          fetchJsonWithTimeout('/api/anivault/catalogue'),
          fetchJsonWithTimeout('/api/emnex/home'),
          fetchJsonWithTimeout('/api/emnex/genre/Movie?page=1'),
          fetchJsonWithTimeout(`/api/anivault/directory?page=1&perPage=${perPage}&sort=popular`),
        ]);

        if (Array.isArray(renimeNetJson?.data)) {
          pool.push(...tagRenimeCategoryItems(renimeNetJson.data, targetNet, true));
        }
        if (Array.isArray(avCat?.data?.bulk)) pool.push(...avCat.data.bulk);
        if (Array.isArray(avCat?.data?.seasonal)) pool.push(...avCat.data.seasonal);
        if (Array.isArray(avCat?.data?.trending)) pool.push(...avCat.data.trending);
        if (homeJson?.data) {
          const d = homeJson.data;
          pool.push(
            ...(d.trending || []),
            ...(d.mostPopular || []),
            ...(d.newAdded || []),
            ...(d.completedAnimes || []),
            ...(d.mostFavoriteAnimes || []),
            ...(d.movies || [])
          );
        }
        if (Array.isArray(movieGenreJson?.data)) pool.push(...movieGenreJson.data);
        if (Array.isArray(dirPage1?.data)) pool.push(...dirPage1.data);

        upstreamHasMore = Boolean(
          renimeNetJson?.hasNextPage ||
          dirPage1?.pageInfo?.hasNextPage ||
          avCat?.data?.bulk?.length > 0
        );
      } else {
        const renimeNetJson = await renimePromise;
        if (Array.isArray(renimeNetJson?.data)) {
          pool.push(...tagRenimeCategoryItems(renimeNetJson.data, targetNet, true));
        }

        const dirStartPage = (page - 1) * 3 + 1;
        let dirHasNext = false;
        let matchedCount = pool.length;

        // Advance up to 4 upstream directory pages until enough shows match the active network
        for (let offset = 0; offset < 4; offset += 1) {
          const dirParams = new URLSearchParams({
            page: String(dirStartPage + offset),
            perPage: String(perPage),
            sort: 'popular',
          });
          if (type === 'MOVIES' || type === 'movie') {
            dirParams.set('type', 'MOVIE');
          }
          const dirPage = await fetchJsonWithTimeout(`/api/anivault/directory?${dirParams.toString()}`);
          const rows = Array.isArray(dirPage?.data) ? dirPage.data : [];
          if (rows.length === 0) {
            dirHasNext = false;
            break;
          }
          pool.push(...rows);
          for (const row of rows) {
            const net = detectNetwork(row);
            const nets = detectAffiliatedNetworks(row, net);
            if (net === targetNet || nets.includes(targetNet)) {
              matchedCount += 1;
            }
          }
          dirHasNext = Boolean(dirPage?.pageInfo?.hasNextPage);
          if (!dirHasNext || matchedCount >= 12) break;
        }

        upstreamHasMore = Boolean(renimeNetJson?.hasNextPage || dirHasNext);
      }
    } else if (page > 1) {
      const dirParams = new URLSearchParams({
        page: String(page + 1),
        perPage: String(perPage),
        sort: 'popular',
      });
      if (type === 'MOVIES' || type === 'movie') {
        dirParams.set('type', 'MOVIE');
      }
      const dirPage = await fetchJsonWithTimeout(`/api/anivault/directory?${dirParams.toString()}`);
      if (Array.isArray(dirPage?.data)) {
        pool.push(...dirPage.data);
        upstreamHasMore = Boolean(dirPage?.pageInfo?.hasNextPage);
        totalCount = Number(dirPage?.pageInfo?.total || 0);
      }
    } else {
      const [avCat, homeJson, movieGenreJson] = await Promise.all([
        fetchJsonWithTimeout('/api/anivault/catalogue'),
        fetchJsonWithTimeout('/api/emnex/home'),
        fetchJsonWithTimeout('/api/emnex/genre/Movie?page=1'),
      ]);

      if (Array.isArray(avCat?.data?.bulk)) {
        pool.push(...avCat.data.bulk);
        upstreamHasMore = true;
      }
      if (Array.isArray(avCat?.data?.seasonal)) pool.push(...avCat.data.seasonal);
      if (Array.isArray(avCat?.data?.trending)) pool.push(...avCat.data.trending);
      if (homeJson?.data) {
        const d = homeJson.data;
        pool.push(
          ...(d.trending || []),
          ...(d.mostPopular || []),
          ...(d.newAdded || []),
          ...(d.completedAnimes || []),
          ...(d.mostFavoriteAnimes || []),
          ...(d.movies || [])
        );
      }
      if (Array.isArray(movieGenreJson?.data)) {
        pool.push(...movieGenreJson.data);
      }
    }

    // 2. Custom Firebase DB shows (page 1 only, zero static catalog fallback injection)
    if (page === 1) {
      try {
        const customMap = await getCustomAnimes().catch(() => ({}));
        if (customMap && typeof customMap === 'object') {
          for (const item of Object.values(customMap)) {
            if (item && item.visibility !== 'draft') {
              pool.push(item);
            }
          }
        }
      } catch (_) {}
    }

    // Normalize every record into the unified schema and merge duplicates additively
    const normalizedMap = new Map();
    const seenTitleKeys = new Map();
    for (const raw of pool) {
      const norm = normalizeShow(raw, this.id, this.name, liveLangIndex);
      if (!norm) continue;
      const idKey = norm.id.toLowerCase();
      const formatTag = String(norm.type || norm.format || '').toLowerCase() === 'movie' ? '_movie' : '_series';
      const yearTag = norm.year ? `_${norm.year}` : '';
      const cleanTitle = norm.title.toLowerCase().replace(/[^a-z0-9]/g, '');
      const titleKey = cleanTitle.length >= 4 ? `${cleanTitle}${formatTag}${yearTag}` : '';

      const existingIdKey = normalizedMap.has(idKey) ? idKey : (titleKey ? seenTitleKeys.get(titleKey) : null);
      if (existingIdKey && normalizedMap.has(existingIdKey)) {
        const prev = normalizedMap.get(existingIdKey);
        const mergedHindi = Boolean(prev.hindiAvailable || norm.hindiAvailable);
        const mergedDub = prev.dubAvailable === true || norm.dubAvailable === true ? true : (prev.dubAvailable ?? norm.dubAvailable);
        normalizedMap.set(existingIdKey, {
          ...norm,
          ...prev,
          anilistId: prev.anilistId || norm.anilistId,
          malId: prev.malId || norm.malId,
          poster: prev.poster || norm.poster,
          banner: prev.banner || norm.banner,
          hindiAvailable: mergedHindi,
          dubAvailable: mergedDub,
          language: buildLanguageLabel({
            ...prev,
            hindiAvailable: mergedHindi,
            dubAvailable: mergedDub,
          }),
          provider: prev.provider || norm.provider,
          renimeProvider: prev.renimeProvider || norm.renimeProvider,
        });
        continue;
      }

      normalizedMap.set(idKey, norm);
      if (titleKey) seenTitleKeys.set(titleKey, idKey);
    }

    let items = Array.from(normalizedMap.values());

    if (targetNet) {
      items = items.filter((item) => item.network === targetNet || (Array.isArray(item.networks) && item.networks.includes(targetNet)));
    }

    if (type && type !== 'ALL') {
      const targetType = type === 'MOVIES' || type === 'movie' ? 'movie' : 'series';
      items = items.filter((item) => item.type === targetType);
    }

    if (query && query.trim()) {
      const qTokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      items = items.filter((item) => {
        const hay = [
          item.title,
          item.romajiTitle,
          item.japaneseTitle,
          ...(Array.isArray(item.genres) ? item.genres : []),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        const matchesAll = qTokens.every((tok) => hay.includes(tok));
        if (matchesAll) return true;
        const isLiveApiHit = item.source === 'anivault' || item.source === 'anivault-backup' || item.source === 'anivexa';
        return isLiveApiHit && qTokens.some((tok) => hay.includes(tok));
      });
    }

    const result = items;
    result.hasMore = Boolean(upstreamHasMore) || (Boolean(query) && totalCount > page * perPage);
    result.totalCount = totalCount || result.length;
    return result;
  },

  async fetchAnimeById(id, titleHint = '', hints = {}) {
    const cleanId = String(id || '').trim();
    if (!cleanId) return null;

    const qs = buildAnimeIdentityQueryParams({
      id: cleanId,
      anilistId: hints?.anilistId,
      malId: hints?.malId,
      title: titleHint || hints?.title || '',
      type: hints?.type || hints?.format,
    }).toString();
    const titleParam = qs ? `?${qs}` : '';
    const [detailRes, epRes] = await Promise.all([
      fetchJsonWithTimeout(`/api/anivault/anime/${encodeURIComponent(cleanId)}${titleParam}`),
      fetchJsonWithTimeout(`/api/anivault/anime/${encodeURIComponent(cleanId)}/episodes${titleParam}`),
    ]);

    const rawDetail =
      detailRes?.data ||
      (titleHint ? { id: cleanId, title: titleHint } : null);

    if (!rawDetail) return null;

    const merged = {
      ...rawDetail,
      id: cleanId,
      episodes: Array.isArray(epRes?.data) && epRes.data.length > 0 ? epRes.data : rawDetail.episodes,
    };
    return normalizeShow(merged, this.id, this.name);
  },

  async fetchEpisodeServers(showOrId, epNumber = 1, preferredLang = 'dub') {
    const id = typeof showOrId === 'string' ? showOrId : showOrId?.id;
    const rawTitle = typeof showOrId === 'object' ? showOrId?.title : '';
    const title = rawTitle && !isPlaceholderServerLabel(rawTitle) ? rawTitle.trim() : '';
    const anilistId = typeof showOrId === 'object' ? (showOrId?.anilistId || showOrId?.al_id) : undefined;
    const malId = typeof showOrId === 'object' ? (showOrId?.malId || showOrId?.mal_id) : undefined;
    const ep = Math.max(1, Number(epNumber) || 1);

    const params = new URLSearchParams();
    if (id) params.set('id', String(id));
    if (anilistId) params.set('anilistId', String(anilistId));
    if (malId) params.set('malId', String(malId));
    if (title) params.set('title', title);
    params.set('ep', String(ep));
    params.set('type', preferredLang === 'sub' ? 'sub' : 'dub');

    const catRes = await fetchJsonWithTimeout(`/api/anivault/categorized-servers?${params.toString()}`, {}, 11000);
    if (!catRes?.success) return null;
    if (!matchesRequestedAnimeAndEp({ anilistId, malId, title, ep, payload: catRes })) return null;

    const extracted = extractNormalizedServers(catRes, { type: preferredLang === 'sub' ? 'sub' : 'dub' });
    const mergeServerLists = (primary = [], secondary = []) => {
      const merged = [];
      const seen = new Set();
      for (const srv of [...(Array.isArray(primary) ? primary : []), ...(Array.isArray(secondary) ? secondary : [])]) {
        if (!srv) continue;
        const cleanName = sanitizeServerLabel(srv, '');
        if (!cleanName || isPlaceholderServerLabel(cleanName)) continue;
        const checkUrl = String(srv.embedUrl || srv.streamUrl || srv.url || '').trim();
        if (isBrokenUpstreamServerOrUrl(checkUrl, cleanName, srv.provider || '')) continue;
        const sanitizedSrv = cleanName !== srv.name ? { ...srv, name: cleanName } : srv;
        const key = `${String(sanitizedSrv.provider || '').trim().toLowerCase()}::${cleanName.toLowerCase()}::${String(sanitizedSrv.playbackType || '').toLowerCase()}::${checkUrl.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(sanitizedSrv);
      }
      return merged;
    };

    const rawCats = catRes.categories || {};
    const allCatKeys = Array.from(
      new Set([
        ...Object.keys(rawCats),
        ...Object.keys(extracted).filter((k) => !['all', 'downloads', 'hasSub', 'hasEnglishDub', 'hasHindiDub', 'hasKoreanDub', 'hasEmbed', 'availableDubs', 'dubGroups'].includes(k)),
      ])
    ).filter((k) => k !== 'hls');

    const mergedCategories = {
      sub: [],
      englishDub: [],
      hindiDub: [],
      koreanDub: [],
      embed: [],
    };
    for (const catKey of allCatKeys) {
      mergedCategories[catKey] = mergeServerLists(rawCats[catKey], extracted[catKey]);
    }
    mergedCategories.hls = mergeServerLists(rawCats.hls, extracted.hls);
    const mergedDownloads = Array.isArray(catRes.episodeDownloads) && catRes.episodeDownloads.length > 0
      ? catRes.episodeDownloads
      : extracted.downloads;

    const dubGroups = buildClientDubGroups(mergedCategories);
    const availableDubs = dubGroups.map((g) => g.category);

    return {
      ...catRes,
      categories: mergedCategories,
      episodeDownloads: mergedDownloads,
      hasSub: (mergedCategories.sub || []).length > 0,
      hasEnglishDub: (mergedCategories.englishDub || []).length > 0,
      hasDub: dubGroups.some((g) => g.type === 'dub' && g.count > 0),
      hasHindiDub: Boolean(catRes.hasHindiDub || extracted.hasHindiDub || (mergedCategories.hindiDub || []).length > 0),
      hasKoreanDub: Boolean(catRes.hasKoreanDub || extracted.hasKoreanDub || (mergedCategories.koreanDub || []).length > 0),
      hasTamilDub: Boolean((mergedCategories.tamilDub || []).length > 0),
      hasTeluguDub: Boolean((mergedCategories.teluguDub || []).length > 0),
      hasEmbed: Boolean(catRes.hasEmbed || extracted.hasEmbed || (mergedCategories.embed || []).length > 0),
      availableDubs,
      dubGroups,
    };
  },

  async resolveEpisodeStream(showOrId, epNumber = 1, preferredLang = 'dub') {
    const id = typeof showOrId === 'string' ? showOrId : showOrId?.id;
    const title = typeof showOrId === 'object' ? showOrId?.title : '';
    const anilistId = typeof showOrId === 'object' ? (showOrId?.anilistId || showOrId?.al_id) : undefined;
    const malId = typeof showOrId === 'object' ? (showOrId?.malId || showOrId?.mal_id) : undefined;
    const ep = Math.max(1, Number(epNumber) || 1);

    // 1. If show already carries explicit episode servers or streamUrl, extract ALL servers & downloads first
    if (typeof showOrId === 'object' && Array.isArray(showOrId?.episodes)) {
      const epMatch = showOrId.episodes.find((e) => Number(e.number) === ep);
      if (epMatch?.streamUrl) {
        const extracted = extractNormalizedServers(epMatch, { type: preferredLang === 'sub' ? 'sub' : 'dub' });
        return {
          streamUrl: epMatch.streamUrl,
          embedUrl: epMatch.embedUrl || null,
          downloadUrl: epMatch.downloadUrl || extracted.downloads[0]?.url || null,
          downloads: extracted.downloads,
          playbackMode: epMatch.playbackType || 'hls',
          server: epMatch.server || showOrId.providerName || 'External API',
          language: epMatch.language || showOrId.language || 'Dub',
          subtitles: epMatch.subtitles || [],
          categories: {
            sub: extracted.sub,
            englishDub: extracted.englishDub,
            hindiDub: extracted.hindiDub,
            koreanDub: extracted.koreanDub,
            embed: extracted.embed,
            hls: extracted.hls,
          },
        };
      }
    }

    // 2. Otherwise query live AniVault categorized servers & resolve stream strictly within the requested language
    const catRes = await this.fetchEpisodeServers(showOrId, ep, preferredLang);
    if (!catRes?.categories) return null;

    const cats = catRes.categories;
    const prefLower = String(preferredLang || '').trim().toLowerCase();
    const prefSpec = getClientLanguageSpec(!prefLower || prefLower === 'dub' ? 'english' : prefLower);
    const matchingEmbeds = (cats.embed || []).filter((s) =>
      prefSpec.type === 'sub' ? s.type === 'sub' || s.lang === 'japanese' : s.lang === prefSpec.lang
    );
    const candidates = [
      ...(Array.isArray(cats[prefSpec.category]) ? cats[prefSpec.category] : []),
      ...matchingEmbeds,
    ];

    for (const srv of candidates) {
      const res = await fetchJsonWithTimeout(
        '/api/anivault/resolve-server',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id,
            anilistId,
            malId,
            serverId: srv.id,
            provider: srv.provider,
            category: srv.category,
            lang: srv.lang,
            title,
            ep,
            type: srv.type === 'sub' ? 'sub' : 'dub',
            embedUrl: srv.embedUrl,
            downloadUrl: srv.downloadUrl,
          }),
        },
        11000
      );
      if (res?.success && res?.data?.streamUrl) {
        if (!matchesRequestedAnimeAndEp({ anilistId, malId, title, ep, payload: res.data })) continue;
        const resolvedName = sanitizeServerLabel(
          { name: res.data.serverName || res.data.server, provider: srv.provider },
          srv.name
        );
        if (!resolvedName || isBrokenUpstreamServerOrUrl(res.data.streamUrl, resolvedName, srv.provider)) continue;
        return {
          streamUrl: res.data.streamUrl,
          embedUrl: res.data.embedUrl || srv.embedUrl || null,
          downloadUrl: res.data.downloadUrl || srv.downloadUrl || catRes.episodeDownloads?.[0]?.url || null,
          downloads: res.data.downloads || srv.downloads || catRes.episodeDownloads || [],
          playbackMode: res.data.playbackMode || srv.playbackType || 'hls',
          server: resolvedName,
          language: res.data.detectedLanguage || srv.lang,
          subtitles: res.data.subtitles || [],
          categories: cats,
          episodeDownloads: catRes.episodeDownloads || [],
        };
      }
    }

    return null;
  },
};

/**
 * Backup Provider 1: Optional Secondary AniVault Mirror
 * Additive backup/failover ONLY — preserves full catalog/pagination/dubs if primary fails or returns empty.
 */
export const aniVaultBackupAdapter = {
  id: 'anivault-backup',
  name: 'AniVault Mirror Backup',
  baseUrl: BACKUP_ANIVAULT_URL,
  priority: 20,

  async fetchCatalog({ query = '', type = 'ALL', network = '', page = 1 } = {}) {
    const cleanBase = BACKUP_ANIVAULT_URL.replace(/\/+$/, '');
    if (!cleanBase) return [];
    const pool = [];
    let hasMore = false;
    let totalCount = 0;

    if (query && query.trim().length >= 2) {
      const avSearch = await fetchJsonWithTimeout(`${cleanBase}/api/search?q=${encodeURIComponent(query.trim())}&limit=30`, {}, 6500);
      if (Array.isArray(avSearch?.data)) pool.push(...avSearch.data);
      else if (Array.isArray(avSearch?.results)) pool.push(...avSearch.results);
      else if (Array.isArray(avSearch)) pool.push(...avSearch);
    } else {
      const seasonRes = await fetchJsonWithTimeout(`${cleanBase}/api/anilist/season?page=${page}`, {}, 6500);
      const list = Array.isArray(seasonRes?.data)
        ? seasonRes.data
        : Array.isArray(seasonRes?.media)
        ? seasonRes.media
        : Array.isArray(seasonRes)
        ? seasonRes
        : [];
      pool.push(...list);
      hasMore = list.length >= 10 && page < 20;
      totalCount = Number(seasonRes?.pageInfo?.total || list.length);
    }

    const normalizedMap = new Map();
    for (const raw of pool) {
      const norm = normalizeShow(raw, this.id, this.name);
      if (norm && !normalizedMap.has(norm.id.toLowerCase())) {
        normalizedMap.set(norm.id.toLowerCase(), norm);
      }
    }
    let items = Array.from(normalizedMap.values());
    if (network) {
      const targetNet = resolveNetworkId(network);
      if (targetNet) items = items.filter((item) => item.network === targetNet || item.networks?.includes(targetNet));
    }
    if (type && type !== 'ALL') {
      const targetType = type === 'MOVIES' || type === 'movie' ? 'movie' : 'series';
      items = items.filter((item) => item.type === targetType);
    }
    const result = items;
    result.hasMore = hasMore || (!query && page < 20 && items.length > 0);
    result.totalCount = totalCount || result.length;
    return result;
  },

  async fetchAnimeById(id, titleHint = '') {
    const cleanBase = BACKUP_ANIVAULT_URL.replace(/\/+$/, '');
    if (!cleanBase) return null;
    const cleanId = String(id || '').trim();
    if (!cleanId) return null;
    const idParam = /^\d+$/.test(cleanId) ? `anilistId=${cleanId}` : `id=${encodeURIComponent(cleanId)}`;
    const json = await fetchJsonWithTimeout(`${cleanBase}/api/anilist/anime?${idParam}`, {}, 6500);
    const raw = json?.data || json?.anime || (json?.id || json?.title ? json : null);
    if (!raw && !titleHint) return null;
    return normalizeShow({ ...(raw || { id: cleanId, title: titleHint }), id: cleanId }, this.id, this.name);
  },

  async fetchEpisodeServers(showOrId, epNumber = 1, _preferredLang = 'dub') {
    const cleanBase = BACKUP_ANIVAULT_URL.replace(/\/+$/, '');
    if (!cleanBase) return null;
    const anilistId = typeof showOrId === 'object' ? (showOrId?.anilistId || showOrId?.al_id) : (/^\d+$/.test(String(showOrId)) ? Number(showOrId) : undefined);
    const malId = typeof showOrId === 'object' ? (showOrId?.malId || showOrId?.mal_id) : undefined;
    const rawTitle = typeof showOrId === 'object' ? showOrId?.title : '';
    const title = rawTitle && !isPlaceholderServerLabel(rawTitle) ? rawTitle.trim() : '';
    const ep = Math.max(1, Number(epNumber) || 1);
    if (!anilistId && !malId) return null;

    const idQ = anilistId ? `anilistId=${anilistId}` : `malId=${malId}`;
    const [mpSubRes, mpDubRes, akSubRes, akDubRes, zokoSubRes, zokoDubRes, desiRes] = await Promise.all([
      fetchJsonWithTimeout(`${cleanBase}/api/servers?${idQ}&ep=${ep}&type=sub&source=megaplay`, {}, 5500),
      fetchJsonWithTimeout(`${cleanBase}/api/servers?${idQ}&ep=${ep}&type=dub&source=megaplay`, {}, 5500),
      fetchJsonWithTimeout(`${cleanBase}/api/servers?${idQ}&ep=${ep}&type=sub&source=anikoto`, {}, 5500),
      fetchJsonWithTimeout(`${cleanBase}/api/servers?${idQ}&ep=${ep}&type=dub&source=anikoto`, {}, 5500),
      fetchJsonWithTimeout(`${cleanBase}/api/watch?${idQ}&ep=${ep}&type=sub&source=zokoanime`, {}, 5500),
      fetchJsonWithTimeout(`${cleanBase}/api/watch?${idQ}&ep=${ep}&type=dub&source=zokoanime`, {}, 5500),
      fetchJsonWithTimeout(`${cleanBase}/api/servers?${idQ}&ep=${ep}&type=all&source=desidub`, {}, 5500),
    ]);

    const syntheticPayload = {
      sub: [],
      englishDub: [],
      hindiDub: [],
      koreanDub: [],
      embed: [],
    };
    const pushIntoBucket = (catKey, entry) => {
      if (!syntheticPayload[catKey]) syntheticPayload[catKey] = [];
      syntheticPayload[catKey].push(entry);
    };

    const pushIfValid = (res, bucketKey, defaultProv) => {
      if (!res || !matchesRequestedAnimeAndEp({ anilistId, malId, title, ep, payload: res })) return;
      const ext = extractNormalizedServers(res, { type: bucketKey === 'sub' ? 'sub' : 'dub' });
      for (const s of ext.all || []) {
        const rawSrvName = String(s.name || '').trim();
        const isAnikotoHd = defaultProv === 'anikoto' && /^hd-\d+$/i.test(rawSrvName);
        const provStr =
          defaultProv === 'anikoto' && rawSrvName
            ? `anikoto:${rawSrvName}`
            : s.provider && !isPlaceholderServerLabel(s.provider)
            ? s.provider
            : defaultProv;
        const entry = {
          ...s,
          name: isAnikotoHd ? `${rawSrvName} (AniKoto)` : s.name,
          provider: provStr,
          isAv: s.playbackType !== 'iframe',
        };
        if (entry.category === 'embed') {
          pushIntoBucket('embed', entry);
        } else if (entry.category && entry.category !== 'hls') {
          pushIntoBucket(entry.category, entry);
        } else {
          pushIntoBucket(bucketKey, { ...entry, category: bucketKey });
        }
      }
      if ((res.hlsProxyUrl || res.m3u8) && (ext.all || []).length === 0) {
        pushIntoBucket(bucketKey, {
          name: formatProviderToken(defaultProv),
          provider: `${defaultProv}:${bucketKey === 'sub' ? 'japanese' : 'english'}`,
          category: bucketKey,
          type: bucketKey === 'sub' ? 'sub' : 'dub',
          lang: bucketKey === 'sub' ? 'japanese' : 'english',
          playbackType: 'hls',
          embedUrl: res.embedUrl || null,
          downloadUrl: res.downloadUrl || null,
          isAv: true,
        });
      }
    };

    pushIfValid(mpSubRes, 'sub', 'megaplay');
    pushIfValid(mpDubRes, 'englishDub', 'megaplay');
    pushIfValid(akSubRes, 'sub', 'anikoto');
    pushIfValid(akDubRes, 'englishDub', 'anikoto');
    pushIfValid(zokoSubRes, 'sub', 'zokoanime');
    pushIfValid(zokoDubRes, 'englishDub', 'zokoanime');
    pushIfValid(desiRes, 'hindiDub', 'desidub');

    const normalized = extractNormalizedServers(syntheticPayload);
    const categories = {
      sub: normalized.sub || [],
      englishDub: normalized.englishDub || [],
      hindiDub: normalized.hindiDub || [],
      koreanDub: normalized.koreanDub || [],
      embed: normalized.embed || [],
      hls: normalized.hls || [],
    };
    for (const grp of normalized.dubGroups || []) {
      if (!categories[grp.category]) {
        categories[grp.category] = normalized[grp.category] || [];
      }
    }
    const dubGroups = buildClientDubGroups(categories);
    if (dubGroups.length === 0 && categories.embed.length === 0) return null;

    return {
      success: true,
      episode: ep,
      anilistId,
      malId,
      categories,
      episodeDownloads: normalized.downloads || [],
      hasSub: (categories.sub || []).length > 0,
      hasEnglishDub: (categories.englishDub || []).length > 0,
      hasDub: dubGroups.some((g) => g.type === 'dub' && g.count > 0),
      hasHindiDub: (categories.hindiDub || []).length > 0,
      hasKoreanDub: (categories.koreanDub || []).length > 0,
      hasTamilDub: (categories.tamilDub || []).length > 0,
      hasTeluguDub: (categories.teluguDub || []).length > 0,
      hasEmbed: (categories.embed || []).length > 0,
      availableDubs: dubGroups.map((g) => g.category),
      dubGroups,
    };
  },

  async resolveEpisodeStream(showOrId, epNumber = 1, preferredLang = 'dub') {
    const cleanBase = BACKUP_ANIVAULT_URL.replace(/\/+$/, '');
    if (!cleanBase) return null;
    const anilistId = typeof showOrId === 'object' ? (showOrId?.anilistId || showOrId?.al_id) : (/^\d+$/.test(String(showOrId)) ? Number(showOrId) : undefined);
    const malId = typeof showOrId === 'object' ? (showOrId?.malId || showOrId?.mal_id) : undefined;
    const title = typeof showOrId === 'object' ? showOrId?.title : '';
    const ep = Math.max(1, Number(epNumber) || 1);
    const prefLower = String(preferredLang || '').trim().toLowerCase();
    const spec = getClientLanguageSpec(!prefLower || prefLower === 'dub' ? 'english' : prefLower);
    const typeMode = spec.type;
    const isRegionalIndian = ['hindi', 'tamil', 'telugu', 'malayalam', 'bengali', 'marathi', 'kannada', 'punjabi', 'gujarati'].includes(spec.lang);
    const sourcesToTry = isRegionalIndian ? ['desidub'] : ['megaplay', 'zokoanime'];

    for (const source of sourcesToTry) {
      if (!anilistId && !malId) break;
      const idQ = anilistId ? `anilistId=${anilistId}` : `malId=${malId}`;
      const json = await fetchJsonWithTimeout(`${cleanBase}/api/watch?${idQ}&ep=${ep}&type=${typeMode}&source=${source}`, {}, 7500);
      if (!json || !matchesRequestedAnimeAndEp({ anilistId, malId, title, ep, payload: json })) continue;
      const rawUrl = json.hlsProxyUrl || json.streamUrl || json.m3u8 || json.mp4ProxyUrl || json.embedUrl;
      if (!rawUrl) continue;
      const absUrl = String(rawUrl).startsWith('/') ? `${cleanBase}${rawUrl}` : String(rawUrl);
      const srvName = sanitizeServerLabel({ name: json.server || json.serverName, provider: source }, formatProviderToken(source));
      if (!srvName || isBrokenUpstreamServerOrUrl(absUrl, srvName, source)) continue;
      const playbackMode = json.playbackMode || (absUrl.includes('.mp4') ? 'mp4' : absUrl.includes('.m3u8') || absUrl.includes('/proxy/hls') ? 'hls' : 'iframe');
      return {
        streamUrl: playbackMode === 'hls' && !absUrl.includes('/api/anivault/proxy/hls')
          ? `/api/anivault/proxy/hls?url=${encodeURIComponent(absUrl)}&preferLang=${encodeURIComponent(spec.lang)}`
          : absUrl,
        embedUrl: json.embedUrl || null,
        downloadUrl: toSafeHttpUrl(json.downloadUrl) || null,
        downloads: collectDownloadEntries(json, srvName),
        playbackMode,
        server: srvName,
        language: spec.lang,
        subtitles: Array.isArray(json.subtitles) ? json.subtitles : [],
      };
    }
    return null;
  },
};

/**
 * Backup Provider 2: Anivexa Self-Hosted API (`https://api2.anova.cc.cd`)
 * Additive backup/supplement ONLY — never overwrites primary results.
 * Uses clean provider names (never "Anivexa API unknown") and strict show/episode checks.
 */
const ANIVEXA_FAST_SUBSET = ['reanime', 'animesalt', 'kaa', 'mmani', 'animedunya'];

export const anivexaBackupAdapter = {
  id: 'anivexa-backup',
  name: 'Anivexa Backup API',
  baseUrl: ANIVEXA_BACKUP_URL,
  priority: 30,

  async fetchCatalog({ query = '', type = 'ALL', network = '', page = 1 } = {}) {
    const cleanBase = ANIVEXA_BACKUP_URL.replace(/\/+$/, '');
    const endpoint = query && query.trim().length >= 2
      ? `${cleanBase}/search?q=${encodeURIComponent(query.trim())}&page=${page}`
      : `${cleanBase}/trending?page=${page}`;
    const json = await fetchJsonWithTimeout(endpoint, {}, 6000);
    if (!json) return [];
    const rawList = Array.isArray(json.results)
      ? json.results
      : Array.isArray(json.data)
      ? json.data
      : Array.isArray(json)
      ? json
      : [];
    let items = rawList.map((raw) => normalizeShow(raw, this.id, this.name)).filter(Boolean);
    if (network) {
      const targetNet = resolveNetworkId(network);
      if (targetNet) items = items.filter((s) => s.network === targetNet || s.networks?.includes(targetNet));
    }
    if (type && type !== 'ALL') {
      const targetType = type === 'MOVIES' || type === 'movie' ? 'movie' : 'series';
      items = items.filter((s) => s.type === targetType);
    }
    items.hasMore = Boolean(json.hasNextPage || (items.length >= 10 && page < 20));
    items.totalCount = Number(json.total || items.length);
    return items;
  },

  async fetchAnimeById(id, titleHint = '') {
    const cleanBase = ANIVEXA_BACKUP_URL.replace(/\/+$/, '');
    const cleanId = String(id || '').trim();
    if (!cleanId) return null;
    if (/^\d+$/.test(cleanId)) {
      const info = await fetchJsonWithTimeout(`${cleanBase}/episodes/reanime/${cleanId}`, {}, 5500);
      const m = info?.mappings;
      if (m && (m.title || m.romaji)) {
        return normalizeShow({ ...m, id: cleanId, anilistId: Number(cleanId) }, this.id, this.name);
      }
    }
    if (titleHint) {
      const searchJson = await fetchJsonWithTimeout(`${cleanBase}/search?q=${encodeURIComponent(titleHint)}`, {}, 5500);
      const list = Array.isArray(searchJson?.results) ? searchJson.results : Array.isArray(searchJson?.data) ? searchJson.data : [];
      const matched = list.find((it) => titlesMatchStrictly(titleHint, it.title || it.name));
      if (matched) return normalizeShow({ ...matched, id: cleanId }, this.id, this.name);
    }
    return null;
  },

  async fetchEpisodeServers(showOrId, epNumber = 1) {
    const anilistId = typeof showOrId === 'object' ? (showOrId?.anilistId || showOrId?.al_id) : (/^\d+$/.test(String(showOrId)) ? Number(showOrId) : undefined);
    const rawTitle = typeof showOrId === 'object' ? showOrId?.title : '';
    const title = rawTitle && !isPlaceholderServerLabel(rawTitle) ? rawTitle.trim() : '';
    const ep = Math.max(1, Number(epNumber) || 1);
    if (!anilistId) return null;

    const cleanBase = ANIVEXA_BACKUP_URL.replace(/\/+$/, '');
    const batchConfigs = [
      { providers: ['reanime', 'animesalt'], timeoutMs: 5200 },
      { providers: ['mmani', 'animedunya'], timeoutMs: 5200 },
      { providers: ['kaa'], timeoutMs: 8200 },
    ];
    const settledBatches = await Promise.all(
      batchConfigs.map(({ providers, timeoutMs }) =>
        fetchJsonWithTimeout(`${cleanBase}/episodes/${providers.join('/')}/${anilistId}`, {}, timeoutMs)
      )
    );
    const validResponses = settledBatches.filter((r) => r && typeof r === 'object');
    if (validResponses.length === 0) return null;

    const mapBundle = validResponses.find((r) => r.mappings) || validResponses[0];
    const mappingId = mapBundle.mappings?.id ?? mapBundle.mappings?.aniId;
    if (mappingId && Number(mappingId) !== Number(anilistId)) return null;
    const mappingTitles = [
      mapBundle.mappings?.title,
      mapBundle.mappings?.romaji,
      ...(Array.isArray(mapBundle.mappings?.synonyms) ? mapBundle.mappings.synonyms : []),
    ].filter((t) => typeof t === 'string' && t.trim() && !isPlaceholderServerLabel(t));
    if (title && mappingTitles.length > 0 && !mappingTitles.some((mt) => titlesMatchStrictly(title, mt))) return null;

    const mergedBlocks = {};
    for (const res of validResponses) {
      for (const prov of ANIVEXA_FAST_SUBSET) {
        if (res[prov] && typeof res[prov] === 'object' && !mergedBlocks[prov]) {
          mergedBlocks[prov] = res[prov];
        }
      }
    }

    const expandedTitles = Array.from(new Set([title, ...mappingTitles].filter(Boolean)));
    const categories = {
      sub: [],
      englishDub: [],
      hindiDub: [],
      koreanDub: [],
      embed: [],
    };
    const pushCat = (catKey, item) => {
      if (!categories[catKey]) categories[catKey] = [];
      if (!categories[catKey].some((x) => x.id === item.id)) {
        categories[catKey].push(item);
      }
    };
    const discoveredDownloads = [];
    const multiWatchProbes = [];

    for (const prov of ANIVEXA_FAST_SUBSET) {
      if (ANIVEXA_BLOCKED_PROVIDERS.has(prov)) continue;
      const block = mergedBlocks[prov];
      if (!block || typeof block !== 'object' || block.error) continue;
      const meta = block.meta || {};
      const matchedById = String(meta.matchedBy || '').toLowerCase() === 'anilist-id' && Number(mappingId) === Number(anilistId);
      if (!matchedById && expandedTitles.length > 0 && meta.title && !expandedTitles.some((t) => titlesMatchStrictly(t, meta.title))) continue;

      const label = formatProviderToken(prov);
      if (!label) continue;

      const epsObj = block.episodes || {};
      for (const audioKey of Object.keys(epsObj)) {
        const epArr = Array.isArray(epsObj[audioKey]) ? epsObj[audioKey] : [];
        const matchEp = epArr.find((e) => Number(e?.number ?? e?.ep) === ep && typeof e?.id === 'string' && e.id.trim());
        if (!matchEp) continue;

        const watchPath = matchEp.id.startsWith('watch/')
          ? `/${matchEp.id}`
          : matchEp.id.startsWith('/watch/')
          ? matchEp.id
          : `/watch/${encodeURIComponent(prov)}/${anilistId}/${encodeURIComponent(audioKey)}/${encodeURIComponent(matchEp.id)}`;

        const shouldUnpack = prov === 'animesalt' || prov === 'animedunya' || /^(multi|all|hindi|indian)$/i.test(audioKey);
        if (shouldUnpack) {
          multiWatchProbes.push(
            (async () => {
              const watchJson = await fetchJsonWithTimeout(`${cleanBase}${watchPath}`, {}, 4500);
              if (!watchJson || !matchesRequestedAnimeAndEp({ anilistId, title, ep, payload: watchJson })) return;
              const streams = Array.isArray(watchJson.streams) ? watchJson.streams : [];
              if (streams.length === 0 && watchJson.stream_url) {
                streams.push({ url: watchJson.stream_url, type: 'hls', server: watchJson.server });
              }
              streams.forEach((st, idx) => {
                const rawUrl = toSafeHttpUrl(st?.url || '');
                const rawEmbed = toSafeHttpUrl(st?.embed || '');
                const targetUrl = rawUrl || rawEmbed;
                if (!targetUrl || isBrokenUpstreamServerOrUrl(targetUrl, st?.server || '', prov)) return;

                const detected = detectLanguageAndCategory(
                  {
                    languageCode: st?.languageCode,
                    language: st?.language,
                    lang: st?.lang,
                    dub: st?.dub,
                    audio: st?.audio,
                    locale: st?.locale,
                    version: st?.version,
                    name: st?.server || st?.name || st?.label,
                    streamUrl: targetUrl,
                  },
                  audioKey,
                  audioKey === 'sub' ? 'sub' : 'dub'
                );
                const isEmbed = String(st?.type || '').toLowerCase() === 'embed' || (!rawUrl && Boolean(rawEmbed)) || (!targetUrl.includes('.m3u8') && !targetUrl.includes('.mp4'));
                const cleanSrv = sanitizeServerLabel({ name: st?.server || st?.name, provider: prov }, label);
                if (!cleanSrv) return;
                const ref = toSafeHttpUrl(st?.headers?.Referer || st?.referer || '');
                const proxiedUrl = !isEmbed && (targetUrl.includes('.m3u8') || targetUrl.includes('/stream/'))
                  ? `/api/anivault/proxy/hls?url=${encodeURIComponent(targetUrl)}&preferLang=${encodeURIComponent(detected.lang)}${ref ? `&ref=${encodeURIComponent(ref)}` : ''}`
                  : targetUrl;

                const dlBackup = toSafeHttpUrl(st?.backup || '');
                const dls = dlBackup ? [{ label: `${cleanSrv} (${detected.shortLabel})`, url: dlBackup, type: detected.type, lang: detected.lang }] : [];
                for (const d of dls) {
                  if (!discoveredDownloads.some((x) => x.url.toLowerCase() === d.url.toLowerCase())) discoveredDownloads.push(d);
                }

                const entry = {
                  id: `anivexa-${prov}-${audioKey}-${detected.lang}-${idx}-${isEmbed ? 'iframe' : 'hls'}`,
                  name: `${cleanSrv} (${detected.shortLabel})`,
                  provider: `anivexa:${prov}:${audioKey}:${ep}:${detected.lang}:${idx}`,
                  type: detected.type,
                  lang: detected.lang,
                  category: isEmbed ? 'embed' : detected.langCategory,
                  playbackType: isEmbed ? 'iframe' : targetUrl.includes('.mp4') ? 'mp4' : 'hls',
                  streamUrl: proxiedUrl,
                  embedUrl: rawEmbed || (isEmbed ? targetUrl : null),
                  downloadUrl: dls[0]?.url || null,
                  downloads: dls.length > 0 ? dls : undefined,
                  watchPath,
                  isAv: !isEmbed,
                  status: 'ready',
                  tag: isEmbed ? `${detected.shortLabel} Embed` : 'HLS',
                };
                if (isEmbed) {
                  pushCat('embed', entry);
                  pushCat(detected.langCategory, {
                    ...entry,
                    id: `anivexa-${prov}-${audioKey}-${detected.lang}-emb-${idx}`,
                    category: detected.langCategory,
                  });
                } else {
                  pushCat(detected.langCategory, entry);
                }
              });
            })()
          );
          continue;
        }

        const detected = detectLanguageAndCategory(
          {
            category: audioKey,
            lang: matchEp.lang || matchEp.language || matchEp.languageCode || epsObj.lang,
            dub: matchEp.dub,
            audio: matchEp.audio || matchEp.audioType,
            locale: matchEp.locale,
            version: matchEp.version,
            title: matchEp.title,
          },
          audioKey,
          audioKey.toLowerCase() === 'sub' ? 'sub' : 'dub'
        );

        const baseEntry = {
          id: `anivexa-${prov}-${audioKey}-${detected.lang}`,
          name: detected.type === 'sub' ? label : `${label} (${detected.shortLabel})`,
          provider: `anivexa:${prov}:${audioKey}:${ep}:${detected.lang}`,
          type: detected.type,
          lang: detected.lang,
          category: detected.langCategory,
          playbackType: prov === 'animegg' ? 'mp4' : 'hls',
          watchPath,
          isAv: true,
          status: 'ready',
        };
        pushCat(detected.langCategory, baseEntry);
      }
    }

    if (multiWatchProbes.length > 0) {
      await Promise.race([
        Promise.allSettled(multiWatchProbes),
        new Promise((resolve) => setTimeout(resolve, 4600)),
      ]);
    }

    const dubGroups = buildClientDubGroups(categories);
    if (dubGroups.length === 0 && (categories.embed || []).length === 0) {
      return null;
    }

    const hlsList = Object.entries(categories)
      .filter(([k]) => k !== 'embed' && k !== 'hls')
      .flatMap(([, list]) => list.filter((s) => s.playbackType !== 'iframe'));

    return {
      success: true,
      episode: ep,
      anilistId,
      categories: { ...categories, hls: hlsList },
      episodeDownloads: discoveredDownloads,
      hasSub: (categories.sub || []).length > 0,
      hasEnglishDub: (categories.englishDub || []).length > 0,
      hasDub: dubGroups.some((g) => g.type === 'dub' && g.count > 0),
      hasHindiDub: (categories.hindiDub || []).length > 0,
      hasKoreanDub: (categories.koreanDub || []).length > 0,
      hasTamilDub: (categories.tamilDub || []).length > 0,
      hasTeluguDub: (categories.teluguDub || []).length > 0,
      hasEmbed: (categories.embed || []).length > 0,
      availableDubs: dubGroups.map((g) => g.category),
      dubGroups,
    };
  },

  async resolveEpisodeStream(showOrId, epNumber = 1, preferredLang = 'dub') {
    const anilistId = typeof showOrId === 'object' ? (showOrId?.anilistId || showOrId?.al_id) : (/^\d+$/.test(String(showOrId)) ? Number(showOrId) : undefined);
    const malId = typeof showOrId === 'object' ? (showOrId?.malId || showOrId?.mal_id) : undefined;
    const title = typeof showOrId === 'object' ? showOrId?.title : '';
    const ep = Math.max(1, Number(epNumber) || 1);
    if (!anilistId) return null;

    const cleanBase = ANIVEXA_BACKUP_URL.replace(/\/+$/, '');
    const reqSpec = getClientLanguageSpec(preferredLang === 'dub' ? 'english' : preferredLang);

    const disc = await this.fetchEpisodeServers(showOrId, ep, preferredLang);
    if (!disc?.categories) return null;

    const candidates = disc.categories[reqSpec.category] || (reqSpec.type === 'sub' ? disc.categories.sub : disc.categories.englishDub);

    for (const srv of candidates || []) {
      if (srv.streamUrl && srv.playbackType !== 'iframe') {
        return {
          streamUrl: srv.streamUrl,
          embedUrl: srv.embedUrl || null,
          downloadUrl: srv.downloadUrl || null,
          downloads: srv.downloads || [],
          playbackMode: srv.playbackType || 'hls',
          server: srv.name,
          language: srv.lang,
          subtitles: [],
        };
      }
      const res = await fetchJsonWithTimeout(
        '/api/anivault/resolve-server',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            anilistId,
            malId,
            serverId: srv.id,
            provider: srv.provider,
            category: srv.category,
            lang: srv.lang,
            title,
            ep,
            type: srv.type,
          }),
        },
        8500
      );
      if (res?.success && res?.data?.streamUrl && matchesRequestedAnimeAndEp({ anilistId, malId, title, ep, payload: res.data })) {
        const cleanName = sanitizeServerLabel({ name: res.data.serverName, provider: srv.provider }, srv.name);
        if (!cleanName || isBrokenUpstreamServerOrUrl(res.data.streamUrl, cleanName, srv.provider)) continue;
        return {
          streamUrl: res.data.streamUrl,
          embedUrl: res.data.embedUrl || null,
          downloadUrl: res.data.downloadUrl || null,
          downloads: res.data.downloads || [],
          playbackMode: res.data.playbackMode || 'hls',
          server: cleanName,
          language: res.data.detectedLanguage || srv.lang,
          subtitles: res.data.subtitles || [],
        };
      }

      if (srv.watchPath) {
        const watchJson = await fetchJsonWithTimeout(`${cleanBase}${srv.watchPath}`, {}, 6500);
        if (!watchJson || !matchesRequestedAnimeAndEp({ anilistId, malId, title, ep, payload: watchJson })) continue;
        const streams = Array.isArray(watchJson.streams) ? watchJson.streams : [];
        if (streams.length === 0 && watchJson.stream_url) {
          streams.push({ url: watchJson.stream_url, type: 'hls', server: watchJson.server });
        }
        for (const s of streams) {
          const rawUrl = toSafeHttpUrl(s?.url || '');
          if (!rawUrl || isBrokenUpstreamServerOrUrl(rawUrl, s?.server || '', srv.provider)) continue;
          const sDetected = detectLanguageAndCategory(s, srv.type, srv.type);
          if (reqSpec.lang && sDetected.lang !== reqSpec.lang) continue;
          const isIframe = String(s?.type || '').toLowerCase() === 'embed' || (!rawUrl.includes('.m3u8') && !rawUrl.includes('/stream/') && !rawUrl.includes('.mp4'));
          const srvName = sanitizeServerLabel({ name: s?.server, provider: srv.provider }, srv.name);
          if (!srvName) continue;
          const ref = toSafeHttpUrl(s?.referer || '');
          const hlsParams = new URLSearchParams({ url: rawUrl, preferLang: sDetected.lang || 'english' });
          if (ref) hlsParams.set('ref', ref);
          return {
            streamUrl: isIframe
              ? rawUrl
              : rawUrl.includes('.m3u8') || rawUrl.includes('/stream/')
              ? `/api/anivault/proxy/hls?${hlsParams.toString()}`
              : rawUrl,
            embedUrl: isIframe ? rawUrl : toSafeHttpUrl(s?.embed || '') || null,
            downloadUrl: null,
            downloads: [],
            playbackMode: isIframe ? 'iframe' : rawUrl.includes('.mp4') ? 'mp4' : 'hls',
            server: srvName,
            language: sDetected.lang,
            subtitles: Array.isArray(watchJson?.subtitles) ? watchJson.subtitles : [],
          };
        }
      }
    }
    return null;
  },
};

/**
 * Factory helper to wrap ANY future REST JSON API into a compatible provider adapter.
 * Expected JSON shapes supported automatically: array, { data: [...] }, { items: [...] }, { results: [...] }, { animes: [...] }.
 */
export function createRestJsonProviderAdapter({
  id,
  name,
  baseUrl,
  catalogPath = '/anime',
  searchPath = '/search?q={query}',
  detailPath = '/anime/{id}',
  headers = {},
  priority = 10,
}) {
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  return {
    id,
    name,
    baseUrl: cleanBase,
    priority,

    async fetchCatalog({ query = '', type = 'ALL', network = '' } = {}) {
      const endpoint = query
        ? `${cleanBase}${searchPath.replace('{query}', encodeURIComponent(query))}`
        : `${cleanBase}${catalogPath}`;
      const json = await fetchJsonWithTimeout(endpoint, { headers }, 7000);
      if (!json) return [];
      const rawList = Array.isArray(json)
        ? json
        : Array.isArray(json.data)
        ? json.data
        : Array.isArray(json.items)
        ? json.items
        : Array.isArray(json.results)
        ? json.results
        : Array.isArray(json.animes)
        ? json.animes
        : [];

      let normalized = rawList.map((item) => normalizeShow(item, id, name)).filter(Boolean);

      if (network) {
        const targetNet = resolveNetworkId(network);
        if (targetNet) {
          normalized = normalized.filter((s) => s.network === targetNet || s.networks?.includes(targetNet));
        }
      }
      if (type && type !== 'ALL') {
        const targetType = type === 'MOVIES' || type === 'movie' ? 'movie' : 'series';
        normalized = normalized.filter((s) => s.type === targetType);
      }
      return normalized;
    },

    async fetchAnimeById(showId) {
      const endpoint = `${cleanBase}${detailPath.replace('{id}', encodeURIComponent(String(showId)))}`;
      const json = await fetchJsonWithTimeout(endpoint, { headers }, 7000);
      const raw = json?.data || json?.anime || json;
      return normalizeShow(raw, id, name);
    },

    async resolveEpisodeStream(showOrId, epNumber = 1) {
      if (typeof showOrId === 'object' && Array.isArray(showOrId?.episodes)) {
        const epMatch = showOrId.episodes.find((e) => Number(e.number) === Number(epNumber));
        if (epMatch?.streamUrl) {
          return {
            streamUrl: epMatch.streamUrl,
            playbackMode: epMatch.playbackType || 'hls',
            server: epMatch.server || name,
            language: epMatch.language || showOrId.language || 'Dub',
            subtitles: epMatch.subtitles || [],
          };
        }
      }
      const detail = await this.fetchAnimeById(typeof showOrId === 'string' ? showOrId : showOrId?.id);
      const epMatch = detail?.episodes?.find((e) => Number(e.number) === Number(epNumber));
      if (epMatch?.streamUrl) {
        return {
          streamUrl: epMatch.streamUrl,
          playbackMode: epMatch.playbackType || 'hls',
          server: epMatch.server || name,
          language: epMatch.language || detail.language || 'Dub',
          subtitles: epMatch.subtitles || [],
        };
      }
      return null;
    },

    async fetchEpisodeServers(showOrId, epNumber = 1) {
      const ep = Math.max(1, Number(epNumber) || 1);
      const showObj = typeof showOrId === 'object' ? showOrId : null;
      const showId = String(showObj?.id || showOrId || '').trim();
      if (!showId) return null;

      // Try episode-level servers endpoint first, falling back to show detail episode entry
      const candidateUrls = [
        `${cleanBase}/servers?id=${encodeURIComponent(showId)}&ep=${ep}`,
        `${cleanBase}/api/categorized-servers?id=${encodeURIComponent(showId)}&ep=${ep}`,
      ];
      for (const epUrl of candidateUrls) {
        const raw = await fetchJsonWithTimeout(epUrl, { headers }, 6500);
        if (raw && matchesRequestedAnimeAndEp({ id: showId, title: showObj?.title, anilistId: showObj?.anilistId, malId: showObj?.malId, ep, payload: raw })) {
          const normalized = extractNormalizedServers(raw);
          if (normalized.all.length > 0 || normalized.dubGroups.length > 0) {
            const cats = {
              sub: normalized.sub || [],
              englishDub: normalized.englishDub || [],
              hindiDub: normalized.hindiDub || [],
              koreanDub: normalized.koreanDub || [],
              embed: normalized.embed || [],
            };
            for (const grp of normalized.dubGroups || []) {
              cats[grp.category] = normalized[grp.category] || [];
            }
            const dubGroups = buildClientDubGroups(cats);
            return {
              success: true,
              episode: ep,
              categories: cats,
              episodeDownloads: normalized.downloads || [],
              hasSub: cats.sub.length > 0,
              hasEnglishDub: cats.englishDub.length > 0,
              hasDub: dubGroups.some((g) => g.type === 'dub' && g.count > 0),
              hasHindiDub: cats.hindiDub.length > 0,
              hasKoreanDub: cats.koreanDub.length > 0,
              hasEmbed: cats.embed.length > 0,
              availableDubs: dubGroups.map((g) => g.category),
              dubGroups,
            };
          }
        }
      }

      const detail = await this.fetchAnimeById(showId);
      const epMatch = detail?.episodes?.find((e) => Number(e.number) === ep);
      if (epMatch?.serverCategories || (Array.isArray(epMatch?.servers) && epMatch.servers.length > 0)) {
        const extracted = extractNormalizedServers(epMatch);
        if (extracted.all.length > 0 || extracted.dubGroups.length > 0) {
          return {
            success: true,
            episode: ep,
            categories: epMatch.serverCategories || extracted,
            episodeDownloads: epMatch.downloads || extracted.downloads || [],
            hasSub: (extracted.sub || []).length > 0,
            hasEnglishDub: (extracted.englishDub || []).length > 0,
            hasDub: (extracted.dubGroups || []).some((g) => g.type === 'dub' && g.count > 0),
            hasHindiDub: (extracted.hindiDub || []).length > 0,
            hasKoreanDub: (extracted.koreanDub || []).length > 0,
            hasEmbed: (extracted.embed || []).length > 0,
            availableDubs: extracted.availableDubs || [],
            dubGroups: extracted.dubGroups || [],
          };
        }
      }
      return null;
    },
  };
}

// =============================================================================
// UNIFIED PROVIDER MANAGER & CACHE
// =============================================================================

const providersMap = new Map([
  [aniVaultProviderAdapter.id, aniVaultProviderAdapter],
  [aniVaultBackupAdapter.id, aniVaultBackupAdapter],
  [anivexaBackupAdapter.id, anivexaBackupAdapter],
]);
let activeProviderId = aniVaultProviderAdapter.id;

const catalogCache = new Map();
const CATALOG_CACHE_TTL_MS = 120 * 1000;

export function registerAnimeProvider(adapter) {
  if (!adapter || !adapter.id || typeof adapter.fetchCatalog !== 'function') {
    throw new Error('Provider adapter must define an id and fetchCatalog() method.');
  }
  providersMap.set(adapter.id, adapter);
  catalogCache.clear();
  return adapter;
}

export function unregisterAnimeProvider(providerId) {
  if (providerId === 'anivault') return false;
  const removed = providersMap.delete(providerId);
  if (activeProviderId === providerId) {
    activeProviderId = 'anivault';
  }
  catalogCache.clear();
  return removed;
}

export function getRegisteredProviders() {
  return Array.from(providersMap.values()).sort((a, b) => Number(a.priority || 10) - Number(b.priority || 10));
}

export function setActiveProvider(providerId) {
  if (!providersMap.has(providerId)) {
    throw new Error(`Provider "${providerId}" is not registered.`);
  }
  activeProviderId = providerId;
  catalogCache.clear();
}

export function getActiveProviderId() {
  return activeProviderId;
}

export function getActiveProvider() {
  return providersMap.get(activeProviderId) || aniVaultProviderAdapter;
}

/**
 * Sync any external stream APIs registered dynamically via /api/anivault/external-apis.
 */
export async function syncExternalApiProviders() {
  const json = await fetchJsonWithTimeout('/api/anivault/external-apis', {}, 4500);
  if (json?.success && Array.isArray(json.data)) {
    for (const ext of json.data) {
      if (ext?.enabled && ext?.id && ext?.baseUrl && !providersMap.has(`ext-catalog:${ext.id}`)) {
        registerAnimeProvider(
          createRestJsonProviderAdapter({
            id: `ext-catalog:${ext.id}`,
            name: ext.name || ext.id,
            baseUrl: ext.baseUrl,
            priority: Number(ext.priority || 15),
          })
        );
      }
    }
  }
  return getRegisteredProviders();
}

/**
 * Fetch normalized catalog items from active provider (with automatic fallback across registered providers).
 */
export async function fetchCatalog({ network = '', type = 'ALL', query = '', page = 1, perPage = 50 } = {}) {
  const cacheKey = `${activeProviderId}::${network}::${type}::${query}::${page}`;
  const cached = catalogCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.payload;
  }

  const orderedProviders = [
    getActiveProvider(),
    ...getRegisteredProviders().filter((p) => p.id !== activeProviderId),
  ];

  const mergedByKey = new Map();
  let usedProvider = getActiveProvider();
  let hasMore = false;
  let totalCount = 0;

  const isTargetedQuery = Boolean((query && query.trim()) || network);
  for (const provider of orderedProviders) {
    try {
      const items = await provider.fetchCatalog({ network, type, query, page, perPage });
      if (Array.isArray(items) && items.length > 0) {
        if (mergedByKey.size === 0) usedProvider = provider;
        if (items.hasMore) hasMore = true;
        if (items.totalCount) totalCount = Math.max(totalCount, items.totalCount);
        for (const item of items) {
          const key = `${item.id.toLowerCase()}::${item.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
          if (!mergedByKey.has(key)) {
            mergedByKey.set(key, item);
          }
        }
        // Only stop early on generic home/browse when primary provider succeeded; for search/network queries merge ALL providers additively
        if (!isTargetedQuery && provider.id === activeProviderId && mergedByKey.size > 0) {
          break;
        }
      }
    } catch (_) {}
  }

  const finalItems = Array.from(mergedByKey.values());
  const payload = {
    items: finalItems,
    providerId: usedProvider.id,
    providerName: usedProvider.name,
    hasMore,
    page,
    total: totalCount || finalItems.length,
  };
  catalogCache.set(cacheKey, { payload, expiresAt: Date.now() + CATALOG_CACHE_TTL_MS });
  return payload;
}

/**
 * Fetch and filter shows for a dedicated Network page (`ALL`, `MOVIES`, `SERIES`).
 */
export async function fetchByNetwork(networkId, filterType = 'ALL', page = 1) {
  const canonicalNetwork = resolveNetworkId(networkId) || 'crunchyroll';
  const { items, providerId, providerName, hasMore, total } = await fetchCatalog({
    network: canonicalNetwork,
    type: filterType,
    page,
  });

  return {
    network: getNetworkById(canonicalNetwork),
    items,
    providerId,
    providerName,
    hasMore: Boolean(hasMore),
    page,
    total,
  };
}

/**
 * Fetch a single normalized anime show from the active provider (or fallback providers).
 */
export async function fetchAnimeById(id, titleHint = '') {
  const orderedProviders = [
    getActiveProvider(),
    ...getRegisteredProviders().filter((p) => p.id !== activeProviderId),
  ];
  for (const provider of orderedProviders) {
    if (typeof provider.fetchAnimeById === 'function') {
      try {
        const show = await provider.fetchAnimeById(id, titleHint);
        if (show) return show;
      } catch (_) {}
    }
  }
  return null;
}

/**
 * Universal episode stream resolution across active & fallback providers.
 */
export async function resolveEpisodeStream(showOrId, epNumber = 1, preferredLang = 'dub') {
  const providerId = typeof showOrId === 'object' ? showOrId?.providerId : activeProviderId;
  const preferredProvider = providersMap.get(providerId) || getActiveProvider();

  if (typeof preferredProvider.resolveEpisodeStream === 'function') {
    const res = await preferredProvider.resolveEpisodeStream(showOrId, epNumber, preferredLang);
    if (res?.streamUrl) return res;
  }

  for (const provider of getRegisteredProviders()) {
    if (provider.id === preferredProvider.id || typeof provider.resolveEpisodeStream !== 'function') continue;
    try {
      const res = await provider.resolveEpisodeStream(showOrId, epNumber, preferredLang);
      if (res?.streamUrl) return res;
    } catch (_) {}
  }

  return null;
}

function mergeServerCategoriesAdditively(primaryRes, backupRes) {
  if (!primaryRes) return backupRes;
  if (!backupRes) return primaryRes;

  const mergeLists = (prim = [], bkp = []) => {
    const out = [];
    const seen = new Set();
    for (const s of [...(Array.isArray(prim) ? prim : []), ...(Array.isArray(bkp) ? bkp : [])]) {
      if (!s) continue;
      const cleanName = sanitizeServerLabel(s, '');
      if (!cleanName || isPlaceholderServerLabel(cleanName)) continue;
      const urlKey = String(s.embedUrl || s.streamUrl || s.url || '').trim().toLowerCase();
      if (isBrokenUpstreamServerOrUrl(urlKey, cleanName, s.provider || '')) continue;
      const baseProv = String(s.provider || '').trim().toLowerCase().split(':')[0];
      const key = `${baseProv}::${cleanName.toLowerCase()}::${String(s.playbackType || '').toLowerCase()}::${urlKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleanName !== s.name ? { ...s, name: cleanName } : s);
    }
    return out;
  };

  const pCats = primaryRes.categories || {};
  const bCats = backupRes.categories || {};
  const allCatKeys = Array.from(
    new Set(['sub', 'englishDub', 'hindiDub', 'koreanDub', 'embed', ...Object.keys(pCats), ...Object.keys(bCats)])
  ).filter((k) => k !== 'hls');

  const mergedCategories = {};
  for (const catKey of allCatKeys) {
    mergedCategories[catKey] = mergeLists(pCats[catKey], bCats[catKey]);
  }
  mergedCategories.hls = mergeLists(pCats.hls, bCats.hls);

  const dubGroups = buildClientDubGroups(mergedCategories);
  const availableDubs = dubGroups.map((g) => g.category);

  const mergedDownloads = [];
  const seenDlUrls = new Set();
  for (const dl of [
    ...(Array.isArray(primaryRes.episodeDownloads) ? primaryRes.episodeDownloads : []),
    ...(Array.isArray(backupRes.episodeDownloads) ? backupRes.episodeDownloads : []),
  ]) {
    if (!dl?.url) continue;
    const normUrl = String(dl.url).trim().toLowerCase();
    if (!seenDlUrls.has(normUrl)) {
      seenDlUrls.add(normUrl);
      mergedDownloads.push(dl);
    }
  }

  return {
    ...primaryRes,
    categories: mergedCategories,
    episodeDownloads: mergedDownloads,
    hasSub: (mergedCategories.sub || []).length > 0,
    hasEnglishDub: (mergedCategories.englishDub || []).length > 0,
    hasDub: dubGroups.some((g) => g.type === 'dub' && g.count > 0),
    hasHindiDub: (mergedCategories.hindiDub || []).length > 0,
    hasKoreanDub: (mergedCategories.koreanDub || []).length > 0,
    hasTamilDub: (mergedCategories.tamilDub || []).length > 0,
    hasTeluguDub: (mergedCategories.teluguDub || []).length > 0,
    hasEmbed: (mergedCategories.embed || []).length > 0,
    availableDubs,
    dubGroups,
  };
}

export async function fetchEpisodeServers(showOrId, epNumber = 1, preferredLang = 'dub') {
  const orderedProviders = [
    getActiveProvider(),
    ...getRegisteredProviders().filter((p) => p.id !== activeProviderId),
  ].filter((p) => typeof p.fetchEpisodeServers === 'function');

  // Query ALL working providers/adapters in parallel & merge additively without ever stopping early
  const settled = await Promise.allSettled(
    orderedProviders.map((provider) => provider.fetchEpisodeServers(showOrId, epNumber, preferredLang))
  );

  let combinedResult = null;
  for (const r of settled) {
    if (r.status === 'fulfilled' && r.value) {
      combinedResult = combinedResult ? mergeServerCategoriesAdditively(combinedResult, r.value) : r.value;
    }
  }

  return combinedResult;
}

const animeProvider = {
  NETWORKS,
  getNetworks,
  getNetworkById,
  resolveNetworkId,
  detectNetwork,
  detectHindiAvailability,
  extractNormalizedServers,
  detectLanguageAndCategory,
  getClientLanguageSpec,
  getClientDubLabel,
  buildClientDubGroups,
  sortClientDubCategories,
  mergeServerCategoriesAdditively,
  normalizeMediaType,
  normalizeEpisode,
  normalizeShow,
  registerAnimeProvider,
  unregisterAnimeProvider,
  getRegisteredProviders,
  setActiveProvider,
  getActiveProviderId,
  getActiveProvider,
  createRestJsonProviderAdapter,
  syncExternalApiProviders,
  fetchCatalog,
  fetchByNetwork,
  fetchAnimeById,
  fetchEpisodeServers,
  resolveEpisodeStream,
};

export default animeProvider;
