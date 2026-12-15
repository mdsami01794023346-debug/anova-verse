// ==========================================
// SHARED DUB & AUDIO LANGUAGE NORMALIZATION
// Zero-drop detection & categorization across ALL languages
// ==========================================

export type NormalizedLanguage = string; // e.g. 'japanese', 'english', 'hindi', 'korean', 'tamil', 'telugu', 'malayalam', 'bengali', 'spanish', etc.

export interface LanguageSpec {
  lang: NormalizedLanguage;
  category: string; // 'sub' | 'englishDub' | 'hindiDub' | 'koreanDub' | `${lang}Dub`
  label: string;    // e.g. 'Japanese (Sub)', 'English Dub', 'Hindi Dub', 'Tamil Dub', ...
  shortLabel: string; // e.g. 'Japanese', 'English', 'Hindi', 'Tamil', ...
  type: 'sub' | 'dub';
  aliases: string[];
}

export const LANGUAGE_SPECS: LanguageSpec[] = [
  {
    lang: 'japanese',
    category: 'sub',
    label: 'Japanese (Sub)',
    shortLabel: 'Sub',
    type: 'sub',
    aliases: ['japanese', 'jpn', 'ja', 'jp', 'sub', 'raw', 'orig', 'original'],
  },
  {
    lang: 'english',
    category: 'englishDub',
    label: 'English Dub',
    shortLabel: 'English',
    type: 'dub',
    aliases: ['english', 'eng', 'en', 'en-us', 'en-gb', 'englishdub', 'engdub'],
  },
  {
    lang: 'hindi',
    category: 'hindiDub',
    label: 'Hindi Dub',
    shortLabel: 'Hindi',
    type: 'dub',
    aliases: ['hindi', 'hin', 'hi', 'hi-in', 'hindidub', 'desidub'],
  },
  {
    lang: 'korean',
    category: 'koreanDub',
    label: 'Korean Dub',
    shortLabel: 'Korean',
    type: 'dub',
    aliases: ['korean', 'kor', 'ko', 'ko-kr', 'koreandub'],
  },
  {
    lang: 'tamil',
    category: 'tamilDub',
    label: 'Tamil Dub',
    shortLabel: 'Tamil',
    type: 'dub',
    aliases: ['tamil', 'tam', 'ta', 'ta-in', 'tamildub'],
  },
  {
    lang: 'telugu',
    category: 'teluguDub',
    label: 'Telugu Dub',
    shortLabel: 'Telugu',
    type: 'dub',
    aliases: ['telugu', 'tel', 'te', 'te-in', 'telugudub'],
  },
  {
    lang: 'malayalam',
    category: 'malayalamDub',
    label: 'Malayalam Dub',
    shortLabel: 'Malayalam',
    type: 'dub',
    aliases: ['malayalam', 'mal', 'ml', 'ml-in', 'malayalamdub'],
  },
  {
    lang: 'bengali',
    category: 'bengaliDub',
    label: 'Bengali Dub',
    shortLabel: 'Bengali',
    type: 'dub',
    aliases: ['bengali', 'bangla', 'ben', 'bn', 'bn-in', 'bn-bd', 'bengalidub', 'bangladub'],
  },
  {
    lang: 'marathi',
    category: 'marathiDub',
    label: 'Marathi Dub',
    shortLabel: 'Marathi',
    type: 'dub',
    aliases: ['marathi', 'mar', 'mr', 'mr-in', 'marathidub'],
  },
  {
    lang: 'kannada',
    category: 'kannadaDub',
    label: 'Kannada Dub',
    shortLabel: 'Kannada',
    type: 'dub',
    aliases: ['kannada', 'kan', 'kn', 'kn-in', 'kannadadub'],
  },
  {
    lang: 'punjabi',
    category: 'punjabiDub',
    label: 'Punjabi Dub',
    shortLabel: 'Punjabi',
    type: 'dub',
    aliases: ['punjabi', 'pan', 'pa', 'punjabidub'],
  },
  {
    lang: 'gujarati',
    category: 'gujaratiDub',
    label: 'Gujarati Dub',
    shortLabel: 'Gujarati',
    type: 'dub',
    aliases: ['gujarati', 'guj', 'gu', 'gujaratidub'],
  },
  {
    lang: 'spanish',
    category: 'spanishDub',
    label: 'Spanish Dub',
    shortLabel: 'Spanish',
    type: 'dub',
    aliases: ['spanish', 'espanol', 'español', 'latino', 'castellano', 'spa', 'es', 'es-la', 'es-es', 'es-419', 'spanishdub'],
  },
  {
    lang: 'portuguese',
    category: 'portugueseDub',
    label: 'Portuguese Dub',
    shortLabel: 'Portuguese',
    type: 'dub',
    aliases: ['portuguese', 'portugues', 'português', 'dublado', 'por', 'pt', 'pt-br', 'pt-pt', 'portuguesedub'],
  },
  {
    lang: 'french',
    category: 'frenchDub',
    label: 'French Dub',
    shortLabel: 'French',
    type: 'dub',
    aliases: ['french', 'francais', 'français', 'vf', 'fre', 'fra', 'fr', 'fr-fr', 'frenchdub'],
  },
  {
    lang: 'german',
    category: 'germanDub',
    label: 'German Dub',
    shortLabel: 'German',
    type: 'dub',
    aliases: ['german', 'deutsch', 'ger', 'deu', 'de', 'de-de', 'germandub'],
  },
  {
    lang: 'italian',
    category: 'italianDub',
    label: 'Italian Dub',
    shortLabel: 'Italian',
    type: 'dub',
    aliases: ['italian', 'italiano', 'ita', 'it', 'it-it', 'italiandub'],
  },
  {
    lang: 'russian',
    category: 'russianDub',
    label: 'Russian Dub',
    shortLabel: 'Russian',
    type: 'dub',
    aliases: ['russian', 'rus', 'ru', 'ru-ru', 'russiandub'],
  },
  {
    lang: 'arabic',
    category: 'arabicDub',
    label: 'Arabic Dub',
    shortLabel: 'Arabic',
    type: 'dub',
    aliases: ['arabic', 'ara', 'ar', 'ar-sa', 'arabicdub'],
  },
  {
    lang: 'chinese',
    category: 'chineseDub',
    label: 'Chinese Dub',
    shortLabel: 'Chinese',
    type: 'dub',
    aliases: ['chinese', 'mandarin', 'cantonese', 'chi', 'zho', 'zh', 'zh-cn', 'zh-tw', 'cmn', 'chinesedub'],
  },
  {
    lang: 'indonesian',
    category: 'indonesianDub',
    label: 'Indonesian Dub',
    shortLabel: 'Indonesian',
    type: 'dub',
    aliases: ['indonesian', 'bahasa', 'ind', 'id', 'id-id', 'indonesiandub'],
  },
  {
    lang: 'thai',
    category: 'thaiDub',
    label: 'Thai Dub',
    shortLabel: 'Thai',
    type: 'dub',
    aliases: ['thai', 'tha', 'th', 'th-th', 'thaidub'],
  },
  {
    lang: 'vietnamese',
    category: 'vietnameseDub',
    label: 'Vietnamese Dub',
    shortLabel: 'Vietnamese',
    type: 'dub',
    aliases: ['vietnamese', 'vie', 'vi', 'vi-vn', 'vietnamesedub'],
  },
  {
    lang: 'turkish',
    category: 'turkishDub',
    label: 'Turkish Dub',
    shortLabel: 'Turkish',
    type: 'dub',
    aliases: ['turkish', 'turkce', 'türkçe', 'tur', 'tr', 'turkishdub'],
  },
  {
    lang: 'polish',
    category: 'polishDub',
    label: 'Polish Dub',
    shortLabel: 'Polish',
    type: 'dub',
    aliases: ['polish', 'polski', 'pol', 'pl', 'polishdub'],
  },
  {
    lang: 'multi',
    category: 'multiAudio',
    label: 'Multi-Audio',
    shortLabel: 'Multi-Audio',
    type: 'dub',
    aliases: ['multi', 'multi-audio', 'multiaudio', 'multi-dub', 'multidub', 'dual-audio', 'dualaudio', 'multidub'],
  },
];

