export type MovieMediaType = 'movie' | 'series';

export type MovieReleaseStatus = 'released' | 'upcoming';

export interface MovieAudioVariant {
  id: string;
  label: string;
  language: string;
  type: 'dub' | 'original';
  quality: '4K HDR' | '4K UHD' | '1080p HD';
  audioFormat: string;
}

export interface MovieEpisode {
  id: string;
  episodeNumber: number;
  title: string;
  duration: string;
  synopsis: string;
  releaseDate: string;
  audioLanguages: string[];
}

export interface MovieSeason {
  seasonNumber: number;
  title: string;
  year: number;
  episodes: MovieEpisode[];
}

export interface MovieArtworkTheme {
  primary: string;
  secondary: string;
  accent: string;
  motif: 'horizon' | 'monolith' | 'metropolis' | 'ocean' | 'cosmos' | 'citadel' | 'prism' | 'silhouette';
}

export interface MovieItem {
  id: string;
  slug: string;
  title: string;
  originalTitle?: string;
  tagline: string;
  mediaType: MovieMediaType;
  year: number;
  rating: number;
  maturityRating: string;
  runtime: string;
  genres: string[];
  primaryLanguage: string;
  isDubbed: boolean;
  isOriginalAudio: boolean;
  audioVariants: MovieAudioVariant[];
  subtitleLanguages: string[];
  description: string;
  director: string;
  cast: string[];
  backdropImage?: string;
  posterImage?: string;
  artworkTheme: MovieArtworkTheme;
  releaseStatus: MovieReleaseStatus;
  releaseDateLabel?: string;
  trendingRank?: number;
  featuredHero?: boolean;
  isPopular?: boolean;
  isLatest?: boolean;
  isRecommended?: boolean;
  franchise?: string;
  collectionId?: string;
  seasons?: MovieSeason[];
}

export interface MovieCollection {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  itemIds: string[];
  backdropImage?: string;
  artworkTheme: MovieArtworkTheme;
}

export interface MovieNotification {
  id: string;
  title: string;
  message: string;
  timeAgo: string;
  targetMovieId: string;
  unread: boolean;
}
