import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { MovieCard } from './MovieCard';
import type { MovieItem } from '../types';

interface MovieSectionProps {
  id?: string;
  title: string;
  subtitle?: string;
  items: MovieItem[];
  layout?: 'rail' | 'grid' | 'ranked' | 'landscape-grid';
  viewAllTo?: string;
  onWatchNow?: (movie: MovieItem) => void;
  headerRight?: React.ReactNode;
}

export const MovieSection: React.FC<MovieSectionProps> = ({
  id,
  title,
  subtitle,
  items,
  layout = 'rail',
  viewAllTo,
  onWatchNow,
  headerRight,
}) => {
  const railRef = useRef<HTMLDivElement | null>(null);

  if (!items || items.length === 0) return null;

  const scrollRail = (dir: 'left' | 'right') => {
    const el = railRef.current;
    if (!el) return;
    const distance = Math.max(320, Math.round(el.clientWidth * 0.78));
    el.scrollBy({ left: dir === 'left' ? -distance : distance, behavior: 'smooth' });
  };

  return (
    <section id={id} className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-movie-display text-xl sm:text-2xl font-bold tracking-tight text-white">
            {title}
          </h2>
          {subtitle && (
            <p className="text-xs sm:text-sm text-slate-400">{subtitle}</p>
          )}
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {headerRight}

          {(layout === 'rail' || layout === 'ranked') && items.length > 3 && (
            <div className="hidden sm:flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => scrollRail('left')}
                aria-label={`Scroll ${title} left`}
                className="w-9 h-9 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-slate-200 inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                onClick={() => scrollRail('right')}
                aria-label={`Scroll ${title} right`}
                className="w-9 h-9 rounded-lg bg-white/[0.05] hover:bg-white/[0.12] border border-white/10 text-slate-200 inline-flex items-center justify-center cursor-pointer transition-colors"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          )}

          {viewAllTo && (
            <Link
              to={viewAllTo}
              className="text-xs font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 py-1.5 px-2.5 rounded-lg hover:bg-sky-500/10 transition-colors"
            >
              Explore all
              <ArrowRight size={14} />
            </Link>
          )}
        </div>
      </div>

      {layout === 'grid' && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-5">
          {items.map((movie) => (
            <MovieCard key={movie.id} movie={movie} onWatchNow={onWatchNow} />
          ))}
        </div>
      )}

      {layout === 'landscape-grid' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {items.map((movie) => (
            <MovieCard
              key={movie.id}
              movie={movie}
              variant="landscape"
              onWatchNow={onWatchNow}
            />
          ))}
        </div>
      )}

      {layout === 'ranked' && (
        <div
          ref={railRef}
          className="flex gap-5 overflow-x-auto pb-2 hide-scrollbar snap-x snap-mandatory"
        >
          {items.map((movie, idx) => (
            <div
              key={movie.id}
              className="w-[215px] sm:w-[240px] shrink-0 snap-start"
            >
              <MovieCard
                movie={movie}
                variant="ranked"
                rank={movie.trendingRank || idx + 1}
                onWatchNow={onWatchNow}
              />
            </div>
          ))}
        </div>
      )}

      {layout === 'rail' && (
        <div
          ref={railRef}
          className="flex gap-4 sm:gap-5 overflow-x-auto pb-2 hide-scrollbar snap-x snap-mandatory"
        >
          {items.map((movie) => (
            <div
              key={movie.id}
              className="w-[160px] sm:w-[190px] lg:w-[210px] shrink-0 snap-start"
            >
              <MovieCard movie={movie} onWatchNow={onWatchNow} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
