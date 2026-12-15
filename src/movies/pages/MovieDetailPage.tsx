import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Film } from 'lucide-react';
import { getMovieByIdOrSlug } from '../data/mockMovies';
import type { MovieAudioVariant, MovieEpisode, MovieItem } from '../types';
import { MovieDetail } from '../components/MovieDetail';

interface MovieDetailPageProps {
  onWatchNow: (
    movie: MovieItem,
    variant?: MovieAudioVariant,
    episode?: MovieEpisode
  ) => void;
}

export const MovieDetailPage: React.FC<MovieDetailPageProps> = ({ onWatchNow }) => {
  const { id } = useParams<{ id: string }>();
  const movie = id ? getMovieByIdOrSlug(id) : undefined;

  if (!movie) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center px-4 pt-24 pb-16">
        <div className="max-w-md w-full rounded-2xl bg-[#080f20] border border-white/10 p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-400 flex items-center justify-center mx-auto">
            <Film size={22} />
          </div>
          <h1 className="font-movie-display text-2xl font-bold text-white">
            Title Not Found
          </h1>
          <p className="text-sm text-slate-400">
            The requested movie or series could not be found in the current preview catalog.
          </p>
          <div className="pt-2 flex items-center justify-center gap-3">
            <Link
              to="/movies"
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-2 transition-colors"
            >
              <ArrowLeft size={15} />
              Back to Movies
            </Link>
            <Link
              to="/movies/search"
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white font-medium text-sm inline-flex items-center transition-colors"
            >
              Browse Catalog
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return <MovieDetail movie={movie} onWatchNow={onWatchNow} />;
};
