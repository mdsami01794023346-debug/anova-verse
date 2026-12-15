import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import {
  MOCK_MOVIES_AND_SERIES,
  MOVIE_GENRES,
  MOVIE_LANGUAGES,
} from '../data/mockMovies';
import type { MovieItem } from '../types';
import { MovieArtwork } from './MovieArtwork';
import { MovieCard } from './MovieCard';

interface MovieSearchProps {
  mode: 'overlay' | 'page';
  onClose?: () => void;
  onWatchNow?: (movie: MovieItem) => void;
}

const PAGE_SIZE = 8;

export const MovieSearch: React.FC<MovieSearchProps> = ({
  mode,
  onClose,
  onWatchNow,
}) => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [query, setQuery] = useState(() =>
    mode === 'page' ? searchParams.get('q') || '' : ''
  );
  const [mediaType, setMediaType] = useState<'all' | 'movie' | 'series'>(() => {
    if (mode !== 'page') return 'all';
    const t = searchParams.get('type');
    return t === 'movie' || t === 'series' ? t : 'all';
  });
  const [language, setLanguage] = useState<string>(() =>
    mode === 'page' ? searchParams.get('lang') || 'all' : 'all'
  );
  const [audioMode, setAudioMode] = useState<'all' | 'dub' | 'original'>(() => {
    if (mode !== 'page') return 'all';
    const a = searchParams.get('audio');
    return a === 'dub' || a === 'original' ? a : 'all';
  });
  const [genre, setGenre] = useState<string>(() =>
    mode === 'page' ? searchParams.get('genre') || 'all' : 'all'
  );
  const [page, setPage] = useState<number>(1);
  const [showSuggestions, setShowSuggestions] = useState(false);

  // Keep page filters synced with URL params when navigating from homepage sections
  useEffect(() => {
    if (mode !== 'page') return;
    setQuery(searchParams.get('q') || '');
    const t = searchParams.get('type');
    setMediaType(t === 'movie' || t === 'series' ? t : 'all');
    setLanguage(searchParams.get('lang') || 'all');
    const a = searchParams.get('audio');
    setAudioMode(a === 'dub' || a === 'original' ? a : 'all');
    setGenre(searchParams.get('genre') || 'all');
    setPage(1);
  }, [mode, searchParams]);

  useEffect(() => {
    if (mode !== 'overlay') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mode, onClose]);

  const updatePageParams = (updates: {
    q?: string;
    type?: 'all' | 'movie' | 'series';
    lang?: string;
    audio?: 'all' | 'dub' | 'original';
    genre?: string;
  }) => {
    if (mode !== 'page') return;
    const next = new URLSearchParams(searchParams);
    const nextQ = updates.q !== undefined ? updates.q : query;
    const nextType = updates.type !== undefined ? updates.type : mediaType;
    const nextLang = updates.lang !== undefined ? updates.lang : language;
    const nextAudio = updates.audio !== undefined ? updates.audio : audioMode;
    const nextGenre = updates.genre !== undefined ? updates.genre : genre;

    if (nextQ.trim()) next.set('q', nextQ.trim());
    else next.delete('q');
    if (nextType !== 'all') next.set('type', nextType);
    else next.delete('type');
    if (nextLang !== 'all') next.set('lang', nextLang);
    else next.delete('lang');
    if (nextAudio !== 'all') next.set('audio', nextAudio);
    else next.delete('audio');
    if (nextGenre !== 'all') next.set('genre', nextGenre);
    else next.delete('genre');

    setSearchParams(next, { replace: true });
  };

  const suggestions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return MOCK_MOVIES_AND_SERIES.slice(0, 5);
    return MOCK_MOVIES_AND_SERIES.filter((m) => {
      const hay = `${m.title} ${m.director} ${m.cast.join(' ')} ${m.genres.join(' ')} ${m.franchise || ''}`.toLowerCase();
      return hay.includes(q);
    }).slice(0, 5);
  }, [query]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MOCK_MOVIES_AND_SERIES.filter((m) => {
      if (mediaType !== 'all' && m.mediaType !== mediaType) return false;
      if (genre !== 'all' && !m.genres.some((g) => g.toLowerCase() === genre.toLowerCase())) {
        return false;
      }
      if (audioMode === 'dub' && !m.isDubbed) return false;
      if (audioMode === 'original' && !m.isOriginalAudio) return false;
      if (language !== 'all') {
        const langLow = language.toLowerCase();
        const matchesLang =
          m.primaryLanguage.toLowerCase() === langLow ||
          m.audioVariants.some((v) => v.language.toLowerCase() === langLow);
        if (!matchesLang) return false;
      }
      if (q) {
        const hay = `${m.title} ${m.description} ${m.director} ${m.cast.join(' ')} ${m.genres.join(' ')} ${m.franchise || ''} ${m.audioVariants.map((v) => v.language).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [query, mediaType, genre, audioMode, language]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const resetFilters = () => {
    setQuery('');
    setMediaType('all');
    setLanguage('all');
    setAudioMode('all');
    setGenre('all');
    setPage(1);
    if (mode === 'page') {
      setSearchParams({}, { replace: true });
    }
  };

  const content = (
    <div className="space-y-6">
      {/* Header & Input */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="font-movie-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
              Search Movies &amp; TV Series
            </h1>
            <p className="text-xs sm:text-sm text-slate-400 mt-1">
              Filter by format, dubbed or original audio language, and genre
            </p>
          </div>
          {mode === 'overlay' && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close search overlay"
              className="min-w-[44px] min-h-[44px] rounded-xl bg-white/10 hover:bg-white/20 text-white inline-flex items-center justify-center cursor-pointer"
            >
              <X size={20} />
            </button>
          )}
        </div>

        <div className="relative">
          <div className="flex items-center gap-3 px-4 h-12 sm:h-13 rounded-xl bg-[#091227] border border-white/15 focus-within:border-sky-400 transition-colors">
            <Search size={18} className="text-sky-400 shrink-0" />
            <input
              type="text"
              value={query}
              autoFocus={mode === 'overlay'}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 160)}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
                updatePageParams({ q: e.target.value });
              }}
              placeholder="Search titles, directors, actors, franchises, or languages..."
              className="w-full bg-transparent text-sm sm:text-base text-white placeholder:text-slate-500 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setPage(1);
                  updatePageParams({ q: '' });
                }}
                aria-label="Clear search query"
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            )}
          </div>

          {/* Live Suggestions Dropdown */}
          {showSuggestions && suggestions.length > 0 && (
            <div className="absolute left-0 right-0 mt-2 rounded-xl bg-[#081024]/98 backdrop-blur-xl border border-white/15 shadow-2xl overflow-hidden z-30">
              <div className="px-3.5 py-2 border-b border-white/[0.08] text-[11px] font-medium text-slate-400">
                {query.trim() ? 'Matching Titles' : 'Suggested Searches'}
              </div>
              <div className="divide-y divide-white/[0.06]">
                {suggestions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      setShowSuggestions(false);
                      onClose?.();
                      navigate(`/movies/${item.id}`);
                    }}
                    className="w-full px-3.5 py-2.5 hover:bg-white/[0.06] flex items-center gap-3 text-left cursor-pointer transition-colors"
                  >
                    <div className="w-9 h-12 rounded-md overflow-hidden shrink-0 bg-[#050a18]">
                      <MovieArtwork
                        src={item.posterImage}
                        alt={item.title}
                        title={item.title}
                        theme={item.artworkTheme}
                        className="w-full h-full"
                        showTitleInFallback={false}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-white truncate">
                        {item.title}
                      </p>
                      <p className="text-xs text-slate-400 truncate">
                        {item.year} · {item.mediaType === 'series' ? 'TV Series' : 'Movie'} · {item.genres.slice(0, 2).join(', ')}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="p-4 rounded-xl bg-[#070d1f]/85 border border-white/[0.08] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Movie vs Series segmented switch */}
          <div className="inline-flex items-center p-1 rounded-lg bg-white/[0.05] border border-white/10">
            {([
              { id: 'all', label: 'All Titles' },
              { id: 'movie', label: 'Movies' },
              { id: 'series', label: 'TV Series' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMediaType(tab.id);
                  setPage(1);
                  updatePageParams({ type: tab.id });
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  mediaType === tab.id
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Audio mode segmented switch */}
          <div className="inline-flex items-center p-1 rounded-lg bg-white/[0.05] border border-white/10">
            {([
              { id: 'all', label: 'All Audio' },
              { id: 'dub', label: 'Dubbed' },
              { id: 'original', label: 'Original Audio' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setAudioMode(tab.id);
                  setPage(1);
                  updatePageParams({ audio: tab.id });
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  audioMode === tab.id
                    ? 'bg-white text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={resetFilters}
            className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-slate-300 hover:text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <RotateCcw size={13} />
            Reset Filters
          </button>
        </div>

        {/* Language & Genre Filters */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-white/[0.06]">
          <div className="space-y-2">
            <span className="text-xs font-medium text-slate-400 block">Language</span>
            <div className="flex flex-wrap gap-1.5">
              {['all', ...MOVIE_LANGUAGES].map((langOpt) => {
                const active = language.toLowerCase() === langOpt.toLowerCase();
                return (
                  <button
                    key={langOpt}
                    type="button"
                    onClick={() => {
                      setLanguage(langOpt);
                      setPage(1);
                      updatePageParams({ lang: langOpt });
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                        : 'bg-white/[0.05] text-slate-300 hover:bg-white/[0.1] border border-transparent'
                    }`}
                  >
                    {langOpt === 'all' ? 'All Languages' : langOpt}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-medium text-slate-400 block">Genre</span>
            <div className="flex flex-wrap gap-1.5">
              {['all', ...MOVIE_GENRES].map((gOpt) => {
                const active = genre.toLowerCase() === gOpt.toLowerCase();
                return (
                  <button
                    key={gOpt}
                    type="button"
                    onClick={() => {
                      setGenre(gOpt);
                      setPage(1);
                      updatePageParams({ genre: gOpt });
                    }}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-sky-500/25 text-sky-200 border border-sky-400/50'
                        : 'bg-white/[0.05] text-slate-300 hover:bg-white/[0.1] border border-transparent'
                    }`}
                  >
                    {gOpt === 'all' ? 'All Genres' : gOpt}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Results Summary */}
      <div className="flex items-center justify-between gap-4 text-xs text-slate-400 tabular-nums">
        <span>
          Showing {paginated.length} of {filtered.length} matching titles
        </span>
        {mode === 'overlay' && (
          <Link
            to="/movies/search"
            onClick={onClose}
            className="text-sky-400 hover:text-sky-300 font-semibold"
          >
            Open full catalog page →
          </Link>
        )}
      </div>

      {/* Results Grid */}
      {paginated.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 sm:gap-5">
          {paginated.map((movie) => (
            <div key={movie.id} onClick={() => mode === 'overlay' && onClose?.()}>
              <MovieCard movie={movie} onWatchNow={onWatchNow} />
            </div>
          ))}
        </div>
      ) : (
        <div className="py-16 px-6 rounded-2xl bg-[#070d1f]/70 border border-white/[0.08] text-center space-y-3">
          <p className="font-movie-display text-lg font-semibold text-white">
            No matching movies or series found
          </p>
          <p className="text-xs sm:text-sm text-slate-400 max-w-md mx-auto">
            Try clearing a language or genre filter, or search with a broader keyword.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold cursor-pointer"
          >
            Show All Titles
          </button>
        </div>
      )}

      {/* Pagination UI */}
      {totalPages > 1 && (
        <nav
          aria-label="Search results pagination"
          className="flex items-center justify-center gap-2 pt-2"
        >
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="min-h-[40px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronLeft size={15} />
            Prev
          </button>

          {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((pNum) => (
            <button
              key={pNum}
              type="button"
              onClick={() => setPage(pNum)}
              aria-current={pNum === safePage ? 'page' : undefined}
              className={`min-w-[40px] min-h-[40px] rounded-lg text-xs font-semibold tabular-nums cursor-pointer transition-colors ${
                pNum === safePage
                  ? 'bg-sky-500 text-slate-950'
                  : 'bg-white/[0.05] text-slate-300 hover:bg-white/[0.12]'
              }`}
            >
              {pNum}
            </button>
          ))}

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="min-h-[40px] px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
          >
            Next
            <ChevronRight size={15} />
          </button>
        </nav>
      )}
    </div>
  );

  if (mode === 'overlay') {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search movies and series"
        className="fixed inset-0 z-[65] bg-[#040711]/92 backdrop-blur-2xl overflow-y-auto px-4 sm:px-8 py-8"
      >
        <div className="max-w-6xl mx-auto">{content}</div>
      </div>
    );
  }

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-8 pt-24 pb-16">
      {content}
    </div>
  );
};
