import React, { useState } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import './movies.css';
import type { MovieAudioVariant, MovieEpisode, MovieItem } from './types';
import { MovieHeader } from './components/MovieHeader';
import { MoviePlayerModal } from './components/MoviePlayerModal';
import { MovieSearch } from './components/MovieSearch';
import { MoviesHomePage } from './pages/MoviesHomePage';
import { MovieDetailPage } from './pages/MovieDetailPage';
import { MovieSearchPage } from './pages/MovieSearchPage';

interface ActivePlayerState {
  movie: MovieItem;
  variant?: MovieAudioVariant;
  episode?: MovieEpisode;
}

export const MoviesShell: React.FC = () => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [playerState, setPlayerState] = useState<ActivePlayerState | null>(null);

  const handleWatchNow = (
    movie: MovieItem,
    variant?: MovieAudioVariant,
    episode?: MovieEpisode
  ) => {
    setPlayerState({ movie, variant, episode });
  };

  return (
    <div className="anova-movies-shell min-h-screen flex flex-col justify-between w-full max-w-full overflow-x-clip">
      <MovieHeader onOpenSearch={() => setSearchOpen(true)} />

      <main className="flex-1 w-full">
        <Routes>
          <Route index element={<MoviesHomePage onWatchNow={handleWatchNow} />} />
          <Route path="search" element={<MovieSearchPage onWatchNow={handleWatchNow} />} />
          <Route path=":id" element={<MovieDetailPage onWatchNow={handleWatchNow} />} />
          <Route path="*" element={<Navigate to="/movies" replace />} />
        </Routes>
      </main>

      <footer className="border-t border-white/[0.08] bg-[#03060e] mt-12">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <Link
              to="/movies"
              className="font-movie-display text-base font-bold text-white"
            >
              AnOvA <span className="text-sky-400">Movies &amp; Series</span>
            </Link>
            <p className="text-xs text-slate-400">
              Multi-language cinema &amp; prestige series experience · Mock catalog preview
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs font-medium text-slate-300">
            <Link to="/movies" className="hover:text-white transition-colors">
              Movies Home
            </Link>
            <Link to="/movies/search" className="hover:text-white transition-colors">
              Browse &amp; Search
            </Link>
            <Link to="/movies/search?audio=dub" className="hover:text-white transition-colors">
              Dubbed Cinema
            </Link>
            <Link
              to="/home"
              className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-sky-300 transition-colors"
            >
              Switch to Anime
            </Link>
          </div>
        </div>
      </footer>

      {searchOpen && (
        <MovieSearch
          mode="overlay"
          onClose={() => setSearchOpen(false)}
          onWatchNow={(movie) => {
            setSearchOpen(false);
            handleWatchNow(movie);
          }}
        />
      )}

      {playerState && (
        <MoviePlayerModal
          movie={playerState.movie}
          initialVariant={playerState.variant}
          initialEpisode={playerState.episode}
          onClose={() => setPlayerState(null)}
        />
      )}
    </div>
  );
};
