import React, { useEffect, useState } from 'react';
import {
  Captions,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Volume2,
  X,
} from 'lucide-react';
import { MovieArtwork } from './MovieArtwork';
import type { MovieAudioVariant, MovieEpisode, MovieItem } from '../types';

interface MoviePlayerModalProps {
  movie: MovieItem;
  initialVariant?: MovieAudioVariant;
  initialEpisode?: MovieEpisode;
  onClose: () => void;
}

export const MoviePlayerModal: React.FC<MoviePlayerModalProps> = ({
  movie,
  initialVariant,
  initialEpisode,
  onClose,
}) => {
  const [isPlaying, setIsPlaying] = useState(true);
  const [progress, setProgress] = useState(18);
  const [quality, setQuality] = useState<'4K HDR' | '1080p HD' | '720p'>('4K HDR');
  const [selectedVariant, setSelectedVariant] = useState<MovieAudioVariant>(
    initialVariant || movie.audioVariants[0]
  );
  const [selectedSubtitle, setSelectedSubtitle] = useState<string>(
    movie.subtitleLanguages[0] || 'Off'
  );
  const [activeEpisode, setActiveEpisode] = useState<MovieEpisode | undefined>(
    initialEpisode
  );

  const allEpisodes = movie.seasons?.flatMap((s) =>
    s.episodes.map((ep) => ({ ...ep, seasonNumber: s.seasonNumber }))
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setProgress((p) => (p >= 100 ? 0 : Number((p + 0.4).toFixed(1))));
    }, 500);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  const currentEpIndex =
    activeEpisode && allEpisodes
      ? allEpisodes.findIndex((e) => e.id === activeEpisode.id)
      : -1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${movie.title}`}
      className="fixed inset-0 z-[70] bg-black/90 backdrop-blur-xl flex items-center justify-center p-3 sm:p-6"
    >
      <div className="w-full max-w-5xl rounded-2xl bg-[#070d1e] border border-white/15 overflow-hidden shadow-2xl">
        {/* Top bar */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-white/10 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="font-movie-display text-sm sm:text-base font-bold text-white truncate">
              {movie.title}
              {activeEpisode
                ? ` — Ep ${activeEpisode.episodeNumber}: ${activeEpisode.title}`
                : ''}
            </p>
            <p className="text-xs text-slate-400 truncate">
              {selectedVariant.label} · {selectedVariant.audioFormat} · {quality} · Subtitles: {selectedSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close player"
            className="min-w-[40px] min-h-[40px] rounded-lg bg-white/10 hover:bg-white/20 text-white inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Simulated Cinema Canvas */}
        <div className="relative aspect-video bg-[#03060f] overflow-hidden">
          <MovieArtwork
            src={movie.backdropImage || movie.posterImage}
            alt={movie.title}
            title={movie.title}
            theme={movie.artworkTheme}
            variant="backdrop"
            className="w-full h-full"
            showTitleInFallback={false}
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#040711] via-[#040711]/30 to-black/30" />

          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
            <button
              type="button"
              onClick={() => setIsPlaying((v) => !v)}
              aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
              className="w-16 h-16 rounded-full bg-sky-500 hover:bg-sky-400 text-slate-950 flex items-center justify-center shadow-lg transition-transform hover:scale-105 cursor-pointer"
            >
              {isPlaying ? <Pause size={26} /> : <Play size={26} className="ml-0.5" />}
            </button>
            <p className="mt-4 text-sm font-semibold text-white">
              {isPlaying ? 'Preview Stream Active' : 'Preview Paused'} · {selectedVariant.label}
            </p>
            <p className="mt-1 text-xs text-slate-300 max-w-md">
              Mock cinema preview player. Ready to bind live MovieBox streams and multi-track HLS audio.
            </p>
          </div>

          {/* Interactive Scrubber */}
          <div className="absolute inset-x-0 bottom-0 p-4 sm:p-5 space-y-2">
            <input
              type="range"
              min={0}
              max={100}
              value={progress}
              onChange={(e) => setProgress(Number(e.target.value))}
              aria-label="Playback progress"
              className="w-full accent-sky-400 cursor-pointer"
            />
            <div className="flex items-center justify-between text-xs text-slate-300 tabular-nums">
              <span>{Math.round(progress)}% watched</span>
              <span>{activeEpisode ? activeEpisode.duration : movie.runtime}</span>
            </div>
          </div>
        </div>

        {/* Audio, Subtitles, Quality & Episode Navigation Controls */}
        <div className="p-4 sm:p-5 bg-[#050916] border-t border-white/10 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="text-xs font-medium text-slate-400 flex items-center gap-1.5 mb-2">
              <Volume2 size={14} className="text-sky-400" />
              Audio Track
            </label>
            <div className="flex flex-wrap gap-1.5">
              {movie.audioVariants.map((variant) => {
                const active = variant.id === selectedVariant.id;
                return (
                  <button
                    key={variant.id}
                    type="button"
                    onClick={() => setSelectedVariant(variant)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-sky-500 text-slate-950 font-semibold'
                        : 'bg-white/[0.06] text-slate-200 hover:bg-white/[0.12]'
                    }`}
                  >
                    {variant.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-400 flex items-center gap-1.5 mb-2">
              <Captions size={14} className="text-sky-400" />
              Subtitles
            </label>
            <div className="flex flex-wrap gap-1.5">
              {['Off', ...movie.subtitleLanguages].map((sub) => {
                const active = sub === selectedSubtitle;
                return (
                  <button
                    key={sub}
                    type="button"
                    onClick={() => setSelectedSubtitle(sub)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-950 font-semibold'
                        : 'bg-white/[0.06] text-slate-200 hover:bg-white/[0.12]'
                    }`}
                  >
                    {sub}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-slate-400 block mb-2">
                Stream Quality
              </span>
              <div className="flex items-center gap-1.5">
                {(['4K HDR', '1080p HD', '720p'] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setQuality(q)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      quality === q
                        ? 'bg-sky-500/20 text-sky-300 border border-sky-400/40'
                        : 'bg-white/[0.06] text-slate-300 hover:bg-white/[0.12]'
                    }`}
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            {allEpisodes && allEpisodes.length > 0 && currentEpIndex !== -1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentEpIndex <= 0}
                  onClick={() => setActiveEpisode(allEpisodes[currentEpIndex - 1])}
                  className="px-3 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.14] disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                >
                  <ChevronLeft size={14} /> Prev Ep
                </button>
                <button
                  type="button"
                  disabled={currentEpIndex >= allEpisodes.length - 1}
                  onClick={() => setActiveEpisode(allEpisodes[currentEpIndex + 1])}
                  className="px-3 py-1.5 rounded-md bg-white/[0.07] hover:bg-white/[0.14] disabled:opacity-40 text-xs font-medium text-white inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                >
                  Next Ep <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