const SPEC_BY_LANG = new Map<string, LanguageSpec>();
const SPEC_BY_CATEGORY = new Map<string, LanguageSpec>();
const SPEC_BY_ALIAS = new Map<string, LanguageSpec>();

for (const spec of LANGUAGE_SPECS) {
  SPEC_BY_LANG.set(spec.lang.toLowerCase(), spec);
  SPEC_BY_CATEGORY.set(spec.category.toLowerCase(), spec);
  for (const alias of spec.aliases) {
    SPEC_BY_ALIAS.set(alias.toLowerCase(), spec);
  }
}

function titleCaseToken(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return 'Unknown';
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

export function getSpecForToken(rawToken?: string | null): LanguageSpec | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim().toLowerCase();
  if (!trimmed) return null;

  if (SPEC_BY_ALIAS.has(trimmed)) return SPEC_BY_ALIAS.get(trimmed)!;
  if (SPEC_BY_CATEGORY.has(trimmed)) return SPEC_BY_CATEGORY.get(trimmed)!;
  if (SPEC_BY_LANG.has(trimmed)) return SPEC_BY_LANG.get(trimmed)!;

  // Strip trailing "dub" or locale subtag e.g. "es-419" -> "es"
  const noDubSuffix = trimmed.replace(/[\s_-]*dub$/i, '').trim();
  if (noDubSuffix && SPEC_BY_ALIAS.has(noDubSuffix)) {
    return SPEC_BY_ALIAS.get(noDubSuffix)!;
  }
  const baseTag = trimmed.split(/[-_]/)[0];
  if (baseTag && SPEC_BY_ALIAS.has(baseTag)) {
    return SPEC_BY_ALIAS.get(baseTag)!;
  }

  return null;
}

