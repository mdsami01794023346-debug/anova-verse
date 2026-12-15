import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bookmark, Check, ChevronLeft, ChevronRight, Info, Play, Star } from 'lucide-react';
import { MovieArtwork } from './MovieArtwork';
import { useMoviePreferences } from '../lib/moviePreferences';
import type { MovieItem } from '../types';

interface MovieHeroProps {
  items: MovieItem[];
  onWatchNow: (movie: MovieItem) => void;
}

export const MovieHero: React.FC<MovieHeroProps> = ({ items, onWatchNow }) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const { isInWatchlist, toggleWatchlist } = useMoviePreferences();

  useEffect(() => {
    if (items.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % items.length);
    }, 7500);
    return () => window.clearInterval(timer);
  }, [items.length]);

  if (!items || items.length === 0) return null;
  const current = items[activeIndex % items.length];
  const saved = isInWatchlist(current.id);
  const audioSummary = current.audioVariants
    .slice(0, 3)
    .map((v) => v.language)
    .join(' · ');

  return (
    <section
      aria-label="Featured Cinema"
      className="relative w-full min-h-[76vh] lg:min-h-[84vh] flex items-end overflow-hidden bg-[#040711]"
    >
      {/* Full-bleed Backdrop */}
      <div className="absolute inset-0">
        <MovieArtwork
          key={current.id}
          src={current.backdropImage || current.posterImage}
          alt={`${current.title} backdrop`}
          title={current.title}
          theme={current.artworkTheme}
          variant="backdrop"
          className="w-full h-full transition-opacity duration-500"
          showTitleInFallback={false}
        />
        <div className="anova-movies-backdrop-scrim absolute inset-0" />
      </div>

      {/* Editorial Foreground */}
      <div className="relative z-10 w-full max-w-[1440px] mx-auto px-4 sm:px-8 pt-28 pb-10 sm:pb-14">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-8">
          <div className="max-w-2xl space-y-5">
            {/* Unboxed Metadata Line */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-slate-300 font-medium">
              <span className="text-sky-400 font-semibold">
                {current.mediaType === 'series' ? 'Featured Series' : 'Featured Premiere'}
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="tabular-nums">{current.year}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span className="inline-flex items-center gap-1 text-white font-semibold tabular-nums">
                <Star size={13} className="text-sky-400 fill-sky-400" />
                {current.rating.toFixed(1)}
              </span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span>{current.runtime}</span>
              <span aria-hidden="true" className="text-slate-600">·</span>
              <span>{current.maturityRating}</span>
            </div>

            {/* Balanced Headline */}
            <h1
              className="font-movie-display font-bold tracking-tight text-white leading-[1.06]"
              style={{
                fontSize: 'clamp(2.25rem, 4.4vw, 3.85rem)',
                textWrap: 'balance',
              }}
            >
              {current.title}
            </h1>

            {/* Genres & Audio Languages (Clean unboxed typography) */}
            <div className="space-y-1.5">
              <p className="text-xs sm:text-sm text-sky-200/90 font-medium">
                {current.genres.join('  ·  ')}
              </p>
              <p className="text-xs text-slate-400">
                Audio: {audioSummary}
                {current.audioVariants.length > 3 ? ` +${current.audioVariants.length - 3} more` : ''}
              </p>
            </div>

            <p className="text-sm sm:text-base text-slate-200/90 leading-relaxed max-w-xl line-clamp-3">
              {current.description}
            </p>

            {/* Primary & Secondary Actions */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onWatchNow(current)}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-2 shadow-[0_8px_28px_rgba(14,165,233,0.35)] transition-all duration-200 cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
              >
                <Play size={17} className="fill-slate-950" />
                Watch Now
              </button>

              <Link
                to={`/movies/${current.id}`}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-white font-medium text-sm inline-flex items-center gap-2 backdrop-blur-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                <Info size={16} className="text-sky-400" />
                Details &amp; Audio
              </Link>

              <button
                type="button"
                onClick={() => toggleWatchlist(current.id)}
                aria-pressed={saved}
                className={`min-h-[44px] px-4 py-2.5 rounded-xl border text-sm font-medium inline-flex items-center gap-2 backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                  saved
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                    : 'bg-white/[0.05] hover:bg-white/[0.12] border-white/10 text-slate-200'
                }`}
              >
                {saved ? <Check size={16} /> : <Bookmark size={16} />}
                {saved ? 'In Watchlist' : 'Watchlist'}
              </button>
            </div>
          </div>

          {/* Slide Switcher Rail */}
          {items.length > 1 && (
            <div className="flex flex-col items-start lg:items-end gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setActiveIndex((prev) => (prev - 1 + items.length) % items.length)
                  }
                  aria-label="Previous featured movie"
                  className="w-10 h-10 rounded-lg bg-white/[0.07] hover:bg-white/[0.15] border border-white/10 text-white inline-flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveIndex((prev) => (prev + 1) % items.length)}
                  aria-label="Next featured movie"
                  className="w-10 h-10 rounded-lg bg-white/[0.07] hover:bg-white/[0.15] border border-white/10 text-white inline-flex items-center justify-center cursor-pointer transition-colors"
                >
                  <ChevronRight size={18} />
                </button>
              </div>

              <div className="flex items-center gap-2.5 overflow-x-auto max-w-full pb-1">
                {items.map((item, idx) => {
                  const isActive = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveIndex(idx)}
                      aria-label={`Select ${item.title}`}
                      className={`group relative w-24 sm:w-28 aspect-video rounded-lg overflow-hidden border transition-all duration-200 cursor-pointer shrink-0 ${
                        isActive
                          ? 'border-sky-400 ring-2 ring-sky-400/30 opacity-100'
                          : 'border-white/15 opacity-55 hover:opacity-90'
                      }`}
                    >
                      <MovieArtwork
                        src={item.backdropImage || item.posterImage}
                        alt={item.title}
                        title={item.title}
                        theme={item.artworkTheme}
                        variant="backdrop"
                        className="w-full h-full"
                        showTitleInFallback={false}
                      />
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-2 py-1 text-left">
                        <span className="block text-[10px] font-medium text-white truncate">
                          {item.title}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
