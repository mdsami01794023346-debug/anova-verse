import React from 'react';
import { Link } from 'react-router-dom';
import { Bell, BellRing, Bookmark, Check, Play, Star } from 'lucide-react';
import { MovieArtwork } from './MovieArtwork';
import { useMoviePreferences } from '../lib/moviePreferences';
import type { MovieItem } from '../types';

interface MovieCardProps {
  movie: MovieItem;
  variant?: 'poster' | 'ranked' | 'landscape';
  rank?: number;
  onWatchNow?: (movie: MovieItem) => void;
}

export const MovieCard: React.FC<MovieCardProps> = ({
  movie,
  variant = 'poster',
  rank,
  onWatchNow,
}) => {
  const { isInWatchlist, toggleWatchlist, isReminded, toggleReminder } =
    useMoviePreferences();
  const saved = isInWatchlist(movie.id);
  const reminded = isReminded(movie.id);
  const isUpcoming = movie.releaseStatus === 'upcoming';

  const audioShortList = movie.audioVariants
    .slice(0, 2)
    .map((v) => v.language)
    .join(' · ');

  if (variant === 'landscape') {
    return (
      <article className="group relative rounded-xl bg-[#091124]/80 border border-white/[0.08] hover:border-sky-400/40 overflow-hidden transition-colors duration-200 flex flex-col">
        <Link to={`/movies/${movie.id}`} className="relative aspect-video overflow-hidden block">
          <MovieArtwork
            src={movie.backdropImage || movie.posterImage}
            alt={movie.title}
            title={movie.title}
            subtitle={movie.releaseDateLabel || `${movie.year}`}
            theme={movie.artworkTheme}
            variant="backdrop"
            className="w-full h-full"
            imgClassName="transition-transform duration-300 group-hover:scale-105"
            showTitleInFallback={!movie.backdropImage && !movie.posterImage}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#091124] via-transparent to-transparent" />
        </Link>

        <div className="p-4 flex-1 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span className="text-sky-400 font-medium">
                {isUpcoming ? movie.releaseDateLabel || 'Coming Soon' : movie.mediaType === 'series' ? 'TV Series' : 'Movie'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{movie.genres[0]}</span>
              {!isUpcoming && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-slate-200">
                    <Star size={11} className="text-sky-400 fill-sky-400" />
                    {movie.rating.toFixed(1)}
                  </span>
                </>
              )}
            </div>

            <Link
              to={`/movies/${movie.id}`}
              className="mt-1.5 font-movie-display text-base font-semibold text-white group-hover:text-sky-300 transition-colors line-clamp-1 block"
            >
              {movie.title}
            </Link>

            <p className="mt-1 text-xs text-slate-400 line-clamp-2 leading-relaxed">
              {movie.description}
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
            <span className="text-[11px] text-slate-400 truncate">
              {audioShortList}
              {movie.audioVariants.length > 2 ? ` +${movie.audioVariants.length - 2}` : ''}
            </span>

            {isUpcoming ? (
              <button
                type="button"
                onClick={() => toggleReminder(movie.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  reminded
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40'
                    : 'bg-white/[0.07] hover:bg-white/[0.14] text-white'
                }`}
              >
                {reminded ? <BellRing size={13} /> : <Bell size={13} />}
                {reminded ? 'Reminder Set' : 'Notify Me'}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onWatchNow?.(movie)}
                className="px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500 text-sky-300 hover:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0"
              >
                <Play size={12} className="fill-current" />
                Watch
              </button>
            )}
          </div>
        </div>
      </article>
    );
  }

  if (variant === 'ranked' && rank !== undefined) {
    const formattedRank = rank < 10 ? `0${rank}` : `${rank}`;
    return (
      <article className="group flex items-end gap-2 sm:gap-3">
        <span
          aria-hidden="true"
          className="font-movie-display font-extrabold text-6xl sm:text-7xl leading-none tracking-tighter tabular-nums select-none anova-movies-rank-stroke group-hover:text-sky-400/30 transition-colors shrink-0 pb-1"
        >
          {formattedRank}
        </span>

        <div className="flex-1 min-w-0">
          <Link
            to={`/movies/${movie.id}`}
            className="block relative aspect-[3/4] rounded-xl overflow-hidden border border-white/10 group-hover:border-sky-400/50 bg-[#081022] transition-colors"
          >
            <MovieArtwork
              src={movie.posterImage}
              alt={movie.title}
              title={movie.title}
              subtitle={`${movie.year} · ${movie.genres[0]}`}
              theme={movie.artworkTheme}
              variant="poster"
              className="w-full h-full"
              imgClassName="transition-transform duration-300 group-hover:scale-105"
              showTitleInFallback={!movie.posterImage}
            />
          </Link>

          <div className="mt-2.5 space-y-0.5">
            <Link
              to={`/movies/${movie.id}`}
              className="font-movie-display text-sm font-semibold text-white group-hover:text-sky-300 transition-colors truncate block"
            >
              {movie.title}
            </Link>
            <p className="text-xs text-slate-400 truncate tabular-nums">
              {movie.year} · {movie.rating.toFixed(1)} · {movie.isDubbed ? 'Dubbed' : 'Original'}
            </p>
          </div>
        </div>
      </article>
    );
  }

  return (
    <article className="group relative flex flex-col">
      <div className="relative aspect-[3/4] rounded-xl overflow-hidden border border-white/[0.08] group-hover:border-sky-400/45 bg-[#081022] transition-colors duration-200">
        <Link to={`/movies/${movie.id}`} className="block w-full h-full">
          <MovieArtwork
            src={movie.posterImage}
            alt={movie.title}
            title={movie.title}
            subtitle={`${movie.year} · ${movie.genres.slice(0, 2).join(' / ')}`}
            theme={movie.artworkTheme}
            variant="poster"
            className="w-full h-full"
            imgClassName="transition-transform duration-300 group-hover:scale-105"
            showTitleInFallback={!movie.posterImage}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#040711]/90 via-transparent to-transparent opacity-80 group-hover:opacity-95 transition-opacity" />
        </Link>

        {/* Quick Watchlist Button */}
        <button
          type="button"
          onClick={() => toggleWatchlist(movie.id)}
          aria-label={saved ? `Remove ${movie.title} from watchlist` : `Save ${movie.title} to watchlist`}
          aria-pressed={saved}
          className={`absolute top-2.5 right-2.5 w-8 h-8 rounded-lg backdrop-blur-md border inline-flex items-center justify-center transition-colors cursor-pointer ${
            saved
              ? 'bg-sky-500 border-sky-400 text-slate-950'
              : 'bg-[#040711]/70 border-white/15 text-slate-200 hover:text-white hover:border-white/35'
          }`}
        >
          {saved ? <Check size={14} /> : <Bookmark size={14} />}
        </button>

        {/* Hover Quick Play */}
        {!isUpcoming && onWatchNow && (
          <button
            type="button"
            onClick={() => onWatchNow(movie)}
            aria-label={`Watch ${movie.title}`}
            className="
              absolute bottom-3 left-3 right-3 min-h-[38px] px-3 py-1.5 rounded-lg
              bg-sky-500/95 hover:bg-sky-400 text-slate-950 font-semibold text-xs
              inline-flex items-center justify-center gap-1.5
              opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0
              transition-all duration-200 cursor-pointer
            "
          >
            <Play size={13} className="fill-slate-950" />
            Watch Now
          </button>
        )}
      </div>

      {/* Clean Unboxed Metadata */}
      <div className="mt-2.5 space-y-1">
        <Link
          to={`/movies/${movie.id}`}
          className="font-movie-display text-sm font-semibold text-white group-hover:text-sky-300 transition-colors truncate block"
        >
          {movie.title}
        </Link>
        <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
          <span>{movie.year}</span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1 text-slate-200">
            <Star size={11} className="text-sky-400 fill-sky-400" />
            {movie.rating.toFixed(1)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="truncate">{movie.mediaType === 'series' ? 'Series' : movie.runtime}</span>
        </div>
        <p className="text-[11px] text-slate-500 truncate">
          {audioShortList}
          {movie.audioVariants.length > 2 ? ` +${movie.audioVariants.length - 2}` : ''}
        </p>
      </div>
    </article>
  );
};
