// @ts-nocheck
import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { buildAnimeDetailRoute } from '../lib/animeNavigation';
import { extractTitleMetadata } from '../lib/animeMatch';
import { AnimeCard } from '../components/AnimeCard';
import { RealLoaderOverlay } from '../components/RealLoaderOverlay';
import { Search as SearchIcon, X, SlidersHorizontal, ArrowLeft, ArrowRight, Grid, Calendar, Film, CheckCircle2, Volume2, ArrowUpDown, ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { useAppStore } from '../store';

let GENRES_LIST = [
  'Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Isekai', 'Movie', 
  'Mystery', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller', 
  'Cartoons', 'Hindi Dubbed', 'Ecchi', 'Harem', 'Mecha', 'Psychological', 'School', 
  'Seinen', 'Shoujo', 'Shounen'
];

const findGenreMatch = (text: string): string => {
  if (!text) return '';
  const clean = text.trim().toLowerCase().replace(/[\-_]/g, ' ');
  
  // Custom synonyms mapping for highly responsive category matching
  if (clean === 'scifi' || clean === 'sci fi' || clean === 'science fiction') return 'Sci-Fi';
  if (clean === 'slice of life' || clean === 'sol') return 'Slice of Life';
  if (clean === 'shonen') return 'Shounen';
  if (clean === 'shojo') return 'Shoujo';
  if (clean === 'cartoon' || clean === 'cartoons' || clean === 'animation') return 'Cartoons';
  if (clean === 'hindi' || clean === 'hindi dubbed' || clean === 'hindi dub') return 'Hindi Dubbed';
  if (clean === 'movie' || clean === 'movies' || clean === 'film' || clean === 'films' || clean === 'anime movie' || clean === 'anime movies') return 'Movie';
  
  // Direct match lookup against dynamic genre & category list
  const matched = GENRES_LIST.find(g => g.toLowerCase() === clean);
  if (matched) return matched;
  
  // Match "horror anime", "action series", "isekai cartoon", "bangla dub show"
  const stripped = clean.replace(/\b(anime|series|show|shows|cartoons?)\b/gi, '').trim();
  if (stripped && stripped !== clean) {
    const subMatch = GENRES_LIST.find(g => g.toLowerCase() === stripped);
    if (subMatch) return subMatch;
  }
  
  return '';
};

const YEARS_LIST = Array.from({ length: 27 }, (_, i) => String(2026 - i));

export function Search() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  
  const [genresList, setGenresList] = useState(GENRES_LIST);

  useEffect(() => {
    let active = true;
    api.getAllGenres().then(list => {
      if (active && list && list.length > 0) {
        GENRES_LIST = list;
        setGenresList(list);
      }
    });
    return () => { active = false; };
  }, []);
  
  // Search state
  const initialQuery = searchParams.get('q') || '';
  const [query, setQuery] = useState(initialQuery);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQuery);
  
  // Filters state initialized from URL
  const [selectedGenre, setSelectedGenre] = useState(() => searchParams.get('genre') || '');
  const [selectedType, setSelectedType] = useState(() => searchParams.get('type') || '');
  const [selectedYear, setSelectedYear] = useState(() => searchParams.get('year') || '');
  const [selectedSeason, setSelectedSeason] = useState(() => searchParams.get('season') || '');
  const [selectedStatus, setSelectedStatus] = useState(() => searchParams.get('status') || '');
  const [selectedLanguage, setSelectedLanguage] = useState(() => searchParams.get('language') || '');
  const [selectedSort, setSelectedSort] = useState(() => searchParams.get('sort') || '');
  
  // Pagination & results state
  const [page, setPage] = useState(() => {
    const p = parseInt(searchParams.get('page') || '1', 10);
    return isNaN(p) || p < 1 ? 1 : p;
  });
  const [totalPages, setTotalPages] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [totalResults, setTotalResults] = useState(0);
  const [results, setResults] = useState([]);
  const [suggestions, setSuggestions] = useState([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  
  const [showGenres, setShowGenres] = useState(false);
  const [showFilters, setShowFilters] = useState(true);
  const { addSearchHistory } = useAppStore();
  const resultsContainerRef = useRef(null);
  const searchBoxRef = useRef<HTMLFormElement | null>(null);
  const searchSeqRef = useRef(0);
  const suggestionsSeqRef = useRef(0);
  const prevFilterSigRef = useRef('');

  // Close suggestions dropdown on outside click or Escape key
  useEffect(() => {
    const handleClickOutside = (ev: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(ev.target as Node)) {
        setSuggestionsOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Sync query state and filters from search parameters on load/history click
  useEffect(() => {
    const q = searchParams.get('q') || searchParams.get('keyword') || searchParams.get('s') || '';
    setQuery(q);
    setDebouncedQuery(q);
    
    const genre = searchParams.get('genre') || searchParams.get('category') || '';
    setSelectedGenre(genre);
    
    const type = searchParams.get('type') || '';
    setSelectedType(type);
    
    const year = searchParams.get('year') || '';
    setSelectedYear(year);
    
    const season = searchParams.get('season') || '';
    setSelectedSeason(season);
    
    const status = searchParams.get('status') || '';
    setSelectedStatus(status);
    
    const language = searchParams.get('language') || '';
    setSelectedLanguage(language);
    
    const sort = searchParams.get('sort') || '';
    setSelectedSort(sort);

    const p = parseInt(searchParams.get('page') || '1', 10);
    setPage(isNaN(p) || p < 1 ? 1 : p);

    prevFilterSigRef.current = [q, genre, type, year, season, status, language, sort].join('|');
  }, [searchParams]);

  // Debounce search query changes
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query);
    }, 220);
    return () => clearTimeout(timer);
  }, [query]);

  // Handle instant live suggestions with AbortController + sequence guard
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      suggestionsSeqRef.current += 1;
      setSuggestions([]);
      setSuggestionsLoading(false);
      return;
    }

    const seq = ++suggestionsSeqRef.current;
    const ctrl = new AbortController();
    setSuggestionsLoading(true);

    const timer = setTimeout(() => {
      api.suggestions(q, ctrl.signal)
        .then((sugg) => {
          if (ctrl.signal.aborted || seq !== suggestionsSeqRef.current) return;
          setSuggestions(Array.isArray(sugg) ? sugg : []);
          setSuggestionsLoading(false);
        })
        .catch(() => {
          if (ctrl.signal.aborted || seq !== suggestionsSeqRef.current) return;
          setSuggestions([]);
          setSuggestionsLoading(false);
        });
    }, 160);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [query]);

  // Reset pagination page to 1 ONLY when active filters actually change (not on initial URL ?page=N load)
  useEffect(() => {
    const sig = [debouncedQuery, selectedGenre, selectedType, selectedYear, selectedSeason, selectedStatus, selectedLanguage, selectedSort].join('|');
    if (prevFilterSigRef.current && prevFilterSigRef.current !== sig) {
      setPage(1);
    }
    prevFilterSigRef.current = sig;
  }, [debouncedQuery, selectedGenre, selectedType, selectedYear, selectedSeason, selectedStatus, selectedLanguage, selectedSort]);

  // Core Data Fetcher / Filter Applicator
  useEffect(() => {
    const controller = new AbortController();
    const seq = ++searchSeqRef.current;

    const applyFiltersAndRender = async () => {
      setLoading(true);
      setError(null);
      try {
        let searchKeyword = (debouncedQuery || '').trim();
        let currentGenre = (selectedGenre || '').trim();
        let filterType = selectedType;
        let filterSeason = selectedSeason;
        let filterYear = selectedYear;

        const seasonMatch = searchKeyword.match(/^(winter|spring|summer|fall)\s+(\d{4})$/i);
        if (seasonMatch) {
          if (!filterSeason) filterSeason = seasonMatch[1].toUpperCase();
          if (!filterYear) filterYear = seasonMatch[2];
          searchKeyword = '';
        }

        const MOVIE_KEYS = ['movie', 'movies', 'anime movies', 'anime movie', 'film', 'films'];
        const TV_KEYS = ['tv', 'series', 'tv series', 'shows', 'anime series', 'anime shows'];

        const genreLower = currentGenre.toLowerCase();
        const typeLower = (selectedType || '').toLowerCase().trim();
        const queryLower = searchKeyword.toLowerCase();

        if (MOVIE_KEYS.includes(genreLower) || MOVIE_KEYS.includes(typeLower) || MOVIE_KEYS.includes(queryLower)) {
          filterType = 'MOVIE';
          if (MOVIE_KEYS.includes(queryLower)) {
            searchKeyword = '';
          }
          if (MOVIE_KEYS.includes(genreLower)) {
            currentGenre = '';
          }
        } else if (TV_KEYS.includes(genreLower) || TV_KEYS.includes(typeLower) || TV_KEYS.includes(queryLower)) {
          filterType = 'TV';
          if (TV_KEYS.includes(queryLower)) {
            searchKeyword = '';
          }
          if (TV_KEYS.includes(genreLower)) {
            currentGenre = '';
          }
        } else if (!currentGenre && searchKeyword) {
          const matched = findGenreMatch(searchKeyword);
          if (matched) {
            if (MOVIE_KEYS.includes(matched.toLowerCase())) {
              filterType = 'MOVIE';
              searchKeyword = '';
            } else {
              currentGenre = matched;
              searchKeyword = '';
            }
          }
        }
        
        // Search API with distinct keyword and category filters + abort signal
        let res = await api.search(searchKeyword, page, {
          type: filterType,
          status: selectedStatus,
          season: filterSeason,
          year: filterYear,
          genre: currentGenre || undefined,
          sort: selectedSort,
          signal: controller.signal,
        });

        // Safety retry check once if database/network hiccupped on default parameters
        const isDefaultParams = (!searchKeyword || searchKeyword.toLowerCase() === 'all' || searchKeyword === '') && (!currentGenre && !filterType && !selectedStatus && !filterSeason && !filterYear);
        if (!controller.signal.aborted && (!res || !res.data || res.data.length === 0) && isDefaultParams) {
          res = await api.search(searchKeyword, page, {
            type: filterType,
            status: selectedStatus,
            season: filterSeason,
            year: filterYear,
            genre: currentGenre || undefined,
            sort: selectedSort,
            signal: controller.signal,
          });
        }

        if (controller.signal.aborted || seq !== searchSeqRef.current) return;

        if (res) {
          let items = res.data || [];

          // Client-side Language Filtering (never drop AniList/directory cards when dubAvailable is unknown)
          if (selectedLanguage === 'SUB') {
            items = items.filter(x => x.subAvailable !== false && x.sub !== false);
          } else if (selectedLanguage === 'DUB') {
            items = items
              .filter(x => x.dubAvailable !== false && x.dub !== false)
              .sort((a, b) => {
                const aConfirmed = a.dubAvailable === true || a.dub === true || (a.dub_count && a.dub_count > 0) ? 1 : 0;
                const bConfirmed = b.dubAvailable === true || b.dub === true || (b.dub_count && b.dub_count > 0) ? 1 : 0;
                return bConfirmed - aConfirmed;
              });
          }

          // Client-side Sorting
          if (selectedSort === 'score') {
            items = [...items].sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
          } else if (selectedSort === 'latest') {
            items = [...items].sort((a, b) => {
              const yearA = a.season_year || a.year || 0;
              const yearB = b.season_year || b.year || 0;
              return Number(yearB) - Number(yearA);
            });
          }

          // Deduplicate cleanly while preserving season/movie/year distinctions and merging missing fields additively
          const byId = new Map<string, number>();
          const byKey = new Map<string, number>();
          const uniqueItems: any[] = [];
          for (const it of items) {
            if (!it || !it.id) continue;
            const normId = String(it.id).trim().toLowerCase();
            const meta = extractTitleMetadata(String(it.title || ''), it.type || it.format);
            const fmtTag = meta.format || 'TV';
            const seasonTag = meta.season ? `s${meta.season}` : '';
            const yrTag = it.season_year || it.year ? String(it.season_year || it.year) : '';
            const canonicalKey = meta.normalized
              ? `${meta.normalized}::${fmtTag}::${seasonTag}::${yrTag}`
              : '';

            const existingIdx = byId.has(normId)
              ? byId.get(normId)!
              : canonicalKey && byKey.has(canonicalKey)
                ? byKey.get(canonicalKey)!
                : -1;

            if (existingIdx >= 0) {
              const prev = uniqueItems[existingIdx];
              uniqueItems[existingIdx] = {
                ...prev,
                anilistId: prev.anilistId || it.anilistId,
                malId: prev.malId || it.malId,
                poster: prev.poster || it.poster,
                banner: prev.banner || it.banner,
                episodes: prev.episodes || it.episodes,
                dubAvailable: prev.dubAvailable === true || it.dubAvailable === true ? true : prev.dubAvailable ?? it.dubAvailable,
                dub_count: Math.max(Number(prev.dub_count || 0), Number(it.dub_count || 0)) || undefined,
              };
              continue;
            }

            const newIdx = uniqueItems.length;
            byId.set(normId, newIdx);
            if (canonicalKey) byKey.set(canonicalKey, newIdx);
            uniqueItems.push(it);
          }
          items = uniqueItems;

          setResults(items);
          const serverTotal = Number(res.total || items.length);
          const serverPages = Number(res.pages || 1);
          const nextAvail = Boolean(res.hasMore) || page < serverPages;
          const computedPages = Math.max(1, serverPages, nextAvail ? page + 1 : page);
          setTotalResults(computedPages > 1 ? Math.max(serverTotal, items.length) : items.length);
          setTotalPages(computedPages);
          setHasMore(nextAvail);
        }
      } catch (err: any) {
        if (controller.signal.aborted || err?.name === 'AbortError' || seq !== searchSeqRef.current) return;
        console.error("Catalog fetch failed:", err);
        setError("Failed to fetch catalog. Please check your connection and try again.");
      } finally {
        if (!controller.signal.aborted && seq === searchSeqRef.current) {
          setLoading(false);
        }
      }
    };

    applyFiltersAndRender();
    return () => {
      controller.abort();
    };
  }, [page, debouncedQuery, selectedGenre, selectedType, selectedYear, selectedSeason, selectedStatus, selectedLanguage, selectedSort]);

  const handleSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSuggestionsOpen(false);
    const trimmed = query.trim();
    if (trimmed) {
      addSearchHistory(trimmed);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set('q', trimmed);
      nextParams.delete('page');
      setSearchParams(nextParams);
      setDebouncedQuery(trimmed);
      setPage(1);
    } else {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('q');
      nextParams.delete('page');
      setSearchParams(nextParams);
      setDebouncedQuery('');
      setPage(1);
    }
  };

  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && (newPage <= totalPages || (hasMore && newPage === totalPages + 1))) {
      setPage(newPage);
      const nextParams = new URLSearchParams(searchParams);
      if (newPage <= 1) {
        nextParams.delete('page');
      } else {
        nextParams.set('page', String(newPage));
      }
      setSearchParams(nextParams, { replace: false });
      if (resultsContainerRef.current) {
        resultsContainerRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  };

  const updateFilter = (key: string, value: string) => {
    const nextParams = new URLSearchParams(searchParams);
    if (value) {
      nextParams.set(key, value);
    } else {
      nextParams.delete(key);
    }
    nextParams.delete('page');
    setSearchParams(nextParams);
  };

  const handleGenreToggle = (genre: string) => {
    setQuery('');
    setDebouncedQuery('');
    
    if (!genre || genre.toLowerCase().includes('all')) {
      setSelectedGenre('');
      setSelectedType('');
      setSelectedYear('');
      setSelectedSeason('');
      setSelectedStatus('');
      setSelectedLanguage('');
      setSelectedSort('');
      setSearchParams({});
    } else if (selectedGenre.toLowerCase() === genre.toLowerCase()) {
      setSelectedGenre('');
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete('genre');
      setSearchParams(nextParams);
    } else {
      setSelectedGenre(genre);
      const nextParams = new URLSearchParams(searchParams);
      nextParams.set('genre', genre);
      nextParams.delete('q');
      setSearchParams(nextParams);
    }
    setPage(1);
  };

  const handleClearFilters = () => {
    setQuery('');
    setDebouncedQuery('');
    setSelectedGenre('');
    setSelectedType('');
    setSelectedYear('');
    setSelectedSeason('');
    setSelectedStatus('');
    setSelectedLanguage('');
    setSelectedSort('');
    setSearchParams({});
    setPage(1);
  };

  // Helper to generate elegant AnOvA-style page ranges with ellipsis
  const getPageRange = () => {
    const range = [];
    const maxVisible = 5;
    
    if (totalPages <= maxVisible) {
      for (let i = 1; i <= totalPages; i++) range.push(i);
    } else {
      range.push(1);
      let start = Math.max(2, page - 1);
      let end = Math.min(totalPages - 1, page + 1);
      
      if (page <= 2) {
        end = 4;
      } else if (page >= totalPages - 1) {
        start = totalPages - 3;
      }
      
      if (start > 2) range.push('...');
      for (let i = start; i <= end; i++) range.push(i);
      if (end < totalPages - 1) range.push('...');
      range.push(totalPages);
    }
    return range;
  };

  return (
    <div className="min-h-screen pt-20 md:pt-24 px-4 max-w-7xl mx-auto pb-24" ref={resultsContainerRef}>
      {/* Search form bar */}
      <form ref={searchBoxRef} onSubmit={handleSearchSubmit} className="relative max-w-2xl mx-auto mb-6 z-40">
        <div className="relative flex items-center">
          <SearchIcon className="absolute left-4 text-gray-400 pointer-events-none" size={20} />
          <input
            type="text"
            value={query}
            onFocus={() => {
              if (query.trim().length >= 2) setSuggestionsOpen(true);
            }}
            onChange={(e) => {
              const val = e.target.value;
              setQuery(val);
              setSuggestionsOpen(val.trim().length >= 2);
            }}
            placeholder="Search anime, characters, studios..."
            className="w-full bg-[#120d2b] backdrop-blur-md border border-purple-500/20 rounded-full py-3.5 pl-12 pr-20 text-white placeholder-gray-500 focus:outline-none focus:border-[#a855f7] focus:ring-1 focus:ring-[#a855f7] text-base shadow-xl transition-all duration-300"
          />
          <div className="absolute right-4 flex items-center gap-2">
            {suggestionsLoading && (
              <Loader2 size={16} className="text-[#a855f7] animate-spin" />
            )}
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setDebouncedQuery('');
                  setSuggestions([]);
                  setSuggestionsOpen(false);
                  const nextParams = new URLSearchParams(searchParams);
                  nextParams.delete('q');
                  nextParams.delete('page');
                  setSearchParams(nextParams);
                }}
                className="text-gray-400 hover:text-white transition-colors cursor-pointer"
                aria-label="Clear search"
              >
                <X size={18} />
              </button>
            )}
          </div>
        </div>

        {/* Floating instant live suggestions dropdown */}
        {suggestionsOpen && query.trim().length >= 2 && (
          <div className="absolute top-full left-0 right-0 mt-2 bg-[#120d2b]/95 backdrop-blur-xl border border-purple-500/30 rounded-2xl shadow-2xl overflow-hidden z-50 animate-fadeIn">
            <div className="px-4 py-2 border-b border-purple-500/15 flex items-center justify-between">
              <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Results</span>
              {suggestionsLoading && <Loader2 size={13} className="text-[#a855f7] animate-spin" />}
            </div>

            {suggestionsLoading && suggestions.length === 0 ? (
              <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-gray-400">
                <Loader2 size={20} className="text-[#a855f7] animate-spin" />
                <span>Searching...</span>
              </div>
            ) : suggestions.length > 0 ? (
              <div className="max-h-80 overflow-y-auto divide-y divide-purple-500/10">
                {suggestions.map((s: any, i) => {
                  const rawType = String(s.type || s.format || 'TV').toUpperCase();
                  const badgeType = rawType === 'MOVIE' ? 'MOVIE' : 'SERIES';
                  const hasDub = Boolean(s.dubAvailable || s.dub || (s.dub_count && s.dub_count > 0));
                  const posterSrc = s.poster || s.image || '';
                  return (
                    <button
                      key={`${s.id}-${i}`}
                      type="button"
                      onClick={() => {
                        addSearchHistory(s.title);
                        setQuery(s.title);
                        setSuggestionsOpen(false);
                        const detailRoute = buildAnimeDetailRoute(s);
                        navigate(detailRoute.to, { state: detailRoute.state });
                      }}
                      className="w-full text-left px-4 py-2.5 hover:bg-[#1e1347] text-gray-200 hover:text-white transition-colors flex items-center gap-3 cursor-pointer"
                    >
                      {posterSrc ? (
                        <img
                          src={posterSrc}
                          alt={s.title}
                          className="w-9 h-12 rounded-lg object-cover shrink-0 bg-white/5 border border-white/10"
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-9 h-12 rounded-lg shrink-0 bg-purple-500/15 border border-purple-500/20 flex items-center justify-center text-[10px] font-black text-purple-300">
                          TV
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 mb-0.5">
                          <span className="text-[9px] bg-[#a855f7]/20 text-[#a855f7] font-extrabold px-1.5 py-0.5 rounded tracking-wide uppercase shrink-0">
                            {badgeType}
                          </span>
                          {s.year && (
                            <span className="text-[10px] text-gray-400 font-semibold">{s.year}</span>
                          )}
                          <span className="text-[9px] bg-white/10 text-gray-300 font-bold px-1.5 py-0.5 rounded uppercase">
                            {hasDub ? 'SUB / DUB' : 'SUB'}
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-white truncate">{s.title}</p>
                      </div>
                      <ChevronRight size={15} className="text-gray-500 shrink-0" />
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="py-7 text-center text-sm font-semibold text-gray-400">
                No results found
              </div>
            )}

            <button
              type="button"
              onClick={() => handleSearchSubmit()}
              className="w-full py-2.5 px-4 bg-[#1a113b] hover:bg-[#231750] border-t border-purple-500/20 text-xs font-black uppercase tracking-wider text-[#00e5ff] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <span>More results</span>
              <ChevronRight size={14} />
            </button>
          </div>
        )}
      </form>

      {/* Collapsible Browse Genres section (collapsed cleanly by default; tap header button to expand/collapse) */}
      <div className="mb-5 bg-[#120d2b]/75 border border-purple-500/20 rounded-xl px-4 py-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowGenres(prev => !prev)}
            className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-[#a855f7] hover:text-purple-300 transition-colors cursor-pointer py-1"
            aria-expanded={showGenres}
          >
            <Grid size={14} />
            <span>Browse Genres</span>
            <ChevronDown
              size={15}
              className={`transition-transform duration-200 ${showGenres ? 'rotate-180' : ''}`}
            />
            {!showGenres && selectedGenre && (
              <span className="ml-1 px-2 py-0.5 rounded-md text-[10px] bg-purple-500/25 text-white border border-purple-400/40 font-bold">
                {selectedGenre}
              </span>
            )}
          </button>

          <div className="flex items-center gap-2">
            {(query || selectedGenre || selectedType || selectedYear || selectedSeason || selectedStatus || selectedLanguage || selectedSort) && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="text-[10px] bg-purple-500/10 hover:bg-purple-500/25 text-purple-300 border border-purple-500/20 px-2.5 py-1 rounded-md font-bold transition-all duration-300 uppercase tracking-wider cursor-pointer"
              >
                Reset Filters
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowGenres(prev => !prev)}
              className="text-xs text-[#00e5ff] hover:underline cursor-pointer font-bold"
            >
              {showGenres ? 'Hide Genres' : 'Show Genres'}
            </button>
          </div>
        </div>

        {showGenres && (
          <div className="flex flex-wrap gap-2 mt-3 pt-3 border-t border-purple-500/15 animate-fadeIn">
            <button
              key="all-anime-capsule"
              type="button"
              onClick={() => handleGenreToggle('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider border transition-all duration-300 cursor-pointer ${
                !selectedGenre && !query
                  ? 'btn-primary text-white border-transparent shadow-[0_0_15px_rgba(168,85,247,0.4)] scale-105 font-black'
                  : 'bg-[#120d2b] hover:bg-[#1e1347] text-gray-400 hover:text-white border-purple-500/20 hover:border-[#a855f7]/40'
              }`}
            >
              All Anime
            </button>
            {genresList.filter(g => !g.toLowerCase().includes('all')).map((genre) => {
              const isHighlighted = (selectedGenre === genre) || (findGenreMatch(query) === genre);
              return (
                <button
                  key={genre}
                  type="button"
                  onClick={() => handleGenreToggle(genre)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider border transition-all duration-300 cursor-pointer ${
                    isHighlighted
                      ? 'btn-primary text-white border-transparent shadow-[0_0_15px_rgba(168,85,247,0.4)] scale-105 font-black'
                      : 'bg-[#120d2b] hover:bg-[#1e1347] text-gray-400 hover:text-white border-purple-500/20 hover:border-[#a855f7]/40'
                  }`}
                >
                  {genre}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Multi-Filter dropdowns bar */}
      <div className="bg-[#120d2b]/80 border border-purple-500/20 rounded-xl p-4 mb-8">
        <div className="flex items-center justify-between mb-4 border-b border-purple-500/10 pb-2">
          <div className="flex items-center gap-2 text-white font-bold text-sm">
            <SlidersHorizontal size={14} className="text-[#a855f7]" />
            <span>Search Filters</span>
          </div>
          <button 
            onClick={() => setShowFilters(!showFilters)}
            className="text-xs text-[#00e5ff] hover:underline cursor-pointer font-bold"
          >
            {showFilters ? 'Hide Filters' : 'Show Filters'}
          </button>
        </div>

        {showFilters && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-7 gap-3 animate-fadeIn">
            {/* Category / Genre */}
            <div className="space-y-1">
              <label className="text-[9px] uppercase font-bold tracking-widest text-gray-500 flex items-center gap-1">
                <Grid size={10} /> Category
              </label>
              <select
                value={selectedGenre}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedGenre(val);
                  updateFilter('genre', val);
                }}
                className="w-full bg-[#0a0d14] border border-white/10 rounded-lg py-1.5 px-2 text-xs text-gray-300 focus:outline-none focus:border-[#00e5ff] cursor-pointer"
              >
                <option value="">ALL CATEGORIES</option>
                {genresList.map(g => (
                  <option key={g} value={g}>{g.toUpperCase()}</option>
                ))}
              </select>
            </div>

            {/* Type */}
            <div className="space-y-1">
              <label className="text-[9px] uppercase font-bold tracking-widest text-gray-500 flex items-center gap-1">
                <Film size={10} /> Type
              </label>
              <select
                value={selectedType}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedType(val);
                  updateFilter('type', val);
                }}
                className="w-full bg-[#0a0d14] border border-white/10 rounded-lg py-1.5 px-2 text-xs text-gray-300 focus:outline-none focus:border-[#00e5ff] cursor-pointer"
              >
                <option value="">ALL TYPES</option>
                <option value="TV">TV SERIES</option>
                <option value="MOVIE">MOVIE</option>
                <option value="OVA">OVA</option>
                <option value="ONA">ONA</option>
                <option value="SPECIAL">SPECIAL</option>
              </select>
            </div>

            {/* Year */}
            <div className="space-y-1">
              <label className="text-[9px] uppercase font-bold tracking-widest text-gray-500 flex items-center gap-1">
                <Calendar size={10} /> Year
              </label>
              <select
                value={selectedYear}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedYear(val);
                  updateFilter('year', val);
                }}
                className="w-full bg-[#0a0d14] border border-white/10 rounded-lg py-1.5 px-2 text-xs text-gray-300 focus:outline-none focus:border-[#00e5ff] cursor-pointer"
              >
                <option value="">ALL YEARS</option>
                {YEARS_LIST.map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>

            {/* Season */}
            <div className="space-y-1">
              <label className="text-[9px] uppercase font-bold tracking-widest text-gray-500 flex items-center gap-1">
                <Calendar size={10} /> Season
              </label>
              <select
                value={selectedSeason}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedSeason(val);
                  updateFilter('season', val);
                }}
                className="w-full bg-[#0a0d14] border border-white/10 rounded-lg py-1.5 px-2 text-xs text-gray-300 focus:outline-none focus:border-[#00e5ff] cursor-pointer"
              >
                <option value="">ALL SEASONS</option>
                <option value="WINTER">WINTER</option>
                <option value="SPRING">SPRING</option>
                <option value="SUMMER">SUMMER</option>
                <option value="FALL">FALL</option>
              </select>
            </div>

            {/* Status */}
            <div className="space-y-1">
              <label className="text-[9px] uppercase font-bold tracking-widest text-gray-500 flex items-center gap-1">
                <CheckCircle2 size={10} /> Status
              </label>
              <select
                value={selectedStatus}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedStatus(val);
                  updateFilter('status', val);
                }}
                className="w-full bg-[#0a0d14] border border-white/10 rounded-lg py-1.5 px-2 text-xs text-gray-300 focus:outline-none focus:border-[#00e5ff] cursor-pointer"
              >
                <option value="">ALL STATUS</option>
                <option value="FINISHED">COMPLETED</option>
                <option value="RELEASING">ONGOING</option>
              </select>
            </div>

            {/* Language */}
            <div className="space-y-1">
              <label className="text-[9px] uppercase font-bold tracking-widest text-gray-500 flex items-center gap-1">
                <Volume2 size={10} /> Language
              </label>
              <select
                value={selectedLanguage}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedLanguage(val);
                  updateFilter('language', val);
                }}
                className="w-full bg-[#0a0d14] border border-white/10 rounded-lg py-1.5 px-2 text-xs text-gray-300 focus:outline-none focus:border-[#00e5ff] cursor-pointer"
              >
                <option value="">SUB & DUB</option>
                <option value="SUB">SUBTITLED (SUB)</option>
                <option value="DUB">DUBBED (DUB)</option>
              </select>
            </div>

            {/* Sort */}
            <div className="space-y-1">
              <label className="text-[9px] uppercase font-bold tracking-widest text-gray-500 flex items-center gap-1">
                <ArrowUpDown size={10} /> Sort By
              </label>
              <select
                value={selectedSort}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedSort(val);
                  updateFilter('sort', val);
                }}
                className="w-full bg-[#0a0d14] border border-white/10 rounded-lg py-1.5 px-2 text-xs text-gray-300 focus:outline-none focus:border-[#00e5ff] cursor-pointer"
              >
                <option value="">POPULARITY</option>
                <option value="score">TOP RATED</option>
                <option value="latest">LATEST RELEASED</option>
              </select>
            </div>

            {/* Clear button inside block */}
            <div className="flex items-end">
              <button
                type="button"
                onClick={handleClearFilters}
                className="w-full bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 hover:text-white transition py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider cursor-pointer"
              >
                Clear All
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Search results catalog metadata banner */}
      <div className="flex items-center justify-between mb-6 border-b border-purple-500/10 pb-3">
        <div>
          <h2 className="text-sm font-black uppercase tracking-[0.2em] text-[#a855f7]">
            Filter Results
          </h2>
          <p className="text-[10px] text-gray-400 font-bold uppercase tracking-widest mt-0.5">
            {loading ? 'Finding titles...' : `${totalResults.toLocaleString()} titles matches`}
          </p>
        </div>
        <div className="text-[10px] text-gray-300 font-bold uppercase tracking-widest bg-[#120d2b] border border-purple-500/20 px-3 py-1.5 rounded-lg">
          {loading ? 'Loading...' : `Page ${page} of ${totalPages}`}
        </div>
      </div>

      {/* Main content grid or loader */}
      {error && (
        <div className="bg-purple-950/40 border border-purple-500/30 text-purple-300 p-4 rounded-xl text-center text-sm font-semibold max-w-xl mx-auto my-12">
          {error}
        </div>
      )}

      {loading ? (
        <div className="relative min-h-[42vh] flex items-center justify-center">
          <RealLoaderOverlay variant="inline" size="lg" testId="search-results-loader" />
        </div>
      ) : (
        <>
          {results.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-5 gap-4 md:gap-5">
              {results.map((anime: any, index: number) => (
                <AnimeCard key={`${anime.id || 'search-res'}-${index}`} anime={anime} />
              ))}
            </div>
          ) : (
            !error && (
              <div className="text-center py-20 bg-[#120d2b]/60 border border-purple-500/20 rounded-2xl max-w-xl mx-auto my-6 p-8">
                <p className="text-base text-gray-300 font-bold mb-1">No matches found</p>
                <p className="text-xs text-gray-400">Try modifying your filtering keywords, clearing active genres, or checking another language track.</p>
              </div>
            )
          )}

          {/* Dynamic Pagination controls */}
          {(totalPages > 1 || hasMore) && (
            <div className="flex flex-col items-center gap-4 mt-16 border-t border-purple-500/15 pt-8">
              <div className="flex items-center gap-1 bg-[#120d2b] border border-purple-500/20 rounded-xl p-1.5">
                {/* Previous Page */}
                <button
                  type="button"
                  onClick={() => handlePageChange(page - 1)}
                  disabled={page === 1}
                  className="p-2 rounded-lg text-gray-400 hover:text-white hover:bg-white/5 disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer"
                  title="Previous Page"
                >
                  <ArrowLeft size={16} />
                </button>

                {/* Page numbers list */}
                {getPageRange().map((p, idx) => (
                  <React.Fragment key={idx}>
                    {p === '...' ? (
                      <span className="px-2 text-gray-600 font-bold select-none text-xs">...</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handlePageChange(p)}
                        className={`min-w-[32px] h-8 px-2 rounded-lg text-xs font-black uppercase tracking-wider transition-all duration-200 cursor-pointer ${
                          page === p
                            ? 'btn-primary text-white shadow-[0_0_12px_rgba(168,85,247,0.4)]'
                            : 'text-gray-400 hover:text-white hover:bg-white/5'
                        }`}
                      >
                        {p}
                      </button>
                    )}
                  </React.Fragment>
                ))}

                {/* Next Page */}
                <button
                  type="button"
                  onClick={() => handlePageChange(page + 1)}
                  disabled={page >= totalPages && !hasMore}
                  className="p-2 rounded-lg text-gray-400 hover:text-white hover:bg-white/5 disabled:opacity-30 disabled:pointer-events-none transition cursor-pointer"
                  title="Next Page"
                >
                  <ArrowRight size={16} />
                </button>
              </div>

              <div className="text-[10px] text-gray-500 font-bold uppercase tracking-widest">
                Showing results {( (page - 1) * 50 + 1 ).toLocaleString()} - {Math.min(page * 50, totalResults).toLocaleString()} of {totalResults.toLocaleString()}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
