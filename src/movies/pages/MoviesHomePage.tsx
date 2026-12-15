import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Film, Globe2, Layers } from 'lucide-react';
import {
  MOCK_COLLECTIONS,
  MOCK_MOVIES_AND_SERIES,
  MOVIE_GENRES,
  MOVIE_LANGUAGES,
} from '../data/mockMovies';
import type { MovieItem } from '../types';
import { MovieArtwork } from '../components/MovieArtwork';
import { MovieHero } from '../components/MovieHero';
import { MovieSection } from '../components/MovieSection';

interface MoviesHomePageProps {
  onWatchNow: (movie: MovieItem) => void;
}

export const MoviesHomePage: React.FC<MoviesHomePageProps> = ({ onWatchNow }) => {
  const [selectedLanguage, setSelectedLanguage] = useState<string>('Hindi');
  const [selectedGenre, setSelectedGenre] = useState<string>('Action');

  const releasedTitles = useMemo(
    () => MOCK_MOVIES_AND_SERIES.filter((m) => m.releaseStatus === 'released'),
    []
  );

  const heroItems = useMemo(
    () => releasedTitles.filter((m) => m.featuredHero),
    [releasedTitles]
  );

  const trendingMovies = useMemo(
    () =>
      releasedTitles
        .filter((m) => m.mediaType === 'movie' && typeof m.trendingRank === 'number')
        .sort((a, b) => (a.trendingRank || 99) - (b.trendingRank || 99)),
    [releasedTitles]
  );

  const top10Today = useMemo(
    () =>
      releasedTitles
        .filter((m) => typeof m.trendingRank === 'number')
        .sort((a, b) => (a.trendingRank || 99) - (b.trendingRank || 99))
        .slice(0, 10),
    [releasedTitles]
  );

  const popularMovies = useMemo(
    () => releasedTitles.filter((m) => m.mediaType === 'movie' && m.isPopular),
    [releasedTitles]
  );

  const latestMovies = useMemo(
    () => releasedTitles.filter((m) => m.mediaType === 'movie' && m.isLatest),
    [releasedTitles]
  );

  const dubbedMovies = useMemo(
    () => releasedTitles.filter((m) => m.isDubbed),
    [releasedTitles]
  );

  const originalAudioMovies = useMemo(
    () => releasedTitles.filter((m) => m.isOriginalAudio),
    [releasedTitles]
  );

  const languageCollectionItems = useMemo(
    () =>
      releasedTitles.filter(
        (m) =>
          m.primaryLanguage === selectedLanguage ||
          m.audioVariants.some(
            (v) => v.language.toLowerCase() === selectedLanguage.toLowerCase()
          )
      ),
    [releasedTitles, selectedLanguage]
  );

  const popularSeries = useMemo(
    () => releasedTitles.filter((m) => m.mediaType === 'series'),
    [releasedTitles]
  );

  const upcomingMovies = useMemo(
    () => MOCK_MOVIES_AND_SERIES.filter((m) => m.releaseStatus === 'upcoming'),
    []
  );

  const recommendedForYou = useMemo(
    () => releasedTitles.filter((m) => m.isRecommended),
    [releasedTitles]
  );

  const categoryItems = useMemo(
    () =>
      releasedTitles.filter((m) =>
        m.genres.some((g) => g.toLowerCase() === selectedGenre.toLowerCase())
      ),
    [releasedTitles, selectedGenre]
  );

  return (
    <div className="pb-16">
      {/* 1. Large Cinematic Hero Banner */}
      <MovieHero items={heroItems} onWatchNow={onWatchNow} />

      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 space-y-14 sm:space-y-16 mt-10">
        {/* 2. Trending Movies */}
        <MovieSection
          id="trending"
          title="Trending Movies"
          subtitle="Most-watched cinema right now across all audio tracks"
          items={trendingMovies}
          layout="rail"
          viewAllTo="/movies/search?type=movie"
          onWatchNow={onWatchNow}
        />

        {/* 3. Top 10 Movies Today */}
        <MovieSection
          id="top-10"
          title="Top 10 Movies Today"
          subtitle="Ranked daily by global viewer completions and streams"
          items={top10Today}
          layout="ranked"
          viewAllTo="/movies/search"
          onWatchNow={onWatchNow}
        />

        {/* 4. Popular Movies */}
        <MovieSection
          id="popular"
          title="Popular Movies"
          subtitle="Audience favorites in 4K HDR and multi-language Dolby Atmos"
          items={popularMovies}
          layout="rail"
          viewAllTo="/movies/search?type=movie"
          onWatchNow={onWatchNow}
        />

        {/* 5. Latest Movies */}
        <MovieSection
          id="latest"
          title="Latest Movies"
          subtitle="Fresh cinema releases and new digital premieres"
          items={latestMovies}
          layout="rail"
          viewAllTo="/movies/search?type=movie"
          onWatchNow={onWatchNow}
        />

        {/* 6. Dubbed Movies */}
        <MovieSection
          id="dubbed"
          title="Dubbed Movies & Series"
          subtitle="Studio-grade Hindi, English, Tamil, and Telugu dubbed editions"
          items={dubbedMovies}
          layout="rail"
          viewAllTo="/movies/search?audio=dub"
          onWatchNow={onWatchNow}
        />

        {/* 7. Original Audio Movies */}
        <MovieSection
          id="original-audio"
          title="Original Audio Cinema"
          subtitle="Theatrical native audio with synced multi-language subtitles"
          items={originalAudioMovies}
          layout="rail"
          viewAllTo="/movies/search?audio=original"
          onWatchNow={onWatchNow}
        />

        {/* 8. Language Collections Explorer */}
        <section id="languages" className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-400">
                <Globe2 size={14} />
                <span>Language Collections</span>
              </div>
              <h2 className="font-movie-display text-xl sm:text-2xl font-bold tracking-tight text-white">
                Stream in {selectedLanguage}
              </h2>
              <p className="text-xs sm:text-sm text-slate-400">
                Dedicated original and dubbed catalogs by spoken language
              </p>
            </div>

            <Link
              to={`/movies/search?lang=${encodeURIComponent(selectedLanguage)}`}
              className="text-xs font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 py-1.5 px-2.5 rounded-lg hover:bg-sky-500/10 transition-colors"
            >
              Browse all {selectedLanguage}
              <ArrowRight size={14} />
            </Link>
          </div>

          <div
            role="tablist"
            aria-label="Language collections"
            className="flex items-center gap-2 overflow-x-auto pb-1 hide-scrollbar"
          >
            {MOVIE_LANGUAGES.map((lang) => {
              const active = selectedLanguage === lang;
              return (
                <button
                  key={lang}
                  role="tab"
                  aria-selected={active}
                  type="button"
                  onClick={() => setSelectedLanguage(lang)}
                  className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                      : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/10 text-slate-300'
                  }`}
                >
                  {lang}
                </button>
              );
            })}
          </div>

          {languageCollectionItems.length > 0 ? (
            <MovieSection
              title={`${selectedLanguage} Highlights`}
              items={languageCollectionItems}
              layout="rail"
              onWatchNow={onWatchNow}
            />
          ) : (
            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-6 text-sm text-slate-300 flex flex-wrap items-center justify-between gap-4">
              <span>
                Titles featuring {selectedLanguage} audio will populate here once connected.
              </span>
              <Link
                to="/movies/search"
                className="text-xs font-semibold text-sky-400 hover:text-sky-300"
              >
                View full catalog
              </Link>
            </div>
          )}
        </section>

        {/* 9. Popular TV Series */}
        <MovieSection
          id="series"
          title="Popular TV Series"
          subtitle="Prestige multi-season originals with full episode and audio selectors"
          items={popularSeries}
          layout="landscape-grid"
          viewAllTo="/movies/search?type=series"
          onWatchNow={onWatchNow}
        />

        {/* 10. Movie Collections / Franchises */}
        <section id="franchises" className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-400">
                <Layers size={14} />
                <span>Curated Universes</span>
              </div>
              <h2 className="font-movie-display text-xl sm:text-2xl font-bold tracking-tight text-white">
                Movie Collections &amp; Franchises
              </h2>
              <p className="text-xs sm:text-sm text-slate-400">
                Watch complete sagas and director universes in order
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {MOCK_COLLECTIONS.map((col) => {
              const primaryTarget = col.itemIds[0] || '';
              return (
                <Link
                  key={col.id}
                  to={`/movies/${primaryTarget}`}
                  className="group relative rounded-2xl overflow-hidden border border-white/10 bg-[#080f20] min-h-[210px] flex items-end p-6 hover:border-sky-400/45 transition-all duration-300"
                >
                  <div className="absolute inset-0">
                    <MovieArtwork
                      src={col.backdropImage}
                      alt={col.title}
                      title={col.title}
                      theme={col.artworkTheme}
                      variant="backdrop"
                      className="w-full h-full group-hover:scale-105 transition-transform duration-500"
                      showTitleInFallback={false}
                    />
                    <div className="anova-movies-card-scrim absolute inset-0" />
                  </div>

                  <div className="relative z-10 max-w-lg space-y-2">
                    <span className="text-xs font-semibold text-sky-300">
                      {col.subtitle}
                    </span>
                    <h3 className="font-movie-display text-xl sm:text-2xl font-bold text-white group-hover:text-sky-200 transition-colors">
                      {col.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-300 leading-relaxed line-clamp-2">
                      {col.description}
                    </p>
                    <span className="inline-flex items-center gap-1.5 pt-1 text-xs font-semibold text-sky-400">
                      Open collection
                      <ArrowRight size={13} />
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </section>

        {/* 11. Upcoming Movies */}
        <MovieSection
          id="upcoming"
          title="Upcoming Premieres"
          subtitle="Set reminders for theatrical releases arriving soon on AnOvA"
          items={upcomingMovies}
          layout="landscape-grid"
          onWatchNow={onWatchNow}
        />

        {/* 12. Recommended for You */}
        <MovieSection
          id="recommended"
          title="Recommended for You"
          subtitle="Handpicked based on high-rated dual-audio cinema"
          items={recommendedForYou}
          layout="rail"
          viewAllTo="/movies/search"
          onWatchNow={onWatchNow}
        />

        {/* 13. Category Browsing */}
        <section id="categories" className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-400">
                <Film size={14} />
                <span>Browse by Genre</span>
              </div>
              <h2 className="font-movie-display text-xl sm:text-2xl font-bold tracking-tight text-white">
                {selectedGenre} Catalog
              </h2>
              <p className="text-xs sm:text-sm text-slate-400">
                Filter cinema and TV series across every mood and category
              </p>
            </div>

            <Link
              to={`/movies/search?genre=${encodeURIComponent(selectedGenre)}`}
              className="text-xs font-semibold text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 whitespace-nowrap shrink-0 py-1.5 px-2.5 rounded-lg hover:bg-sky-500/10 transition-colors"
            >
              View all {selectedGenre}
              <ArrowRight size={14} />
            </Link>
          </div>

          <div
            role="tablist"
            aria-label="Movie genres"
            className="flex flex-wrap gap-2"
          >
            {MOVIE_GENRES.map((genre) => {
              const active = selectedGenre === genre;
              return (
                <button
                  key={genre}
                  role="tab"
                  aria-selected={active}
                  type="button"
                  onClick={() => setSelectedGenre(genre)}
                  className={`min-h-[40px] px-4 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-sky-500 text-slate-950 border-sky-400'
                      : 'bg-white/[0.04] hover:bg-white/[0.09] border-white/10 text-slate-300'
                  }`}
                >
                  {genre}
                </button>
              );
            })}
          </div>

          {categoryItems.length > 0 ? (
            <MovieSection
              title={`${selectedGenre} Picks`}
              items={categoryItems}
              layout="grid"
              onWatchNow={onWatchNow}
            />
          ) : (
            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-6 text-sm text-slate-300">
              No titles currently listed under {selectedGenre}. Try another genre or explore the full search catalog.
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
