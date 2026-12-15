import React from 'react';
import type { MovieItem } from '../types';
import { MovieSearch } from '../components/MovieSearch';

interface MovieSearchPageProps {
  onWatchNow: (movie: MovieItem) => void;
}

export const MovieSearchPage: React.FC<MovieSearchPageProps> = ({ onWatchNow }) => {
  return <MovieSearch mode="page" onWatchNow={onWatchNow} />;
};