export function getSpecForLangOrCategory(langOrCat?: string | null): LanguageSpec {
  const found = getSpecForToken(langOrCat);
  if (found) return found;

  const clean = String(langOrCat || '')
    .trim()
    .toLowerCase()
    .replace(/dub$/i, '')
    .replace(/[^a-z0-9]/g, '');

  if (!clean || clean === 'dub') {
    return SPEC_BY_LANG.get('english')!;
  }
  if (clean === 'sub') {
    return SPEC_BY_LANG.get('japanese')!;
  }

  const labelRoot = titleCaseToken(clean);
  return {
    lang: clean,
    category: `${clean}Dub`,
    label: `${labelRoot} Dub`,
    shortLabel: labelRoot,
    type: 'dub',
    aliases: [clean, `${clean}dub`],
  };
}

export function getDubCategoryLabel(categoryOrLang?: string | null): string {
  const raw = String(categoryOrLang || '').trim().toLowerCase();
  if (raw === 'embed' || raw === 'embeds' || raw === 'iframe') return 'Embed';
  if (raw === 'sub' || raw === 'japanese' || raw === 'jpn' || raw === 'ja') return 'Japanese (Sub)';
  return getSpecForLangOrCategory(raw).label;
}

export function getShortLanguageName(categoryOrLang?: string | null): string {
  const raw = String(categoryOrLang || '').trim().toLowerCase();
  if (raw === 'sub' || raw === 'japanese' || raw === 'jpn' || raw === 'ja') return 'Japanese';
  return getSpecForLangOrCategory(raw).shortLabel;
}

function tokenizeWords(input: string): string[] {
  return String(input || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}-]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

