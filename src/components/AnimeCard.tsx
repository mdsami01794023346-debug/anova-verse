// @ts-nocheck
import React, { useRef, useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Film, Play, Star } from 'lucide-react';
import { Anime } from '../types';
import { RealLoaderOverlay } from './RealLoaderOverlay';
import { cn } from '../lib/utils';
import { prefetchAnime, sanitizePosterUrl } from '../lib/api';
import { cleanAnimeTitleForDisplay } from '../lib/animeImportSystem';
import { startTopLoading, preloadImage } from '../lib/topLoadingManager';
import {
  isInvalidImage,
  fetchAnimeMetadata,
  getCachedMetadata,
  markImageUrlFailed,
} from '../services/animeMetadataService';
import { buildAnimeDetailRoute } from '../lib/animeNavigation';

interface AnimeCardProps {
  anime: Anime;
  className?: string;
  key?: any;
}

export function AnimeCard({ anime, className }: AnimeCardProps) {
  const isMovedRef = useRef(false);
  const startPosRef = useRef({ x: 0, y: 0 });
  const retryCountRef = useRef(0);

  const numericAnilistId = (() => {
    const cand = (anime as any).anilistId || (anime as any).al_id || anime.id;
    const str = cand !== undefined && cand !== null ? String(cand).trim() : '';
    return /^\d+$/.test(str) ? str : undefined;
  })();

  const getDirectPoster = () => {
    const resolved = sanitizePosterUrl(anime.poster, anime.title, numericAnilistId || anime.id);
    if (resolved && !isInvalidImage(resolved)) {
      return resolved;
    }
    const cached = getCachedMetadata(anime.title || '', numericAnilistId);
    if (cached?.poster && !isInvalidImage(cached.poster)) {
      return cached.poster;
    }
    return '';
  };

  const [posterUrl, setPosterUrl] = useState<string>(getDirectPoster);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [posterExhausted, setPosterExhausted] = useState(false);
  const [isInView, setIsInView] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);
  const cardRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setIsInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsInView(true);
          obs.disconnect();
        }
      },
      { rootMargin: '250px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (posterUrl && imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0) {
      setImgLoaded(true);
    } else {
      setImgLoaded(false);
    }
  }, [posterUrl]);

  // Synchronize posterUrl if anime changes; recover missing/SVG posters cleanly via live metadata
  useEffect(() => {
    retryCountRef.current = 0;
    setPosterExhausted(false);

    const direct = getDirectPoster();
    if (direct && !isInvalidImage(direct)) {
      setPosterUrl((prev) => (prev === direct ? prev : direct));
      return;
    }

    setPosterUrl('');

    if (!isInView || (!anime.title && !numericAnilistId)) return;

    let cancelled = false;
    fetchAnimeMetadata(anime.title || '', numericAnilistId)
      .then((meta) => {
        if (cancelled) return;
        if (meta?.poster && !isInvalidImage(meta.poster)) {
          setPosterUrl(meta.poster);
        } else {
          setPosterExhausted(true);
          setImgLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPosterExhausted(true);
          setImgLoaded(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [anime.poster, anime.title, anime.id, numericAnilistId, isInView]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches && e.touches[0]) {
      startPosRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      isMovedRef.current = false;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches && e.touches[0]) {
      const dx = Math.abs(e.touches[0].clientX - startPosRef.current.x);
      const dy = Math.abs(e.touches[0].clientY - startPosRef.current.y);
      if (dx > 6 || dy > 6) {
        isMovedRef.current = true;
      }
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    if (isMovedRef.current) {
      e.preventDefault();
      e.stopPropagation();
      isMovedRef.current = false;
      return;
    }
    startTopLoading(`anime_${anime.id}`);
    if (posterUrl) {
      preloadImage(posterUrl);
    }
  };

  const handleImageError = () => {
    const failedUrl = posterUrl;
    if (failedUrl) {
      markImageUrlFailed(failedUrl);
    }
    retryCountRef.current += 1;
    setImgLoaded(false);
    setPosterUrl('');

    if (retryCountRef.current <= 2 && (anime.title || numericAnilistId)) {
      fetchAnimeMetadata(anime.title || '', numericAnilistId)
        .then((meta) => {
          if (meta?.poster && meta.poster !== failedUrl && !isInvalidImage(meta.poster)) {
            setPosterUrl(meta.poster);
          } else {
            setPosterExhausted(true);
            setImgLoaded(true);
          }
        })
        .catch(() => {
          setPosterExhausted(true);
          setImgLoaded(true);
        });
    } else {
      setPosterExhausted(true);
      setImgLoaded(true);
    }
  };

  const hasSub = anime.subAvailable !== undefined ? anime.subAvailable : true;
  const hasDub = anime.dubAvailable === true;
  const hasHindi = anime.hindiAvailable === true;

  // Dub badge detection — only reflect real verified availability
  const primaryDubBadge = (() => {
    const explicit = anime.language || anime.audioLanguage || anime.dubLanguage || anime.audio || anime.audioTrack;
    if (explicit && typeof explicit === 'string' && explicit.trim()) {
      return explicit.replace(/\[|\]|\(|\)/g, '').trim();
    }
    const titleLower = (anime.title || '').toLowerCase();
    if (hasHindi && hasDub && hasSub) return 'Multi-Audio';
    if (hasHindi || titleLower.includes('hindi') || titleLower.includes('[hindi]')) return 'Hindi';
    if ((anime as any).koreanAvailable === true || titleLower.includes('korean')) return 'Korean';
    if (hasDub || titleLower.includes('english') || titleLower.includes('eng dub')) return 'Eng Dub';
    if (hasSub) return 'Sub';
    return null;
  })();

  const displayTitle = (() => {
    const clean = cleanAnimeTitleForDisplay(anime.title);
    if (/^\d+$/.test(clean) || /^custom-\d+$/i.test(anime.title)) {
      return `Title #${String(anime.id || anime.title).replace(/^custom-/i, '')}`;
    }
    return clean;
  })();

  const numericRating = Number(anime.rating);
  const imdbScore = Number.isFinite(numericRating) && numericRating > 0
    ? numericRating.toFixed(1)
    : null;

  const rawYear =
    anime.released ||
    anime.year ||
    anime.season_year ||
    (anime as any).seasonYear ||
    (anime as any).startDate?.year ||
    '';
  const releaseYear = rawYear ? String(rawYear).trim() : '';

  const isMovie = String(anime.type || anime.format || '').toUpperCase() === 'MOVIE' || 
                  anime.categories?.['movies'] === true || 
                  anime.categories?.['movie'] === true;

  const detailRoute = buildAnimeDetailRoute({
    ...anime,
    poster: posterUrl || anime.poster,
  });

  return (
    <Link
      ref={cardRef}
      to={detailRoute.to}
      state={detailRoute.state}
      onMouseEnter={() => prefetchAnime(anime.id)}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onClick={handleClick}
      className={cn(
        "group block relative rounded-xl sm:rounded-2xl overflow-hidden bg-[#0c1427] border border-white/[0.08] shadow-md transition-all duration-300 ease-out hover:scale-[1.02] hover:border-cyan-400/60 hover:shadow-[0_8px_25px_rgba(0,210,255,0.25)] touch-action-manipulation",
        className
      )}
    >
      {/* Poster Aspect Ratio Container */}
      <div className="aspect-[10/14.5] relative overflow-hidden bg-[#070c18] select-none">
        {posterExhausted ? (
          <div className="w-full h-full bg-gradient-to-br from-[#0d1b38] to-[#070d1c] flex flex-col items-center justify-center p-2.5 text-center">
            <Film size={22} className="text-cyan-400/70 mb-1.5" />
            <span className="text-[11px] font-semibold text-zinc-200 line-clamp-3 leading-tight">
              {displayTitle}
            </span>
          </div>
        ) : (
          <>
            {(!imgLoaded || !posterUrl) && (
              <div className="absolute inset-0 bg-[#0b1326] animate-pulse">
                <RealLoaderOverlay variant="card" size="sm" testId="card-poster-loader" />
              </div>
            )}
            {posterUrl && (
              <img
                ref={imgRef}
                src={posterUrl}
                alt={displayTitle}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onLoad={() => setImgLoaded(true)}
                onError={handleImageError}
                className={cn(
                  "w-full h-full object-cover transition-all duration-500 group-hover:scale-105",
                  imgLoaded ? "opacity-100" : "opacity-0"
                )}
              />
            )}
          </>
        )}

        {/* Cinematic Gradient Overlays */}
        <div className="absolute inset-0 bg-gradient-to-t from-[#060a14] via-[#060a14]/20 to-transparent opacity-75 group-hover:opacity-90 transition-opacity" />

        {/* Floating Play Button on Hover */}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all duration-200 scale-90 group-hover:scale-100 pointer-events-none">
          <div className="w-10 h-10 rounded-full bg-gradient-to-tr from-blue-600 to-cyan-400 p-[1px] shadow-[0_0_16px_rgba(0,210,255,0.8)]">
            <div className="w-full h-full bg-[#060a14]/90 rounded-full flex items-center justify-center pl-0.5 text-white backdrop-blur-md">
              <Play size={16} className="fill-white text-white" />
            </div>
          </div>
        </div>

        {/* Sleek Minimalist Top Badges */}
        <div className="absolute top-2 left-2 right-2 flex justify-between items-center gap-1 pointer-events-none z-10">
          {/* Gold IMDb rating badge (only rendered when a real numeric rating > 0 exists) */}
          {imdbScore ? (
            <span className="bg-[#FFC857] text-black font-black text-[8px] sm:text-[9px] px-1.5 py-0.5 rounded-md shadow flex items-center gap-0.5 leading-none">
              <Star size={8} fill="black" />
              {imdbScore}
            </span>
          ) : (
            <span />
          )}

          {/* Clean Audio Dub badge */}
          {primaryDubBadge && (
            <span className={cn(
              "backdrop-blur-md px-1.5 py-0.5 rounded-md text-[8px] sm:text-[8.5px] font-bold uppercase tracking-wider leading-none shadow-sm",
              primaryDubBadge.toLowerCase().includes('hindi') || primaryDubBadge.toLowerCase().includes('multi')
                ? "bg-amber-500/90 text-black border border-amber-300 font-extrabold"
                : primaryDubBadge.toLowerCase().includes('dub')
                  ? "bg-blue-600/85 text-white border border-blue-400/40"
                  : "bg-black/75 text-cyan-300 border border-cyan-500/30"
            )}>
              {primaryDubBadge}
            </span>
          )}
        </div>

        {/* Subtle Bottom-Right Quality Pill */}
        <div className="absolute bottom-2 right-2 pointer-events-none z-10 flex gap-1 items-center">
          <span className="text-[7.5px] font-bold px-1 py-0.5 rounded bg-black/70 backdrop-blur-md text-zinc-300 border border-white/10 leading-none">
            {isMovie ? '4K' : (anime.episodes ? `${anime.episodes}E` : 'HD')}
          </span>
        </div>
      </div>

      {/* Refined Compact Info Body */}
      <div className="p-2 sm:p-2.5 relative z-10 flex flex-col justify-between bg-gradient-to-b from-[#0c1427] to-[#080e1c]">
        <h3 className="font-bold text-[11px] sm:text-xs leading-snug line-clamp-1 group-hover:text-cyan-400 transition-colors text-white">
          {displayTitle}
        </h3>
        
        <div className="flex items-center justify-between mt-1 text-[9px] sm:text-[10px] text-zinc-400 font-medium">
          <span className="uppercase text-[8.5px] sm:text-[9px] text-zinc-400">
            {anime.type || 'TV'}{releaseYear ? ` • ${releaseYear}` : ''}
          </span>
          <span className="text-cyan-400/90 font-semibold text-[8.5px] sm:text-[9px]">
            {isMovie ? 'Movie' : (anime.episodes ? `${anime.episodes} EP` : 'Anime')}
          </span>
        </div>
      </div>
    </Link>
  );
}

