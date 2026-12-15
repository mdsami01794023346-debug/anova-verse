// @ts-nocheck
import React, { useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { Anime } from '../types';
import { AnimeCard } from '../components/AnimeCard';
import { Top10Ranked } from '../components/Top10Ranked';
import { NetworkSection } from '../components/NetworkSection';
import { RealLoaderOverlay, LOADER_BG_IMAGE } from '../components/RealLoaderOverlay';
import { api, brokenAnimesSet, sanitizePosterUrl, hasCategory, matchGenre, parseAnimeGenres, mapAnime, isInvalidPoster } from '../lib/api';
import { useAppStore } from '../store';
import { Play, RotateCcw, ChevronLeft, ChevronRight, ArrowRight, Search as SearchIcon, X, Sparkles, Loader2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import scenicHeaderBg from '../assets/images/anime_scenic_header_1796811116832.jpg';
import { buildAnimeDetailRoute, buildAnimeWatchRoute } from '../lib/animeNavigation';
import { readHomeSnapshot, writeHomeSnapshot, saveHomeScrollY } from '../lib/homeCache';

const ALPHABET_LIST = ['#', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z'];

const normalizeMatchTitle = (raw?: string): string => {
  if (!raw) return '';
  return String(raw)
    .toLowerCase()
    .replace(/\[.*?\]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
};

const fetchJsonWithTimeout = async (url: string, timeoutMs = 6000): Promise<any> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};

const isBrokenAnime = (anime: any): boolean => {
  if (!anime) return true;
  const idStr = String(anime.id || '');
  if (String(anime.title || '').startsWith('Image ')) {
    return true;
  }
  if (idStr === 'yt-pl-PLxSscENEp7JgVHy1m2-yD5jbgOGDyqSLc' || idStr.includes('PLxSscENEp7JgVHy1m2-yD5jbgOGDyqSLc') || brokenAnimesSet.has(idStr)) {
    return true;
  }
  if (!anime.title || anime.title === 'Unknown Title') {
    return true;
  }
  return false;
};

// Check if anime is strictly a cartoon
const CARTOON_KEYWORDS = [
  'ben 10', 'ben10', 'transformers', 'the loud house', 'loud house', 'avatar: the last airbender',
  'avatar the last airbender', 'the legend of korra', 'legend of korra', 'korra', 'teen titans',
  'generator rex', 'gravity falls', 'adventure time', 'regular show', 'phineas and ferb',
  'rick and morty', 'doraemon', 'shin-chan', 'shin chan', 'shinchan', 'ninja hattori', 'oggy',
  'tom and jerry', 'courage the cowardly dog', 'chhota bheem', 'motu patlu', 'roll no 21',
  'dexter', 'powerpuff girls', 'johnny bravo', 'samurai jack', 'spongebob', 'sponge bob',
  'scooby-doo', 'scooby doo', 'we bare bears', 'gumball', 'arcane', 'invincible',
  'batman', 'spider-man', 'spiderman', 'superman', 'justice league', 'x-men'
];

const isCartoonItem = (a: any): boolean => {
  if (!a) return false;
  if (a.isCartoon === true || a.type === 'Cartoon' || a.format === 'CARTOON') return true;
  if (a.categories && (a.categories.cartoon === true || a.categories.cartoons === true || a.categories['just-in-cartoons'] === true)) return true;
  if (Array.isArray(a.genres) && a.genres.some((g: string) => {
    const s = String(g).toLowerCase();
    return s.includes('cartoon') || s.includes('western animation');
  })) return true;
  const title = (a.title || a.name || '').toLowerCase();
  const idStr = (String(a.id || '')).toLowerCase();
  return CARTOON_KEYWORDS.some(kw => title.includes(kw) || idStr.includes(kw.replace(/\s+/g, '-')) || idStr.includes(kw.replace(/\s+/g, '')));
};

// Check if anime is an actual movie
const isStrictMovie = (a: any): boolean => {
  if (!a) return false;
  const typeStr = String(a.type || a.format || '').toLowerCase();
  if (typeStr === 'movie' || typeStr === 'film') return true;
  if (a.categories?.movies === true || a.categories?.movie === true) return true;
  if (Array.isArray(a.genres) && a.genres.some((g: string) => String(g).toLowerCase() === 'movie' || String(g).toLowerCase() === 'film')) return true;
  return false;
};

// Canonical key generator for strict deduplication
const getAnimeCanonicalKey = (a: any): string => {
  if (!a) return '';
  const rawTitle = String(a.title || a.name || '').trim();
  const formatTag = String(a.type || a.format || '').toLowerCase().includes('movie') ? '_movie' : '';
  const cleanTitle = rawTitle
    .toLowerCase()
    .replace(/\[.*?\]/g, '')
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]/g, '')
    .trim();
  const idKey = String(a.id || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return cleanTitle && cleanTitle.length >= 3 ? `${cleanTitle}${formatTag}` : idKey;
};

// Strictly deduplicate any anime array by unique ID and canonical title key
const deduplicateAnimes = (list: any[]): Anime[] => {
  if (!Array.isArray(list)) return [];
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const result: Anime[] = [];
  for (const raw of list) {
    if (!raw) continue;
    const a = mapAnime(raw);
    if (!a || !a.id || isBrokenAnime(a)) continue;
    const normId = String(a.id).trim().toLowerCase();
    const titleKey = getAnimeCanonicalKey(a);

    if (seenIds.has(normId)) continue;
    if (titleKey && seenTitles.has(titleKey)) continue;

    seenIds.add(normId);
    if (titleKey) seenTitles.add(titleKey);
    result.push(a);
  }
  return result;
};

interface DynamicSectionData {
  id: string;
  title: string;
  link: string;
  items: Anime[];
  displayOrder?: number;
}

interface HomeSectionRowProps {
  id: string;
  title: string;
  link: string;
  items: Anime[];
  loading?: boolean;
}

function HomeSectionRow({ id, title, link, items, loading = false }: HomeSectionRowProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [showLeftArrow, setShowLeftArrow] = useState(false);
  const [showRightArrow, setShowRightArrow] = useState(true);

  const handleScroll = () => {
    if (scrollRef.current) {
      const { scrollLeft, scrollWidth, clientWidth } = scrollRef.current;
      setShowLeftArrow(scrollLeft > 10);
      setShowRightArrow(scrollLeft < scrollWidth - clientWidth - 10);
    }
  };

  const scroll = (direction: 'left' | 'right') => {
    if (scrollRef.current) {
      const { scrollLeft, clientWidth } = scrollRef.current;
      const amount = clientWidth * 0.75;
      scrollRef.current.scrollTo({
        left: direction === 'left' ? scrollLeft - amount : scrollLeft + amount,
        behavior: 'smooth'
      });
    }
  };

  if (!loading && (!items || items.length === 0)) {
    return null;
  }

  return (
    <div id={`sec-${id}`} className="py-4 border-b border-blue-500/15 relative group">
      {/* Section Header */}
      <div className="flex items-center justify-between mb-3 px-1">
        <h2 className="text-base sm:text-lg font-bold text-white tracking-tight flex items-center gap-2">
          {title}
        </h2>
        <Link 
          to={link}
          className="text-xs text-[#00d2ff] hover:text-white font-semibold uppercase tracking-wider transition-colors flex items-center gap-1 group/btn"
        >
          <span>View All</span>
          <ArrowRight size={14} className="group-hover/btn:translate-x-0.5 transition-transform" />
        </Link>
      </div>

      {/* Real Pikachu Loader while row data is genuinely loading */}
      {loading ? (
        <div className="relative h-44 sm:h-52 flex items-center justify-center">
          <RealLoaderOverlay variant="inline" size="md" testId={`section-loader-${id}`} />
        </div>
      ) : (
        <div className="relative">
          {/* Scroll Navigation Buttons */}
          {showLeftArrow && (
            <button
              onClick={() => scroll('left')}
              aria-label="Scroll left"
              className="absolute left-1 top-1/2 -translate-y-1/2 z-30 bg-[#0c1427]/90 hover:bg-[#13203c] text-white p-2 rounded-full border border-white/20 opacity-0 group-hover:opacity-100 transition-all duration-200 shadow-xl cursor-pointer"
            >
              <ChevronLeft size={16} />
            </button>
          )}
          {showRightArrow && (
            <button
              onClick={() => scroll('right')}
              aria-label="Scroll right"
              className="absolute right-1 top-1/2 -translate-y-1/2 z-30 bg-[#0c1427]/90 hover:bg-[#13203c] text-white p-2 rounded-full border border-white/20 opacity-0 group-hover:opacity-100 transition-all duration-200 shadow-xl cursor-pointer"
            >
              <ChevronRight size={16} />
            </button>
          )}

          {/* Horizontal Anime Card Row (strictly deduplicated, no repeating cards) */}
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="flex gap-3 sm:gap-3.5 overflow-x-auto scrollbar-none scroll-smooth pb-2 touch-pan-x"
          >
            {items.map((anime, index) => (
              <div
                key={`${id}-${anime.id || 'card'}-${index}`}
                className="w-[118px] xs:w-[128px] sm:w-[145px] md:w-[160px] shrink-0"
              >
                <AnimeCard anime={anime} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function Home() {
  const navigate = useNavigate();
  const initialSnapshot = useMemo(() => readHomeSnapshot(), []);
  const hasSnapshotData = Boolean(
    initialSnapshot &&
      ((initialSnapshot.top10Anime?.length || 0) > 0 ||
        (initialSnapshot.dynamicSectionsList?.length || 0) > 0)
  );
  const [loading, setLoading] = useState(!hasSnapshotData);
  
  // Section data states (hydrated synchronously from cached snapshot on return)
  const [top10Anime, setTop10Anime] = useState<Anime[]>(() => initialSnapshot?.top10Anime || []);
  const [justInCartoonsAnime, setJustInCartoonsAnime] = useState<Anime[]>(() => initialSnapshot?.justInCartoonsAnime || []);
  const [mustWatchFilmsAnime, setMustWatchFilmsAnime] = useState<Anime[]>(() => initialSnapshot?.mustWatchFilmsAnime || []);
  const [dynamicSectionsList, setDynamicSectionsList] = useState<DynamicSectionData[]>(() => initialSnapshot?.dynamicSectionsList || []);
  const [multiSourceSections, setMultiSourceSections] = useState<DynamicSectionData[]>(() => initialSnapshot?.multiSourceSections || []);
  
  // All loaded anime catalogue for instant A-Z lookup
  const [allCatalogAnime, setAllCatalogAnime] = useState<Anime[]>(() => initialSnapshot?.allCatalogAnime || []);
  const hasVisibleDataRef = useRef<boolean>(hasSnapshotData);
  hasVisibleDataRef.current = top10Anime.length > 0 || dynamicSectionsList.length > 0;

  // Quick A to Z State
  const [selectedLetter, setSelectedLetter] = useState<string | null>(null);
  const [azSearchQuery, setAzSearchQuery] = useState('');
  const [liveAzResults, setLiveAzResults] = useState<Anime[]>([]);
  const [azLoading, setAzLoading] = useState(false);
  const letterResultsRef = useRef<HTMLDivElement>(null);

  // Top Scenic Banner Pill Search State
  const [heroSearchQuery, setHeroSearchQuery] = useState('');
  const [heroSuggestions, setHeroSuggestions] = useState<any[]>([]);
  const [heroSearching, setHeroSearching] = useState(false);
  const [heroSuggestionsOpen, setHeroSuggestionsOpen] = useState(false);
  const heroSearchBoxRef = useRef<HTMLFormElement>(null);
  const heroSearchSeqRef = useRef(0);

  useEffect(() => {
    const handleOutside = (ev: MouseEvent) => {
      if (heroSearchBoxRef.current && !heroSearchBoxRef.current.contains(ev.target as Node)) {
        setHeroSuggestionsOpen(false);
      }
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setHeroSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  useEffect(() => {
    const q = heroSearchQuery.trim();
    if (q.length < 2) {
      heroSearchSeqRef.current += 1;
      setHeroSuggestions([]);
      setHeroSearching(false);
      return;
    }

    const seq = ++heroSearchSeqRef.current;
    const ctrl = new AbortController();
    setHeroSearching(true);

    const timer = setTimeout(() => {
      api.suggestions(q, ctrl.signal)
        .then((items) => {
          if (ctrl.signal.aborted || seq !== heroSearchSeqRef.current) return;
          setHeroSuggestions(Array.isArray(items) ? items : []);
          setHeroSearching(false);
        })
        .catch(() => {
          if (ctrl.signal.aborted || seq !== heroSearchSeqRef.current) return;
          setHeroSuggestions([]);
          setHeroSearching(false);
        });
    }, 150);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [heroSearchQuery]);

  const handleHeroSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = heroSearchQuery.trim();
    setHeroSuggestionsOpen(false);
    if (q) {
      navigate(`/search?q=${encodeURIComponent(q)}`);
    } else {
      navigate('/search');
    }
  };

  const isCwMovedRef = useRef(false);
  const cwStartPosRef = useRef({ x: 0, y: 0 });

  const handleCwTouchStart = (e: React.TouchEvent) => {
    if (e.touches && e.touches[0]) {
      cwStartPosRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      isCwMovedRef.current = false;
    }
  };

  const handleCwTouchMove = (e: React.TouchEvent) => {
    if (e.touches && e.touches[0]) {
      const dx = Math.abs(e.touches[0].clientX - cwStartPosRef.current.x);
      const dy = Math.abs(e.touches[0].clientY - cwStartPosRef.current.y);
      if (dx > 6 || dy > 6) {
        isCwMovedRef.current = true;
      }
    }
  };

  const handleCwClick = (e: React.MouseEvent) => {
    if (isCwMovedRef.current) {
      e.preventDefault();
      e.stopPropagation();
      isCwMovedRef.current = false;
    }
  };

  const { watchHistory } = useAppStore();
  const continueWatchingList = Object.values(watchHistory || {})
    .sort((a: any, b: any) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 6);

  // Main data loader with strict per-section deduplication, cached SWR restore, and 100% live API feeds
  const loadHomeData = useCallback(async (options?: { force?: boolean }) => {
    if (!hasVisibleDataRef.current) {
      setLoading(true);
    }
    try {
      const force = Boolean(options?.force);

      // 1. Fetch all live feeds in parallel (non-blocking with graceful timeouts)
      const [
        homeData,
        catalogueJson,
        animesaltJson,
        watchAnimeWorldJson,
        renimeLangIndexJson,
        actionJson,
        fantasyJson,
        romanceJson,
        scifiJson,
      ] = await Promise.all([
        api.home(force).catch(() => null),
        fetchJsonWithTimeout('/api/anivault/catalogue', 6500),
        fetchJsonWithTimeout('/api/renime/home?provider=animesalt', 5500),
        fetchJsonWithTimeout('/api/renime/home?provider=watchanimeworld', 5500),
        fetchJsonWithTimeout('/api/renime/language-index', 5000),
        fetchJsonWithTimeout('/api/emnex/category/action', 6000),
        fetchJsonWithTimeout('/api/emnex/category/fantasy', 6000),
        fetchJsonWithTimeout('/api/emnex/category/romance', 6000),
        fetchJsonWithTimeout('/api/emnex/category/sci-fi', 6000),
      ]);

      // Filter to ensure no broken, placeholder, or invalid-poster items are rendered
      const isValidHomeItem = (a: any) => {
        if (!a || !a.id || isBrokenAnime(a)) return false;
        if (String(a.title || '').startsWith('Image ') || a.title === 'Unknown Title') return false;
        return true;
      };

      const rawHomeData = homeData?.data || {};
      const homeCat = homeData?.catalogue || {};

      const tsHomeTrending = (rawHomeData.trending || []).map(mapAnime).filter(isValidHomeItem);
      const tsHomePopular = (rawHomeData.mostPopular || []).map(mapAnime).filter(isValidHomeItem);
      const tsHomeRecent = (rawHomeData.newAdded || []).map(mapAnime).filter(isValidHomeItem);
      const tsHomeUpdated = (rawHomeData.latestEpisode || []).map(mapAnime).filter(isValidHomeItem);
      const tsHomeCompleted = (rawHomeData.completedAnimes || []).map(mapAnime).filter(isValidHomeItem);
      const tsHomeFavorite = (rawHomeData.mostFavoriteAnimes || []).map(mapAnime).filter(isValidHomeItem);
      const tsHomeUpcoming = (rawHomeData.topUpcomingAnimes || []).map(mapAnime).filter(isValidHomeItem);
      const tsHomeMovies = (rawHomeData.movies || []).map(mapAnime).filter(isValidHomeItem);

      const avSeasonal = (
        Array.isArray(catalogueJson?.data?.seasonal) && catalogueJson.data.seasonal.length > 0
          ? catalogueJson.data.seasonal
          : (Array.isArray(homeCat.seasonal) ? homeCat.seasonal : [])
      ).map(mapAnime).filter(isValidHomeItem);

      const avBulk = (
        Array.isArray(catalogueJson?.data?.bulk) && catalogueJson.data.bulk.length > 0
          ? catalogueJson.data.bulk
          : (Array.isArray(homeCat.bulk) ? homeCat.bulk : [])
      ).map(mapAnime).filter(isValidHomeItem);

      const catAction = (Array.isArray(actionJson?.data) ? actionJson.data : []).map(mapAnime).filter(isValidHomeItem);
      const catFantasy = (Array.isArray(fantasyJson?.data) ? fantasyJson.data : []).map(mapAnime).filter(isValidHomeItem);
      const catRomance = (Array.isArray(romanceJson?.data) ? romanceJson.data : []).map(mapAnime).filter(isValidHomeItem);
      const catSciFi = (Array.isArray(scifiJson?.data) ? scifiJson.data : []).map(mapAnime).filter(isValidHomeItem);

      // Build normalized AniList lookup map across all live AniList feeds for ID/metadata enrichment
      const anilistLookupMap = new Map<string, Anime>();
      const registerAniListCandidate = (item: Anime) => {
        if (!item || !item.id || isBrokenAnime(item)) return;
        const keys = [
          normalizeMatchTitle(item.title),
          normalizeMatchTitle((item as any).titleEnglish),
          normalizeMatchTitle((item as any).romajiTitle),
          normalizeMatchTitle((item as any).titles?.english),
          normalizeMatchTitle((item as any).titles?.romaji),
        ].filter((k) => k.length >= 2);
        for (const k of keys) {
          const existing = anilistLookupMap.get(k);
          const existingNumeric = existing && /^\d+$/.test(String(existing.id));
          const candidateNumeric = /^\d+$/.test(String(item.id));
          if (!existing || (!existingNumeric && candidateNumeric)) {
            anilistLookupMap.set(k, item);
          }
        }
      };

      [
        ...tsHomeTrending,
        ...tsHomePopular,
        ...tsHomeRecent,
        ...tsHomeUpdated,
        ...tsHomeMovies,
        ...tsHomeCompleted,
        ...tsHomeFavorite,
        ...tsHomeUpcoming,
        ...avSeasonal,
        ...avBulk,
        ...catAction,
        ...catFantasy,
        ...catRomance,
        ...catSciFi,
      ].forEach(registerAniListCandidate);

      // Parse live API 3 (/api/renime/home + /api/renime/language-index) feeds
      const saltData = animesaltJson?.data || {};
      const wawData = watchAnimeWorldJson?.data || {};
      const langIndexData = renimeLangIndexJson?.data || {};

      const renimeHindiTitleSet = new Set<string>();
      const renimeEnglishTitleSet = new Set<string>();
      if (Array.isArray(langIndexData.hindiTitles)) {
        for (const t of langIndexData.hindiTitles) {
          const k = normalizeMatchTitle(t);
          if (k.length >= 2) renimeHindiTitleSet.add(k);
        }
      }
      if (Array.isArray(langIndexData.englishTitles)) {
        for (const t of langIndexData.englishTitles) {
          const k = normalizeMatchTitle(t);
          if (k.length >= 2) renimeEnglishTitleSet.add(k);
        }
      }
      const collectDubTitle = (raw: any) => {
        const key = normalizeMatchTitle(raw?.title || raw?.name);
        if (key.length >= 2) renimeHindiTitleSet.add(key);
      };

      const saltShowsRaw = [
        ...(Array.isArray(saltData.newestDrops) ? saltData.newestDrops : []),
        ...(Array.isArray(saltData.newAnimeArrivals) ? saltData.newAnimeArrivals : []),
        ...(Array.isArray(saltData.mostWatchedShows) ? saltData.mostWatchedShows : []),
      ];
      const wawShowsRaw = [
        ...(Array.isArray(wawData.newestDrops) ? wawData.newestDrops : []),
        ...(Array.isArray(wawData.newAnimeArrivals) ? wawData.newAnimeArrivals : []),
        ...(Array.isArray(wawData.mostWatchedShows) ? wawData.mostWatchedShows : []),
      ];
      const saltMoviesRaw = [
        ...(Array.isArray(saltData.animeMovies) ? saltData.animeMovies : []),
        ...(Array.isArray(saltData.mostWatchedFilms) ? saltData.mostWatchedFilms : []),
      ];
      const wawMoviesRaw = [
        ...(Array.isArray(wawData.animeMovies) ? wawData.animeMovies : []),
        ...(Array.isArray(wawData.mostWatchedFilms) ? wawData.mostWatchedFilms : []),
      ];
      const saltCartoonsRaw = [
        ...(Array.isArray(saltData.cartoonSeries) ? saltData.cartoonSeries : []),
        ...(Array.isArray(saltData.cartoonFilms) ? saltData.cartoonFilms : []),
      ];

      [...saltShowsRaw, ...wawShowsRaw, ...saltMoviesRaw, ...wawMoviesRaw].forEach(collectDubTitle);

      // Cross-tag verified Hindi, English Dub & Multi-Audio availability on any matching anime card
      const tagLiveDub = (item: Anime): Anime => {
        if (!item) return item;
        const keys = [
          normalizeMatchTitle(item.title),
          normalizeMatchTitle((item as any).titleEnglish),
          normalizeMatchTitle((item as any).romajiTitle),
        ].filter(Boolean);
        const hasLiveHindi = keys.some((k) => renimeHindiTitleSet.has(k));
        const hasLiveEnglish = keys.some((k) => renimeEnglishTitleSet.has(k));
        const hindiAvailable = Boolean(item.hindiAvailable === true || hasLiveHindi);
        const dubAvailable = Boolean(item.dubAvailable === true || hasLiveEnglish);
        const language =
          hindiAvailable && dubAvailable
            ? 'Multi-Audio'
            : hindiAvailable
            ? 'Hindi'
            : dubAvailable
            ? 'Eng Dub'
            : item.language || undefined;
        return {
          ...item,
          subAvailable: item.subAvailable ?? true,
          dubAvailable,
          hindiAvailable,
          language,
        };
      };

      // Map ReNime item safely: resolve matching AniList ID when available, else attach provider=renime hints
      const mapRenimeItem = (
        raw: any,
        renimeProvider: 'animesalt' | 'watchanimeworld',
        isCartoonOverride = false
      ): Anime | null => {
        if (!raw || !raw.id || !raw.title) return null;
        if (String(raw.title).startsWith('Image ') || raw.title === 'Unknown Title') return null;

        const normTitle = normalizeMatchTitle(raw.title);
        const matchedAl = !isCartoonOverride && normTitle ? anilistLookupMap.get(normTitle) : undefined;
        const rawPoster = raw.image || raw.poster || '';
        const fallbackAlPoster = matchedAl?.poster && !isInvalidPoster(matchedAl.poster) ? matchedAl.poster : '';
        const chosenPoster = !isInvalidPoster(rawPoster) ? rawPoster : fallbackAlPoster;
        if (!chosenPoster || isInvalidPoster(chosenPoster)) return null;

        const hasEng =
          renimeEnglishTitleSet.has(normTitle) ||
          Boolean(matchedAl?.dubAvailable === true);
        const langBadge = hasEng ? 'Multi-Audio' : 'Hindi';

        if (matchedAl && !isCartoonOverride) {
          return mapAnime({
            ...matchedAl,
            poster: fallbackAlPoster || chosenPoster,
            banner: matchedAl.banner || chosenPoster,
            subAvailable: true,
            dubAvailable: hasEng,
            hindiAvailable: true,
            language: langBadge,
          });
        }

        const isMovieType = String(raw.type || '').toLowerCase() === 'movie';
        return mapAnime({
          ...raw,
          id: String(raw.id),
          title: raw.title,
          poster: chosenPoster,
          banner: raw.banner || chosenPoster,
          type: isCartoonOverride ? (isMovieType ? 'Movie' : 'Cartoon') : (isMovieType ? 'Movie' : 'TV'),
          format: isMovieType ? 'MOVIE' : (isCartoonOverride ? 'CARTOON' : 'TV'),
          isCartoon: isCartoonOverride || isCartoonItem(raw),
          subAvailable: true,
          dubAvailable: hasEng,
          hindiAvailable: true,
          language: langBadge,
          provider: 'renime',
          renimeProvider,
        });
      };

      const renimeDubShows = deduplicateAnimes([
        ...saltShowsRaw.map((r) => mapRenimeItem(r, 'animesalt', false)).filter(Boolean),
        ...wawShowsRaw.map((r) => mapRenimeItem(r, 'watchanimeworld', false)).filter(Boolean),
      ]).filter((a) => !isCartoonItem(a) && !isStrictMovie(a) && !isInvalidPoster(a.poster));

      const renimeDubMovies = deduplicateAnimes([
        ...saltMoviesRaw.map((r) => mapRenimeItem(r, 'animesalt', false)).filter(Boolean),
        ...wawMoviesRaw.map((r) => mapRenimeItem(r, 'watchanimeworld', false)).filter(Boolean),
      ]).filter((a) => !isCartoonItem(a) && !isInvalidPoster(a.poster));

      const renimeCartoonItems = deduplicateAnimes(
        saltCartoonsRaw.map((r) => mapRenimeItem(r, 'animesalt', true)).filter(Boolean)
      ).filter((a) => !isInvalidPoster(a.poster));

      // Extract clean, live-only lists tagged with real dub availability
      const rawTrendingList = deduplicateAnimes(tsHomeTrending)
        .filter((a) => !isCartoonItem(a) && !isStrictMovie(a) && !isInvalidPoster(a.poster))
        .map(tagLiveDub);

      const rawPopularList = deduplicateAnimes(tsHomePopular)
        .filter((a) => !isCartoonItem(a) && !isStrictMovie(a) && !isInvalidPoster(a.poster))
        .map(tagLiveDub);

      const rawSeasonalList = deduplicateAnimes([...avSeasonal, ...tsHomeRecent, ...tsHomeUpdated])
        .filter((a) => !isCartoonItem(a) && !isStrictMovie(a) && !isInvalidPoster(a.poster))
        .map(tagLiveDub);

      const rawMoviesList = deduplicateAnimes([
        ...tsHomeMovies,
        ...renimeDubMovies,
        ...tsHomeCompleted.filter(isStrictMovie),
      ])
        .filter((a) => !isCartoonItem(a) && !isInvalidPoster(a.poster))
        .map(tagLiveDub);

      // Collect complete live catalog for Quick A to Z Navigation (zero static filler)
      const fullCatalogMap = new Map<string, Anime>();
      [
        ...rawTrendingList,
        ...rawPopularList,
        ...rawSeasonalList,
        ...rawMoviesList,
        ...renimeDubShows,
        ...renimeCartoonItems,
        ...avBulk.map(tagLiveDub),
        ...catAction.map(tagLiveDub),
        ...catFantasy.map(tagLiveDub),
        ...catRomance.map(tagLiveDub),
        ...catSciFi.map(tagLiveDub),
      ].forEach((a) => {
        if (a && a.id && a.title && !isBrokenAnime(a) && !isInvalidPoster(a.poster)) {
          fullCatalogMap.set(String(a.id).toLowerCase(), a);
        }
      });

      const fullCatalogList = Array.from(fullCatalogMap.values());
      setAllCatalogAnime(fullCatalogList);

      // =========================================================================
      // DEDUPLICATION & SECTION POPULATION PIPELINE (100% Live Data)
      // =========================================================================
      const pageUsedAnimeKeys = new Set<string>();

      const pickUniqueSectionItems = (
        candidates: Anime[],
        count: number,
        fallbackPool: Anime[] = [],
        allowPageOverlapFallback: boolean = false
      ): Anime[] => {
        const selected: Anime[] = [];
        const localSectionIds = new Set<string>();
        const localSectionKeys = new Set<string>();

        const registerItem = (item: Anime) => {
          const key = getAnimeCanonicalKey(item);
          const idKey = String(item.id).trim().toLowerCase();
          const rawTitle = normalizeMatchTitle(item.title || item.name);

          selected.push(item);
          localSectionKeys.add(key);
          localSectionIds.add(idKey);
          pageUsedAnimeKeys.add(key);
          pageUsedAnimeKeys.add(idKey);
          if (rawTitle) pageUsedAnimeKeys.add(rawTitle);
        };

        const isLocalDuplicate = (item: Anime): boolean => {
          const key = getAnimeCanonicalKey(item);
          const idKey = String(item.id).trim().toLowerCase();
          return localSectionKeys.has(key) || localSectionIds.has(idKey);
        };

        const isPageUsed = (item: Anime): boolean => {
          const key = getAnimeCanonicalKey(item);
          const idKey = String(item.id).trim().toLowerCase();
          const rawTitle = normalizeMatchTitle(item.title || item.name);
          return (
            isLocalDuplicate(item) ||
            pageUsedAnimeKeys.has(key) ||
            pageUsedAnimeKeys.has(idKey) ||
            Boolean(rawTitle && pageUsedAnimeKeys.has(rawTitle))
          );
        };

        // 1. Pick strictly unseen items from candidate pool
        for (const item of candidates) {
          if (!item || !item.id || isBrokenAnime(item) || isInvalidPoster(item.poster)) continue;
          if (isPageUsed(item)) continue;
          registerItem(item);
          if (selected.length >= count) break;
        }

        // 2. If short, pick strictly unseen items from live category fallback pool
        if (selected.length < count && fallbackPool.length > 0) {
          for (const item of fallbackPool) {
            if (!item || !item.id || isBrokenAnime(item) || isInvalidPoster(item.poster)) continue;
            if (isPageUsed(item)) continue;
            registerItem(item);
            if (selected.length >= count) break;
          }
        }

        // 3. If requested for a specific live category (e.g. Hindi Dubbed or a specific Genre), allow non-duplicate items from same live category pool
        if (allowPageOverlapFallback && selected.length < Math.min(count, 8)) {
          for (const item of candidates) {
            if (!item || !item.id || isBrokenAnime(item) || isInvalidPoster(item.poster)) continue;
            if (isLocalDuplicate(item)) continue;
            registerItem(item);
            if (selected.length >= count) break;
          }
        }

        return selected;
      };

      // 1. 🏆 TOP 10 TODAY (10 unique live top-ranked anime from trending + mostPopular)
      const topPool = deduplicateAnimes([
        ...rawTrendingList,
        ...rawPopularList,
      ]).filter((a) => !isCartoonItem(a) && !isStrictMovie(a) && !isBrokenAnime(a) && !isInvalidPoster(a.poster));
      const top10Selected = pickUniqueSectionItems(topPool, 10);
      setTop10Anime(top10Selected);

      // 2. 🎨 Just In Cartoons (Strictly verified live API 3 cartoons with valid posters & resolvers)
      const cartoonsSelected = pickUniqueSectionItems(renimeCartoonItems, 14);
      setJustInCartoonsAnime(cartoonsSelected);

      // 3. 🍿 Must Watch Anime Films (Live /api/emnex/home movies + live API 3 films)
      const mustWatchFilmsSelected = pickUniqueSectionItems(rawMoviesList, 12);
      setMustWatchFilmsAnime(mustWatchFilmsSelected);

      // =========================================================================
      // LIVE CATEGORY RAILS PIPELINE
      // =========================================================================
      const dynamicSections: DynamicSectionData[] = [];
      const addedSectionSlugs = new Set<string>();

      // Include configured dynamic sections from backend when present (using live pool only)
      if (homeData && Array.isArray(homeData.dynamicSections) && homeData.dynamicSections.length > 0) {
        for (const sec of homeData.dynamicSections) {
          if (sec.visible === false || sec.status === 'draft') continue;
          const slug = (sec.slug || sec.id || '').toLowerCase().trim();
          if (slug === 'top10' || slug === 'cartoons' || slug === 'just-in-cartoons') continue;

          let secPool: Anime[] = [];
          if (Array.isArray(sec.animes) && sec.animes.length > 0) {
            secPool = deduplicateAnimes(sec.animes.filter((a) => !isCartoonItem(a))).map(tagLiveDub);
          }

          const matchedFromLivePool = fullCatalogList.filter((a) => {
            if (isCartoonItem(a)) return false;
            if (hasCategory(a, sec.slug) || hasCategory(a, sec.name) || hasCategory(a, sec.id)) return true;
            if (sec.name && matchGenre(sec.name, parseAnimeGenres(a.genres))) return true;
            if (sec.slug && matchGenre(sec.slug, parseAnimeGenres(a.genres))) return true;
            return false;
          });

          const secSelected = pickUniqueSectionItems(secPool, sec.numCards || 14, matchedFromLivePool);
          if (secSelected.length >= 3) {
            addedSectionSlugs.add(slug);
            let link = `/search?genre=${encodeURIComponent(sec.name || sec.slug)}`;
            if (slug.includes('movie')) link = '/search?type=MOVIE';
            else if (slug.includes('hindi')) link = '/search?genre=Hindi+Dubbed';
            else if (slug.includes('popular') || slug.includes('favorite')) link = '/search?sort=popularity';
            else if (slug.includes('latest') || slug.includes('recent')) link = '/search?sort=latest';

            dynamicSections.push({
              id: sec.id || slug,
              title: sec.name || sec.title || (slug.charAt(0).toUpperCase() + slug.slice(1)),
              link,
              items: secSelected,
              displayOrder: Number(sec.displayOrder || 99),
            });
          }
        }
      }

      const cleanGenrePool = (list: Anime[]) =>
        deduplicateAnimes(list)
          .filter((a) => !isCartoonItem(a) && !isStrictMovie(a) && !isInvalidPoster(a.poster))
          .map(tagLiveDub);

      const standardSectionConfigs = [
        {
          id: 'new-arrivals',
          slug: 'recentlyadded',
          title: '🆕 New Anime Arrivals & Seasonal',
          link: '/search?sort=latest',
          pool: rawSeasonalList,
        },
        {
          id: 'hindi-dubbed',
          slug: 'hindi-dubbed',
          title: '🎙️ Hindi & Multi-Audio Dubbed Anime',
          link: '/search?genre=Hindi+Dubbed',
          pool: renimeDubShows,
        },
        {
          id: 'action-shounen',
          slug: 'action',
          title: '⚡ Trending Action & Shounen Hits',
          link: '/search?genre=Action',
          pool: cleanGenrePool(catAction),
        },
        {
          id: 'fantasy-supernatural',
          slug: 'fantasy',
          title: '🔮 Fantasy & Supernatural',
          link: '/search?genre=Fantasy',
          pool: cleanGenrePool(catFantasy),
        },
        {
          id: 'romance-drama',
          slug: 'romance',
          title: '💖 Romance & Drama Favorites',
          link: '/search?genre=Romance',
          pool: cleanGenrePool(catRomance),
        },
        {
          id: 'sci-fi-adventures',
          slug: 'sci-fi',
          title: '🚀 Sci-Fi Adventures',
          link: '/search?genre=Sci-Fi',
          pool: cleanGenrePool(catSciFi),
        },
      ];

      for (const std of standardSectionConfigs) {
        if (!addedSectionSlugs.has(std.slug.toLowerCase()) && !addedSectionSlugs.has(std.id.toLowerCase())) {
          const items = pickUniqueSectionItems(std.pool, 14, [], true);
          if (items.length >= 3) {
            dynamicSections.push({
              id: std.id,
              title: std.title,
              link: std.link,
              items,
              displayOrder: dynamicSections.length + 10,
            });
          }
        }
      }

      setDynamicSectionsList(dynamicSections);
      setMultiSourceSections([]);

      writeHomeSnapshot({
        top10Anime: top10Selected,
        justInCartoonsAnime: cartoonsSelected,
        mustWatchFilmsAnime: mustWatchFilmsSelected,
        dynamicSectionsList: dynamicSections,
        multiSourceSections: [],
        allCatalogAnime: fullCatalogList,
        updatedAt: Date.now(),
      });
    } catch (e) {
      console.error("Failed to load home data:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const cacheAgeMs = initialSnapshot?.updatedAt ? Date.now() - initialSnapshot.updatedAt : Infinity;
    if (!hasSnapshotData || cacheAgeMs > 180_000) {
      loadHomeData({ force: false });
    }

    const handleUpdate = () => {
      loadHomeData({ force: true });
    };
    window.addEventListener('anova_anime_updated', handleUpdate);
    window.addEventListener('anova_content_settings_changed', handleUpdate);
    return () => {
      window.removeEventListener('anova_anime_updated', handleUpdate);
      window.removeEventListener('anova_content_settings_changed', handleUpdate);
    };
  }, [loadHomeData, hasSnapshotData, initialSnapshot]);

  // Persist Home scroll offset so returning from Detail/Watch lands smoothly at the same position
  useEffect(() => {
    let rafId = 0;
    const handleScroll = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        saveHomeScrollY(window.scrollY || 0);
      });
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      saveHomeScrollY(window.scrollY || 0);
      window.removeEventListener('scroll', handleScroll);
    };
  }, []);

  // Asynchronously query live API and providers when a letter or search keyword is activated
  useEffect(() => {
    const activeQuery = (selectedLetter === '#' ? '0' : selectedLetter) || azSearchQuery.trim();
    if (!activeQuery) {
      setLiveAzResults([]);
      setAzLoading(false);
      return;
    }

    let isMounted = true;
    setAzLoading(true);
    const timer = setTimeout(async () => {
      try {
        const res = await api.search(activeQuery, 1, {});
        if (isMounted && res && Array.isArray(res.data)) {
          const mapped = res.data.map(mapAnime).filter(a => !isBrokenAnime(a));
          setLiveAzResults(mapped);
        }
      } catch (err) {
        console.error("Live A-Z search failed:", err);
      } finally {
        if (isMounted) setAzLoading(false);
      }
    }, 200);

    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [selectedLetter, azSearchQuery]);

  // Filter anime for the Quick A to Z Navigation
  const filteredLetterAnime = useMemo(() => {
    if (!selectedLetter && !azSearchQuery.trim()) {
      return [];
    }

    // Merge base pre-loaded catalog and dynamic live search results
    const combined = [...allCatalogAnime, ...liveAzResults];
    let results = combined;

    if (selectedLetter) {
      if (selectedLetter === '#') {
        results = results.filter(a => {
          const t = (a.title || '').trim();
          return !/^[a-zA-Z]/i.test(t);
        });
      } else {
        const targetLetter = selectedLetter.toUpperCase();
        results = results.filter(a => {
          const t = (a.title || '').trim().toUpperCase();
          return t.startsWith(targetLetter) || t.includes(targetLetter);
        });
      }
    }

    if (azSearchQuery.trim()) {
      const q = azSearchQuery.trim().toLowerCase();
      results = results.filter(a => {
        const t = (a.title || '').toLowerCase();
        return t.includes(q);
      });
    }

    // Deduplicate and ensure pristine poster
    const unique = Array.from(new Map(results.map(a => [
      String(a.id).toLowerCase(), 
      {
        ...a,
        poster: sanitizePosterUrl(a.poster, a.title, a.id)
      }
    ])).values());

    return unique;
  }, [selectedLetter, azSearchQuery, allCatalogAnime, liveAzResults]);

  const handleLetterClick = (letter: string) => {
    if (selectedLetter === letter) {
      setSelectedLetter(null);
    } else {
      setSelectedLetter(letter);
      setAzSearchQuery('');
      setTimeout(() => {
        if (letterResultsRef.current) {
          letterResultsRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }, 100);
    }
  };

  const homeBackgroundLayer = (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden bg-[#050812]"
    >
      <img
        src={LOADER_BG_IMAGE}
        alt=""
        decoding="async"
        className="w-full h-full object-cover object-top sm:object-[center_18%] opacity-[0.22] scale-[1.02] select-none pointer-events-none"
      />
      <div className="absolute inset-0 bg-gradient-to-b from-[#050812]/65 via-[#050812]/60 to-[#050812]/90" />
    </div>
  );

  const scenicTopSearchHeader = (
    <section
      aria-label="AnOvA Featured Search Header"
      className="relative w-full overflow-visible"
    >
      {/* Atmospheric Anime Scenic Background contained inside header with smooth masked fade into page background */}
      <div
        aria-hidden="true"
        className="absolute inset-x-0 -top-20 bottom-0 pointer-events-none overflow-hidden"
        style={{
          WebkitMaskImage:
            'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.92) 55%, rgba(0,0,0,0.38) 82%, rgba(0,0,0,0) 100%)',
          maskImage:
            'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,0.92) 55%, rgba(0,0,0,0.38) 82%, rgba(0,0,0,0) 100%)',
        }}
      >
        <img
          src={scenicHeaderBg}
          alt=""
          decoding="async"
          className="w-full h-full object-cover object-[center_40%] opacity-85 scale-[1.02] select-none pointer-events-none"
        />
        {/* Subtle dark cinematic scrim for crisp text & search pill legibility */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#050812]/50 via-[#070a14]/35 to-[#050812]/80" />
      </div>

      {/* Centered AnOvA Brand Mark + Translucent Pill Search Bar */}
      <div className="relative z-30 max-w-3xl mx-auto px-4 sm:px-6 pt-8 pb-20 sm:pt-11 sm:pb-24 flex flex-col items-center">
        <Link
          to="/home"
          className="mb-5 sm:mb-6 inline-flex items-center gap-2.5 group select-none"
        >
          <span
            className="text-3xl sm:text-4xl md:text-[42px] font-black tracking-tight text-white drop-shadow-[0_4px_18px_rgba(0,0,0,0.85)] flex items-center"
            style={{
              textShadow: '0 2px 14px rgba(0, 210, 255, 0.35), 0 4px 20px rgba(0, 0, 0, 0.9)',
            }}
          >
            <span className="bg-gradient-to-b from-white via-[#d8f3ff] to-[#38bdf8] bg-clip-text text-transparent">
              AnOvA
            </span>
            <span className="text-[#00d2ff] ml-0.5">.</span>
          </span>
        </Link>

        {/* Rounded Pill Search Bar (translucent glass surface, crisp border, right search icon) */}
        <form
          ref={heroSearchBoxRef}
          onSubmit={handleHeroSearchSubmit}
          className="relative w-full max-w-xl"
        >
          <div className="relative flex items-center rounded-full bg-[#091022]/55 backdrop-blur-md border-[1.5px] border-white/75 hover:border-white focus-within:border-[#00d2ff] focus-within:shadow-[0_0_24px_rgba(0,210,255,0.32)] shadow-[0_10px_32px_rgba(0,0,0,0.55)] transition-all duration-200">
            <input
              type="text"
              value={heroSearchQuery}
              onFocus={() => {
                if (heroSearchQuery.trim().length >= 2) setHeroSuggestionsOpen(true);
              }}
              onChange={(e) => {
                const val = e.target.value;
                setHeroSearchQuery(val);
                setHeroSuggestionsOpen(val.trim().length >= 2);
              }}
              placeholder="Search"
              aria-label="Search anime"
              className="w-full bg-transparent rounded-full py-3 sm:py-3.5 pl-6 pr-20 text-sm sm:text-base text-white placeholder-white/80 font-medium focus:outline-none"
            />

            <div className="absolute right-2.5 flex items-center gap-1.5">
              {heroSearching && (
                <Loader2 size={16} className="text-[#00d2ff] animate-spin mr-1" />
              )}
              {heroSearchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setHeroSearchQuery('');
                    setHeroSuggestions([]);
                    setHeroSuggestionsOpen(false);
                  }}
                  aria-label="Clear search"
                  className="p-1.5 text-white/75 hover:text-white transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              )}
              <button
                type="submit"
                aria-label="Search"
                className="p-2 rounded-full text-white hover:text-[#00d2ff] transition-colors cursor-pointer"
              >
                <SearchIcon size={19} strokeWidth={2.4} />
              </button>
            </div>
          </div>

          {/* Instant Live Search Suggestions Dropdown */}
          {heroSuggestionsOpen && heroSearchQuery.trim().length >= 2 && (
            <div className="absolute top-full left-0 right-0 mt-2.5 bg-[#091124]/95 backdrop-blur-2xl border border-blue-400/30 rounded-2xl shadow-[0_18px_48px_rgba(0,0,0,0.75)] overflow-hidden z-50">
              <div className="px-4 py-2 border-b border-blue-500/15 flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Results</span>
                {heroSearching && <Loader2 size={12} className="text-[#00d2ff] animate-spin" />}
              </div>

              {heroSearching && heroSuggestions.length === 0 ? (
                <div className="py-7 flex flex-col items-center justify-center gap-2 text-xs text-zinc-400">
                  <Loader2 size={18} className="text-[#00d2ff] animate-spin" />
                  <span>Searching...</span>
                </div>
              ) : heroSuggestions.length > 0 ? (
                <div className="max-h-72 overflow-y-auto divide-y divide-blue-500/10">
                  {heroSuggestions.map((item: any, idx: number) => {
                    const rawType = String(item.type || item.format || 'TV').toUpperCase();
                    const badgeType = rawType === 'MOVIE' ? 'MOVIE' : 'SERIES';
                    const hasDub = Boolean(item.dubAvailable || item.dub || (item.dub_count && item.dub_count > 0));
                    const posterSrc = item.poster || item.image || '';
                    return (
                      <button
                        key={`${item.id}-${idx}`}
                        type="button"
                        onClick={() => {
                          setHeroSuggestionsOpen(false);
                          const detailRoute = buildAnimeDetailRoute(item);
                          navigate(detailRoute.to, { state: detailRoute.state });
                        }}
                        className="w-full text-left px-4 py-2.5 hover:bg-[#132046] transition-colors flex items-center gap-3 cursor-pointer"
                      >
                        {posterSrc ? (
                          <img
                            src={posterSrc}
                            alt={item.title}
                            className="w-8 h-11 rounded-md object-cover shrink-0 bg-white/5 border border-white/10"
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-8 h-11 rounded-md shrink-0 bg-blue-500/15 border border-blue-500/20 flex items-center justify-center text-[9px] font-black text-blue-300">
                            TV
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 mb-0.5">
                            <span className="text-[9px] bg-[#00d2ff]/15 text-[#00d2ff] font-extrabold px-1.5 py-0.5 rounded uppercase shrink-0">
                              {badgeType}
                            </span>
                            {item.year && (
                              <span className="text-[10px] text-zinc-400 font-semibold">{item.year}</span>
                            )}
                            <span className="text-[9px] bg-white/10 text-zinc-300 font-bold px-1.5 py-0.5 rounded uppercase">
                              {hasDub ? 'SUB / DUB' : 'SUB'}
                            </span>
                          </div>
                          <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                        </div>
                        <ChevronRight size={14} className="text-zinc-500 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="py-6 text-center text-sm font-semibold text-zinc-400">
                  No results found
                </div>
              )}

              <button
                type="button"
                onClick={() => handleHeroSearchSubmit()}
                className="w-full py-2.5 px-4 bg-[#0f1a38] hover:bg-[#16254e] border-t border-blue-500/20 text-xs font-black uppercase tracking-wider text-[#00d2ff] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>More results</span>
                <ChevronRight size={14} />
              </button>
            </div>
          )}
        </form>
      </div>
    </section>
  );

  if (loading && top10Anime.length === 0 && dynamicSectionsList.length === 0) {
    return (
      <div className="relative min-h-[82vh] pb-24">
        {homeBackgroundLayer}
        {scenicTopSearchHeader}
        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 min-h-[38vh] flex items-center justify-center">
          <RealLoaderOverlay variant="inline" size="lg" testId="home-page-loader" />
        </div>
      </div>
    );
  }

  return (
    <div className="relative pb-20 min-h-screen">
      {/* Persistent Ash & Pikachu Home Background */}
      {homeBackgroundLayer}

      {/* Top Scenic Anime Header + Pill Search Bar */}
      {scenicTopSearchHeader}

      {/* Main Home Sections Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-4 mt-1 relative z-10">
        
        {/* CONTINUE WATCHING (if user has active history) */}
        {continueWatchingList.length > 0 && (
          <div className="py-4 border-b border-blue-500/20">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base md:text-lg font-bold text-white tracking-tight flex items-center gap-2 uppercase">
                <RotateCcw size={16} className="text-[#00d2ff]" />
                <span>Continue Watching</span>
              </h2>
            </div>
            
            <div className="flex gap-3 sm:gap-3.5 overflow-x-auto scrollbar-none scroll-smooth pb-2 touch-pan-x">
              {continueWatchingList.map((item: any) => {
                const watchRoute = buildAnimeWatchRoute(
                  {
                    id: item.animeId,
                    anilistId: item.anilistId,
                    malId: item.malId,
                    title: item.animeTitle,
                    poster: item.animePoster,
                  },
                  { ep: item.episode }
                );
                return (
                <Link 
                  key={item.animeId} 
                  to={watchRoute.to}
                  state={watchRoute.state}
                  onTouchStart={handleCwTouchStart}
                  onTouchMove={handleCwTouchMove}
                  onClick={handleCwClick}
                  className="w-[225px] sm:w-[250px] shrink-0 flex gap-3 bg-[#0d1630]/90 backdrop-blur-sm p-2.5 rounded-2xl border border-blue-500/20 hover:border-[#00d2ff]/60 hover:shadow-[0_0_20px_rgba(0,210,255,0.35)] transition-all duration-300 group touch-action-manipulation shadow-md"
                >
                  <div className="w-14 h-[72px] sm:w-16 sm:h-20 relative overflow-hidden rounded-xl shrink-0 bg-[#060a14]">
                    <img 
                      src={sanitizePosterUrl(item.animePoster, item.animeTitle, item.animeId)} 
                      alt={item.animeTitle} 
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" 
                    />
                    <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <Play fill="white" size={14} className="text-white" />
                    </div>
                  </div>
                  <div className="flex-1 min-w-0 flex flex-col justify-between py-1">
                    <div className="min-w-0">
                      <h3 className="font-semibold text-xs sm:text-sm text-white line-clamp-1 group-hover:text-[#00d2ff] transition-colors">{item.animeTitle}</h3>
                      <p className="text-[11px] text-zinc-400 mt-0.5">Episode {item.episode}</p>
                    </div>
                    <div className="w-full bg-[#060a14] rounded-full h-1">
                      <div 
                        className="bg-gradient-to-r from-[#0066ff] to-[#00d2ff] h-1 rounded-full shadow-[0_0_8px_#00d2ff]" 
                        style={{ width: item.duration > 0 ? `${(item.time / item.duration) * 100}%` : '40%' }}
                      />
                    </div>
                  </div>
                </Link>
                );
              })}
            </div>
          </div>
        )}

        {/* 1. 🏆 TOP 10 TODAY */}
        <Top10Ranked animes={top10Anime} />

        {/* Network Browser Section (Disney+ Hotstar, Crunchyroll, Disney Channel, Hungama) */}
        <NetworkSection />

        {/* 2. 🎨 Just In Cartoons (Strictly Cartoons, deduplicated) */}
        {justInCartoonsAnime.length > 0 && (
          <HomeSectionRow
            id="just-in-cartoons"
            title="🎨 Just In Cartoons"
            link="/search?genre=Cartoons"
            items={justInCartoonsAnime}
            loading={loading}
          />
        )}

        {/* 3. 🍿 Must Watch Anime Films */}
        {mustWatchFilmsAnime.length > 0 && (
          <HomeSectionRow
            id="must-watch-films"
            title="🍿 Must Watch Anime Films"
            link="/search?type=MOVIE&sort=popularity"
            items={mustWatchFilmsAnime}
            loading={loading}
          />
        )}

        {/* Dynamic Category Sections Stream (Populated dynamically from database/API) */}
        {dynamicSectionsList.map((section) => (
          <HomeSectionRow
            key={section.id}
            id={section.id}
            title={section.title}
            link={section.link}
            items={section.items}
            loading={loading}
          />
        ))}

        {/* Multi-Source Rows (Anime Indo, Animekompi, Samehadaku, Anoboy) */}
        {multiSourceSections.map((section) => (
          <HomeSectionRow
            key={section.id}
            id={section.id}
            title={section.title}
            link={section.link}
            items={section.items}
            loading={false}
          />
        ))}

        {/* ========================================================================= */}
        {/* QUICK A TO Z NAVIGATION (Reference Image Exact Match) */}
        {/* ========================================================================= */}
        <div className="pt-8 pb-10 border-t border-blue-500/20">
          <div className="text-center max-w-2xl mx-auto mb-6">
            <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight flex items-center justify-center gap-2">
              <Sparkles size={20} className="text-[#00d2ff]" />
              <span>Quick A to Z Navigation</span>
            </h2>
            <p className="text-xs sm:text-sm text-zinc-400 mt-1">
              Select any letter to instantly filter anime titles or search alphabetically
            </p>
          </div>

          {/* Quick Search Input Box */}
          <div className="max-w-md mx-auto mb-6 relative">
            <div className="relative flex items-center">
              <SearchIcon size={16} className="absolute left-4 text-[#00d2ff]/80 pointer-events-none" />
              <input
                type="text"
                value={azSearchQuery}
                onChange={(e) => {
                  setAzSearchQuery(e.target.value);
                  if (e.target.value.trim() && selectedLetter) {
                    setSelectedLetter(null);
                  }
                }}
                placeholder="Search anime title or letter..."
                className="w-full bg-[#0d1630] border border-blue-500/30 rounded-xl pl-11 pr-10 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-[#00d2ff] focus:ring-1 focus:ring-[#00d2ff] shadow-inner transition-all"
              />
              {azSearchQuery && (
                <button 
                  onClick={() => setAzSearchQuery('')}
                  className="absolute right-3 text-zinc-400 hover:text-white p-1 cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Alphabet Letter Grid */}
          <div className="grid grid-cols-7 sm:grid-cols-9 md:grid-cols-14 gap-2 sm:gap-2.5 max-w-4xl mx-auto px-2">
            {ALPHABET_LIST.map((letter) => {
              const isSelected = selectedLetter === letter;
              return (
                <button
                  key={letter}
                  onClick={() => handleLetterClick(letter)}
                  className={`py-3 sm:py-3.5 rounded-xl font-bold text-sm sm:text-base flex items-center justify-center transition-all duration-200 cursor-pointer shadow-md ${
                    isSelected
                      ? 'bg-[#00d2ff] text-[#060a14] font-black shadow-[0_0_20px_rgba(0,210,255,0.7)] scale-105 ring-2 ring-white/50'
                      : 'bg-[#0d1630] hover:bg-[#162344] text-zinc-200 hover:text-white border border-blue-500/25 hover:border-[#00d2ff]/60 hover:shadow-[0_0_12px_rgba(0,210,255,0.3)] active:scale-95'
                  }`}
                >
                  {letter}
                </button>
              );
            })}
          </div>

          {/* Instant A-Z Results Display */}
          {(selectedLetter || azSearchQuery.trim()) && (
            <div ref={letterResultsRef} className="mt-8 bg-[#091124] border border-blue-500/30 rounded-2xl p-4 sm:p-6 shadow-[0_0_30px_rgba(0,102,255,0.15)]">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-4 border-b border-blue-500/20 mb-5">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-lg bg-[#00d2ff] text-[#060a14] font-black text-base flex items-center justify-center shadow-[0_0_12px_#00d2ff]">
                    {selectedLetter || azSearchQuery.charAt(0).toUpperCase()}
                  </span>
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <span>{selectedLetter ? `Anime starting with "${selectedLetter}"` : `Results for "${azSearchQuery}"`}</span>
                      {azLoading && <Loader2 size={14} className="animate-spin text-[#00d2ff]" />}
                    </h3>
                    <p className="text-xs text-zinc-400">
                      {filteredLetterAnime.length} title{filteredLetterAnime.length !== 1 ? 's' : ''} found
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
                  <button
                    onClick={() => {
                      const queryParam = selectedLetter ? (selectedLetter === '#' ? '0' : selectedLetter) : azSearchQuery;
                      navigate(`/search?q=${encodeURIComponent(queryParam)}`);
                    }}
                    className="text-xs bg-[#0066ff] hover:bg-[#0052cc] text-white font-semibold px-4 py-2 rounded-xl transition-all shadow-md flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>View in Full Search</span>
                    <ArrowRight size={14} />
                  </button>
                  <button
                    onClick={() => {
                      setSelectedLetter(null);
                      setAzSearchQuery('');
                    }}
                    className="text-xs text-zinc-400 hover:text-white px-2 py-1.5 transition-colors cursor-pointer"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {filteredLetterAnime.length === 0 ? (
                <div className="py-10 text-center text-zinc-400 text-sm">
                  {azLoading ? (
                    <div className="py-4 flex items-center justify-center">
                      <RealLoaderOverlay variant="inline" size="md" testId="az-search-loader" />
                    </div>
                  ) : (
                    <>
                      No anime found starting with <strong className="text-white">"{selectedLetter || azSearchQuery}"</strong> in the immediate catalog.
                      <div className="mt-3">
                        <button
                          onClick={() => navigate(`/search?q=${encodeURIComponent(selectedLetter || azSearchQuery)}`)}
                          className="text-xs text-[#00d2ff] hover:underline cursor-pointer"
                        >
                          Search the global server database for "{selectedLetter || azSearchQuery}" →
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3.5 sm:gap-4">
                  {filteredLetterAnime.slice(0, 30).map((anime, index) => (
                    <div key={`az-${anime.id || 'anime'}-${index}`} className="w-full">
                      <AnimeCard anime={anime} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        </div>

      </div>
    </div>
  );
}
export default Home;
