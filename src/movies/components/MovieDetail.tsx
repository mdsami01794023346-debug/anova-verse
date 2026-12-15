import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Bell,
  BellRing,
  Bookmark,
  Captions,
  Check,
  Film,
  Play,
  Star,
  Tv,
  Volume2,
} from 'lucide-react';
import { MOCK_MOVIES_AND_SERIES } from '../data/mockMovies';
import { useMoviePreferences } from '../lib/moviePreferences';
import type { MovieAudioVariant, MovieEpisode, MovieItem } from '../types';
import { MovieArtwork } from './MovieArtwork';
import { MovieSection } from './MovieSection';

interface MovieDetailProps {
  movie: MovieItem;
  onWatchNow: (
    movie: MovieItem,
    variant?: MovieAudioVariant,
    episode?: MovieEpisode
  ) => void;
}

export const MovieDetail: React.FC<MovieDetailProps> = ({ movie, onWatchNow }) => {
  const { isInWatchlist, toggleWatchlist, isReminded, toggleReminder } =
    useMoviePreferences();

  const [selectedVariant, setSelectedVariant] = useState<MovieAudioVariant>(
    movie.audioVariants[0]
  );
  const [selectedSeasonNum, setSelectedSeasonNum] = useState<number>(
    movie.seasons?.[0]?.seasonNumber || 1
  );

  useEffect(() => {
    setSelectedVariant(movie.audioVariants[0]);
    setSelectedSeasonNum(movie.seasons?.[0]?.seasonNumber || 1);
  }, [movie]);

  const saved = isInWatchlist(movie.id);
  const reminded = isReminded(movie.id);
  const isUpcoming = movie.releaseStatus === 'upcoming';

  const activeSeason = useMemo(
    () =>
      movie.seasons?.find((s) => s.seasonNumber === selectedSeasonNum) ||
      movie.seasons?.[0],
    [movie.seasons, selectedSeasonNum]
  );

  const relatedMovies = useMemo(() => {
    const scored = MOCK_MOVIES_AND_SERIES.filter((m) => m.id !== movie.id).map(
      (candidate) => {
        let score = 0;
        if (movie.collectionId && candidate.collectionId === movie.collectionId) {
          score += 5;
        }
        for (const g of candidate.genres) {
          if (movie.genres.includes(g)) score += 2;
        }
        if (candidate.mediaType === movie.mediaType) score += 1;
        return { item: candidate, score };
      }
    );
    scored.sort((a, b) => b.score - a.score || b.item.rating - a.item.rating);
    return scored.slice(0, 6).map((x) => x.item);
  }, [movie]);

  return (
    <div className="pb-16">
      {/* Cinematic Backdrop Header */}
      <section className="relative pt-24 pb-12 sm:pb-16 overflow-hidden">
        <div className="absolute inset-0">
          <MovieArtwork
            src={movie.backdropImage || movie.posterImage}
            alt={`${movie.title} backdrop`}
            title={movie.title}
            theme={movie.artworkTheme}
            variant="backdrop"
            className="w-full h-full"
            showTitleInFallback={false}
          />
          <div className="anova-movies-backdrop-scrim absolute inset-0" />
        </div>

        <div className="relative z-10 max-w-[1440px] mx-auto px-4 sm:px-8 space-y-6">
          <Link
            to="/movies"
            className="inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-slate-300 hover:text-white transition-colors"
          >
            <ArrowLeft size={16} className="text-sky-400" />
            Back to Movies &amp; Series
          </Link>

          <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] gap-8 lg:gap-10 items-start">
            {/* Poster */}
            <div className="w-48 sm:w-60 lg:w-full mx-auto lg:mx-0">
              <div className="aspect-[3/4] rounded-2xl overflow-hidden border border-white/15 bg-[#081022] shadow-2xl">
                <MovieArtwork
                  src={movie.posterImage}
                  alt={`${movie.title} poster`}
                  title={movie.title}
                  subtitle={`${movie.year} · ${movie.primaryLanguage}`}
                  theme={movie.artworkTheme}
                  variant="poster"
                  className="w-full h-full"
                  showTitleInFallback={!movie.posterImage}
                />
              </div>
            </div>

            {/* Metadata & Primary Controls */}
            <div className="space-y-6">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-slate-300 font-medium tabular-nums">
                  <span className="inline-flex items-center gap-1.5 text-sky-400 font-semibold">
                    {movie.mediaType === 'series' ? <Tv size={14} /> : <Film size={14} />}
                    {movie.mediaType === 'series' ? 'TV Series' : 'Feature Film'}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span>{movie.year}</span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="inline-flex items-center gap-1 text-white font-semibold">
                    <Star size={13} className="text-sky-400 fill-sky-400" />
                    {movie.rating.toFixed(1)}
                  </span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span>{movie.runtime}</span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span>{movie.maturityRating}</span>
                </div>

                <h1
                  className="font-movie-display font-bold tracking-tight text-white leading-[1.08]"
                  style={{
                    fontSize: 'clamp(2rem, 3.8vw, 3.25rem)',
                    textWrap: 'balance',
                  }}
                >
                  {movie.title}
                </h1>

                <p className="text-sm font-medium text-sky-200/90">
                  {movie.genres.join('  ·  ')}
                </p>

                <p className="text-sm sm:text-base text-slate-200/90 leading-relaxed max-w-3xl">
                  {movie.description}
                </p>

                <div className="pt-1 grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl text-xs text-slate-300">
                  <div>
                    <span className="text-slate-400">Director: </span>
                    <span className="text-white font-medium">{movie.director}</span>
                  </div>
                  <div>
                    <span className="text-slate-400">Starring: </span>
                    <span className="text-white font-medium">{movie.cast.join(', ')}</span>
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-3">
                {isUpcoming ? (
                  <button
                    type="button"
                    onClick={() => toggleReminder(movie.id)}
                    className={`min-h-[44px] px-6 py-2.5 rounded-xl font-semibold text-sm inline-flex items-center gap-2 transition-colors cursor-pointer ${
                      reminded
                        ? 'bg-sky-500/20 border border-sky-400/50 text-sky-200'
                        : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                    }`}
                  >
                    {reminded ? <BellRing size={17} /> : <Bell size={17} />}
                    {reminded
                      ? `Reminder Set (${movie.releaseDateLabel || movie.year})`
                      : `Notify on Release (${movie.releaseDateLabel || movie.year})`}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      onWatchNow(
                        movie,
                        selectedVariant,
                        activeSeason?.episodes?.[0]
                      )
                    }
                    className="min-h-[44px] px-6 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-2 shadow-[0_8px_28px_rgba(14,165,233,0.3)] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Play size={17} className="fill-slate-950" />
                    Watch Now ({selectedVariant.language})
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => toggleWatchlist(movie.id)}
                  aria-pressed={saved}
                  className={`min-h-[44px] px-5 py-2.5 rounded-xl border text-sm font-medium inline-flex items-center gap-2 backdrop-blur-md transition-colors cursor-pointer whitespace-nowrap ${
                    saved
                      ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                      : 'bg-white/[0.07] hover:bg-white/[0.14] border-white/15 text-white'
                  }`}
                >
                  {saved ? <Check size={16} /> : <Bookmark size={16} />}
                  {saved ? 'Saved in Watchlist' : 'Add to Watchlist'}
                </button>
              </div>

              {/* Separate Language Variants & Subtitles */}
              <div className="pt-4 border-t border-white/10 grid grid-cols-1 xl:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                    <Volume2 size={15} className="text-sky-400" />
                    <span>Available Language Variants</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {movie.audioVariants.map((variant) => {
                      const active = variant.id === selectedVariant.id;
                      return (
                        <button
                          key={variant.id}
                          type="button"
                          onClick={() => setSelectedVariant(variant)}
                          className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                            active
                              ? 'bg-sky-500/15 border-sky-400/60 text-white'
                              : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-white truncate">
                              {variant.label}
                            </span>
                            <span className="text-[11px] font-medium text-sky-400 shrink-0">
                              {variant.quality}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            {variant.type === 'original' ? 'Original Audio' : 'Studio Dubbed'} · {variant.audioFormat}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                    <Captions size={15} className="text-sky-400" />
                    <span>Available Subtitle Languages</span>
                  </div>
                  <div className="p-4 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-2">
                    <p className="text-sm text-slate-200 leading-relaxed">
                      {movie.subtitleLanguages.join('  ·  ')}
                    </p>
                    <p className="text-xs text-slate-400">
                      Synchronized SDH &amp; clean dialogue tracks available across {selectedVariant.label}.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 space-y-14 mt-4">
        {/* Season & Episode Interface for Series */}
        {movie.mediaType === 'series' && movie.seasons && movie.seasons.length > 0 && (
          <section aria-label="Seasons and Episodes" className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h2 className="font-movie-display text-xl sm:text-2xl font-bold text-white">
                  Seasons &amp; Episodes
                </h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                  {movie.seasons.length} Seasons · Select an episode to preview in {selectedVariant.label}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-white/[0.05] border border-white/10">
                {movie.seasons.map((season) => {
                  const isActive = season.seasonNumber === activeSeason?.seasonNumber;
                  return (
                    <button
                      key={season.seasonNumber}
                      type="button"
                      onClick={() => setSelectedSeasonNum(season.seasonNumber)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        isActive
                          ? 'bg-sky-500 text-slate-950'
                          : 'text-slate-300 hover:text-white hover:bg-white/[0.07]'
                      }`}
                    >
                      Season {season.seasonNumber}
                    </button>
                  );
                })}
              </div>
            </div>

            {activeSeason && (
              <div className="space-y-3">
                <p className="text-xs font-medium text-sky-300">
                  {activeSeason.title} · {activeSeason.year} · {activeSeason.episodes.length} Episodes
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {activeSeason.episodes.map((ep) => (
                    <div
                      key={ep.id}
                      className="p-4 rounded-xl bg-[#080f22]/85 border border-white/[0.08] hover:border-sky-400/40 transition-colors flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs font-semibold text-sky-400 tabular-nums">
                            Episode {ep.episodeNumber}
                          </span>
                          <span className="text-xs text-slate-400 tabular-nums">
                            {ep.duration} · {ep.releaseDate}
                          </span>
                        </div>
                        <h3 className="font-movie-display text-base font-semibold text-white">
                          {ep.title}
                        </h3>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          {ep.synopsis}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-3 pt-3 border-t border-white/[0.06]">
                        <span className="text-[11px] text-slate-400 truncate">
                          Audio: {ep.audioLanguages.join(' · ')}
                        </span>
                        <button
                          type="button"
                          onClick={() => onWatchNow(movie, selectedVariant, ep)}
                          className="px-3.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500 text-sky-300 hover:text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                        >
                          <Play size={12} className="fill-current" />
                          Play Ep {ep.episodeNumber}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Related Movies & Recommendations */}
        <MovieSection
          title="Related Movies & Recommendations"
          subtitle="Selected from matching genres, language tracks, and franchises"
          items={relatedMovies}
          layout="rail"
          onWatchNow={(m) => onWatchNow(m)}
        />
      </div>
    </div>
  );
};