// Longer descriptive words safe to scan across free-form titles/labels/names (excludes 2-letter codes to prevent false positives)
const LONG_NAME_KEYWORDS: Array<{ re: RegExp; lang: string }> = [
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

// Explicit ISO-3 codes safe to match in server labels/tags (e.g., "(hin)", "(tam)", "(tel)", "(kor)", "(spa)")
const PAREN_OR_CODE_KEYWORDS: Array<{ re: RegExp; lang: string }> = [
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

export interface DetectedLanguageResult {
  lang: NormalizedLanguage;
  category: string;
  label: string;
  shortLabel: string;
  type: 'sub' | 'dub';
  isEmbed: boolean;
}

function extractUrlLangParam(urlStr?: unknown): string {
  if (typeof urlStr !== 'string' || !urlStr) return '';
  try {
    const qIdx = urlStr.indexOf('?');
    if (qIdx === -1) return '';
    const sp = new URLSearchParams(urlStr.slice(qIdx + 1));
    return (sp.get('preferLang') || sp.get('lang') || sp.get('audio') || sp.get('dub') || '').trim();
  } catch {
    return '';
  }
}

/**
 * Inspect ALL possible dub/audio/language metadata fields without dropping any language:
 * lang, language, languageCode, dub, audio, audioType, isDub, locale, version,
 * category, tag, dubGroup, name, serverName, server, label, title, and URL query params.
 */
export function detectLanguageFromSignals(
  input: Record<string, any> | string | null | undefined,
  options: { hintCategory?: string; defaultType?: 'sub' | 'dub' } = {}
): DetectedLanguageResult {
  const obj: Record<string, any> =
    typeof input === 'string'
      ? { name: input }
      : input && typeof input === 'object'
      ? input
      : {};

  const hintCat = String(options.hintCategory || '').trim();
  const rawCat = String(obj.category || hintCat || '').trim();
  const lowCat = rawCat.toLowerCase();
  const rawName = String(obj.name || obj.serverName || obj.server || obj.label || obj.title || '').trim();
  const lowName = rawName.toLowerCase();
  const rawTypeField = String(obj.type || '').trim().toLowerCase();
  const urlLangHint = extractUrlLangParam(obj.streamUrl || obj.hlsProxyUrl || obj.url);

  const isEmbed =
    lowCat === 'embed' ||
    lowCat === 'embeds' ||
    lowCat === 'iframe' ||
    lowCat === 'iframes' ||
    lowName.includes('babastream') ||
    (String(obj.playbackType || obj.playbackMode || '').toLowerCase() === 'iframe' &&
      !rawCat.toLowerCase().endsWith('dub') &&
      lowCat !== 'sub');

  // Ordered explicit language-bearing fields (exact token match -> exact language)
  const explicitLangFields: unknown[] = [
    obj.languageCode,
    obj.lang,
    obj.language,
    obj.locale,
    obj.audio,
    obj.audioType,
    obj.dub,
    obj.dubGroup,
    obj.version,
    urlLangHint,
    obj.category,
    hintCat,
    obj.tag,
  ];

  let matchedSpec: LanguageSpec | null = null;

  for (const field of explicitLangFields) {
    if (typeof field !== 'string' || !field.trim()) continue;
    const trimmed = field.trim().toLowerCase();
    // Skip generic container/mode tokens when scanning explicit language first unless nothing more specific matches
    if (trimmed === 'hls' || trimmed === 'mp4' || trimmed === 'iframe' || trimmed === 'embed' || trimmed === 'embeds' || trimmed === 'dub' || trimmed === 'sub') {
      continue;
    }
    const exact = getSpecForToken(trimmed);
    if (exact) {
      matchedSpec = exact;
      break;
    }
    for (const { re, lang } of PAREN_OR_CODE_KEYWORDS) {
      if (re.test(trimmed)) {
        matchedSpec = getSpecForLangOrCategory(lang);
        break;
      }
    }
    if (matchedSpec) break;
    // Also support full words in explicit language field even if unlisted
    const words = tokenizeWords(trimmed);
    for (const w of words) {
      const sp = getSpecForToken(w);
      if (sp) {
        matchedSpec = sp;
        break;
      }
    }
    if (!matchedSpec && /^[a-z]{3,20}(?:-[a-z0-9]{2,4})?$/i.test(trimmed) && !/^(server|auto|ready|stream|backup|unknown|external|direct)$/i.test(trimmed)) {
      matchedSpec = getSpecForLangOrCategory(trimmed);
      break;
    }
  }

  // Next scan descriptive server name / title / tag / dubGroup / version for language names or ISO-3 codes
  if (!matchedSpec) {
    const textHaystack = [rawName, obj.tag, obj.dubGroup, obj.version, obj.dub, obj.audio, obj.provider, obj.railwaySource]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ');

    for (const { re, lang } of LONG_NAME_KEYWORDS) {
      if (re.test(textHaystack)) {
        matchedSpec = getSpecForLangOrCategory(lang);
        break;
      }
    }
    if (!matchedSpec) {
      for (const { re, lang } of PAREN_OR_CODE_KEYWORDS) {
        if (re.test(textHaystack)) {
          matchedSpec = getSpecForLangOrCategory(lang);
          break;
        }
      }
    }
  }

  // Fallback to explicit sub/dub/isDub signals
  if (!matchedSpec) {
    const audioToken = String(obj.audio || obj.audioType || rawTypeField || lowCat || '').toLowerCase();
    const isDubBool = obj.isDub === true || obj.dub === true;
    const isSubHint =
      audioToken === 'sub' ||
      audioToken === 'raw' ||
      lowCat === 'sub' ||
      /\(sub\)/i.test(rawName);
    const isDubHint =
      isDubBool ||
      audioToken === 'dub' ||
      audioToken === 'englishdub' ||
      audioToken === 'engdub' ||
      lowCat === 'englishdub' ||
      lowCat === 'dub' ||
      /\(dub\)/i.test(rawName);

    if (isSubHint && !isDubHint) {
      matchedSpec = SPEC_BY_LANG.get('japanese')!;
    } else if (isDubHint) {
      matchedSpec = SPEC_BY_LANG.get('english')!;
    } else if (options.defaultType === 'sub') {
      matchedSpec = SPEC_BY_LANG.get('japanese')!;
    } else {
      matchedSpec = SPEC_BY_LANG.get('english')!;
    }
  }

  return {
    lang: matchedSpec.lang,
    category: isEmbed ? 'embed' : matchedSpec.category,
    label: isEmbed ? 'Embed' : matchedSpec.label,
    shortLabel: matchedSpec.shortLabel,
    type: matchedSpec.type,
    isEmbed,
  };
}

/**
 * Matches an HLS #EXT-X-MEDIA:TYPE=AUDIO line against a preferred language for ANY language.
 */
export function matchesPreferLang(line: string, preferLang: string): boolean {
  const pref = String(preferLang || '').trim().toLowerCase();
  if (!pref) return false;

  const rawLang = (line.match(/LANGUAGE="([^"]+)"/i)?.[1] || '').trim().toLowerCase();
  const rawName = (line.match(/NAME="([^"]+)"/i)?.[1] || '').trim().toLowerCase();

  const prefSpec = getSpecForToken(pref);
  if (rawLang) {
    const lineSpec = getSpecForToken(rawLang);
    if (prefSpec && lineSpec && prefSpec.lang === lineSpec.lang) return true;
  }
  if (rawName) {
    const lineSpecByName = detectLanguageFromSignals({ name: rawName });
    if (prefSpec && lineSpecByName.lang === prefSpec.lang && rawName.includes(prefSpec.shortLabel.toLowerCase())) {
      return true;
    }
  }

  const group = prefSpec?.aliases || [pref];
  return group.some((g) => {
    if (rawLang && (rawLang === g || rawLang.startsWith(`${g}-`))) return true;
    if (g.length >= 3 && rawName.includes(g)) return true;
    return false;
  });
}

const CANONICAL_ORDER = [
  'sub',
  'englishDub',
  'hindiDub',
  'koreanDub',
  'tamilDub',
  'teluguDub',
  'malayalamDub',
  'bengaliDub',
  'marathiDub',
  'kannadaDub',
  'punjabiDub',
  'gujaratiDub',
  'spanishDub',
  'portugueseDub',
  'frenchDub',
  'germanDub',
  'italianDub',
  'russianDub',
  'arabicDub',
  'chineseDub',
  'indonesianDub',
  'thaiDub',
  'vietnameseDub',
  'turkishDub',
  'polishDub',
  'multiAudio',
  'multiDub',
];

export function sortDubCategories(keys: string[]): string[] {
  return [...keys].sort((a, b) => {
    const ia = CANONICAL_ORDER.indexOf(a);
    const ib = CANONICAL_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
}

export interface DubGroupSummary<T = any> {
  category: string;
  lang: string;
  label: string;
  shortLabel: string;
  type: 'sub' | 'dub';
  items: T[];
}

export function buildDubGroupsFromCategories<T = any>(
  categories: Record<string, T[] | undefined>
): DubGroupSummary<T>[] {
  const keys = Object.keys(categories || {}).filter(
    (k) =>
      k !== 'embed' &&
      k !== 'hls' &&
      Array.isArray(categories[k]) &&
      (categories[k] as T[]).length > 0
  );
  const sorted = sortDubCategories(keys);
  return sorted.map((category) => {
    const spec = getSpecForLangOrCategory(category);
    return {
      category,
      lang: spec.lang,
      label: spec.label,
      shortLabel: spec.shortLabel,
      type: spec.type,
      items: categories[category] || [],
    };
  });
}
