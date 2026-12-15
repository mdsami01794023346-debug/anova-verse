// @ts-nocheck
import React, { useEffect, useState, useMemo, useRef } from 'react';
import { useParams, Link, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { api, apiCache, fallbackAnimes, prefetchAnime, sanitizePosterUrl, sanitizeBannerUrl } from '../lib/api';
import {
  readAnimeIdentityHints,
  mergeWithLockedAnimeIdentity,
  candidateMatchesLockedIdentity,
  buildAnimeDetailRoute,
  buildAnimeWatchRoute,
  buildAnimeIdentityQueryParams,
} from '../lib/animeNavigation';
import { cleanAnimeTitleForDisplay } from '../lib/animeImportSystem';
import { Play, Heart, Layers, Star, ArrowLeft, Calendar, Film, Shield, BookOpen, MessageSquare } from 'lucide-react';
import { useAppStore } from '../store';
import { CommentSystem } from '../components/CommentSystem';
import { RealLoaderOverlay } from '../components/RealLoaderOverlay';
import { AnimeLowerSections } from '../components/AnimeLowerSections';
import { startTopLoading, finishTopLoading, preloadAnimeMedia } from '../lib/topLoadingManager';
import { isInvalidImage, fetchAnimeMetadata, markImageUrlFailed } from '../services/animeMetadataService';

export function Detail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const identityHints = useMemo(
    () => readAnimeIdentityHints(location.state, searchParams, id),
    [location.state, searchParams, id]
  );

  const currentAnimeIdRef = useRef(id);
  const lockedIdentityRef = useRef(identityHints);
  const lastIdRef = useRef(id);

  // Sync current ID & locked identity refs instantly
  currentAnimeIdRef.current = id;
  if (id !== lastIdRef.current) {
    lockedIdentityRef.current = identityHints;
  } else if (identityHints && !lockedIdentityRef.current) {
    lockedIdentityRef.current = identityHints;
  }

  // Function to format raw, kebab-case, or numeric titles cleanly
  const formatAnimeTitle = (rawTitle: any, animeId: any) => {
    let str = String(rawTitle || '').trim();
    if (!str || str.startsWith('Anime Series #') || str.startsWith('Anime #')) {
      const raw = String(animeId || str).replace(/^Anime\s*(?:Series\s*)?#/i, '');
      let clean = raw
        .replace(/^custom-/i, '')
        .replace(/^toonstream-(?:episode-)?/i, '')
        .replace(/^moviebox-/i, '')
        .replace(/^anikoto-/i, '')
        .replace(/[-_]+/g, ' ')
        .trim();
      if (clean && !/^\d+$/.test(clean)) {
        return clean.replace(/\b\w/g, (c: string) => c.toUpperCase());
      }
      return `Anime #${raw.replace(/^custom-/i, '')}`;
    }
    let cleaned = cleanAnimeTitleForDisplay(str);
    if (/^\d+$/.test(cleaned) || /^custom-\d+$/i.test(cleaned)) {
      return `Anime #${cleaned.replace(/^custom-/i, '')}`;
    }
    return cleaned;
  };

  const resolveInitialAnime = (targetId?: string) => {
    if (!targetId) return null;
    const hints = lockedIdentityRef.current;
    const cached = apiCache.get(`anime_info_av_${targetId}`) || apiCache.get(`anime_info_${targetId}`);
    if (cached && candidateMatchesLockedIdentity(cached, hints)) {
      const merged = mergeWithLockedAnimeIdentity(hints, cached);
      return { ...merged, title: formatAnimeTitle(merged.title, targetId) };
    }
    const matched = fallbackAnimes.find(a => String(a.id) === String(targetId));
    if (matched && candidateMatchesLockedIdentity(matched, hints)) {
      const merged = mergeWithLockedAnimeIdentity(hints, matched);
      return { ...merged, title: formatAnimeTitle(merged.title, targetId) };
    }
    if (hints && hints.title) {
      return { ...hints, title: formatAnimeTitle(hints.title, targetId) };
    }
    return null;
  };

  const [anime, setAnime] = useState<any>(() => resolveInitialAnime(id));

  const [episodes, setEpisodes] = useState<any[]>(() => {
    if (!id) return [];
    const cached = apiCache.get(`episodes_av_${id}`) || apiCache.get(`episodes_${id}`);
    if (cached && cached.length > 0 && candidateMatchesLockedIdentity(anime, lockedIdentityRef.current)) return cached;
    const targetAnime = anime || fallbackAnimes.find(a => String(a.id) === String(id));
    if (targetAnime && candidateMatchesLockedIdentity(targetAnime, lockedIdentityRef.current)) {
      const isMovie = (targetAnime.type && String(targetAnime.type).toLowerCase().includes('movie')) ||
                      targetAnime.categories?.movies === true;
      const totalEp = isMovie ? 1 : Number(targetAnime.episodes?.eps || targetAnime.episodes?.sub || targetAnime.episodes || targetAnime.totalEpisodes || 24);
      const eps = [];
      for (let i = 1; i <= Math.min(totalEp || 24, 200); i++) {
        eps.push({ id: `${id}-ep-${i}`, number: i, title: isMovie ? 'Full Movie' : `Episode ${i}` });
      }
      return eps;
    }
    return [];
  });

  const [seasons, setSeasons] = useState<any[]>([]);
  const [seasonsLoading, setSeasonsLoading] = useState(false);

  // Track smoothly preloaded image URLs to prevent empty / skeleton or black flashes
  const [displayedPoster, setDisplayedPoster] = useState(() => sanitizePosterUrl(anime?.poster, anime?.title, id));
  const [displayedBanner, setDisplayedBanner] = useState(() => sanitizeBannerUrl(anime?.banner, anime?.poster, anime?.title, id));
  const [posterExhausted, setPosterExhausted] = useState(false);
  const [bannerFailed, setBannerFailed] = useState(false);
  const posterRetryRef = useRef(0);
  const [isMediaResolving, setIsMediaResolving] = useState(() => {
    const poster = anime?.poster;
    if (!poster || isInvalidImage(poster)) return true;
    return false;
  });

  // Synchronize locked identity and initial state cleanly on id change without render-phase setState
  useEffect(() => {
    if (id !== lastIdRef.current) {
      lastIdRef.current = id;
      lockedIdentityRef.current = identityHints;
      startTopLoading();
      setIsMediaResolving(true);

      const initialAnime = resolveInitialAnime(id);
      setAnime(initialAnime);
      posterRetryRef.current = 0;
      setPosterExhausted(false);
      setBannerFailed(false);
      const initPoster = sanitizePosterUrl(initialAnime?.poster, initialAnime?.title, id);
      const initBanner = sanitizeBannerUrl(initialAnime?.banner, initPoster, initialAnime?.title, id);
      setDisplayedPoster(initPoster);
      setDisplayedBanner(initBanner);

      const cachedEps = id ? (apiCache.get(`episodes_av_${id}`) || apiCache.get(`episodes_${id}`)) : null;
      if (cachedEps && cachedEps.length > 0 && (!initialAnime || candidateMatchesLockedIdentity(initialAnime, identityHints))) {
        setEpisodes(cachedEps);
      } else if (initialAnime) {
        const isMovie = (initialAnime.type && String(initialAnime.type).toLowerCase().includes('movie')) ||
                        initialAnime.categories?.movies === true;
        const totalEp = isMovie ? 1 : Number(initialAnime.episodes?.eps || initialAnime.episodes?.sub || initialAnime.episodes || initialAnime.totalEpisodes || 12);
        const eps = [];
        for (let i = 1; i <= Math.min(totalEp || 12, 200); i++) {
          eps.push({ id: `${id}-ep-${i}`, number: i, title: isMovie ? 'Full Movie' : `Episode ${i}` });
        }
        setEpisodes(eps);
      } else {
        setEpisodes([]);
      }
    }
  }, [id, identityHints]);

  // Instant trigger pre-fetching stream sources and anime metadata as soon as Detail mounts
  useEffect(() => {
    if (id) {
      prefetchAnime(id);
    }
  }, [id]);

  // Real media preloading for poster and banner
  useEffect(() => {
    if (!id) return;
    startTopLoading();

    const title = anime?.title || '';
    const rawPoster = anime?.poster;
    const rawBanner = anime?.banner || rawPoster;

    const posterUrl = sanitizePosterUrl(rawPoster, title, id);
    const bannerUrl = sanitizeBannerUrl(rawBanner, rawPoster, title, id);

    setDisplayedPoster(posterUrl);
    setDisplayedBanner(bannerUrl);

    const isPosterMissing = !posterUrl || isInvalidImage(posterUrl);
    const isBannerMissing = !bannerUrl || isInvalidImage(bannerUrl) || !anime?.banner;
    if (isPosterMissing || isBannerMissing) {
      if (isPosterMissing) setIsMediaResolving(true);
      const numericId = /^\d+$/.test(String(anime?.anilistId || anime?.al_id || id || ''))
        ? String(anime?.anilistId || anime?.al_id || id)
        : undefined;
      fetchAnimeMetadata(title || id, numericId).then((meta) => {
        if (currentAnimeIdRef.current !== id) return;
        if (isPosterMissing && meta?.poster && !isInvalidImage(meta.poster)) {
          setDisplayedPoster(meta.poster);
          setPosterExhausted(false);
        } else if (isPosterMissing) {
          setPosterExhausted(true);
        }
        if (meta?.banner && !isInvalidImage(meta.banner) && (isBannerMissing || meta.banner !== meta.poster)) {
          setDisplayedBanner(meta.banner);
          setBannerFailed(false);
        } else if (isBannerMissing && meta?.poster && !isInvalidImage(meta.poster)) {
          setDisplayedBanner(meta.poster);
          setBannerFailed(false);
        }
        setIsMediaResolving(false);
        finishTopLoading();
      }).catch(() => {
        if (isPosterMissing) setPosterExhausted(true);
        setIsMediaResolving(false);
        finishTopLoading();
      });
    } else {
      setIsMediaResolving(false);
      finishTopLoading();
    }

    let isCancelled = false;
    preloadAnimeMedia(posterUrl, bannerUrl).then(({ posterLoaded, bannerLoaded }) => {
      if (isCancelled || currentAnimeIdRef.current !== id) return;
      if (posterUrl) setDisplayedPoster(posterUrl);
      if (bannerUrl) setDisplayedBanner(bannerUrl);
      if (!isInvalidImage(posterUrl)) {
        setIsMediaResolving(false);
        finishTopLoading();
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [anime?.poster, anime?.banner, anime?.title, id]);

  const [activeTab, setActiveTab] = useState('overview');
  const { favorites, bookmarks, addFavorite, removeFavorite, addBookmark, removeBookmark } = useAppStore();

  const isLoggedIn = localStorage.getItem('isLoggedIn') === 'true';
  const currentUserEmail = localStorage.getItem('userEmail') || '';

  useEffect(() => {
    if (!id) return;

    startTopLoading();
    const controller = new AbortController();

    // Set a timer to load fallback/placeholder anime if the real API takes more than 4.5 seconds
    const fallbackTimer = setTimeout(() => {
      if (currentAnimeIdRef.current !== id) return;

      setAnime((currentAnime) => {
        if (currentAnime) return currentAnime; // already loaded!
        console.warn(`[Detail Fallback] Anime details taking too long (>4.5s). Forcing fallback to avoid infinite skeleton loading...`);
        const matched = fallbackAnimes.find(a => String(a.id) === String(id));
        if (matched) return { ...matched, title: formatAnimeTitle(matched.title, id) };
        const cleanIdStr = String(id).replace(/^custom-/i, '');
        return {
          id: String(id),
          title: `Anime #${cleanIdStr}`,
          poster: '',
          banner: '',
          type: "TV",
          status: "Ongoing",
          episodes: 24,
          description: `This is a high-speed premium streaming channel for Anime #${cleanIdStr}. Start watching your favorite episodes instantly with zero ads, seamless sub/dub switching, and ultra-high speed servers.`,
          genres: ["Action", "Sci-Fi", "Adventure"],
          studio: "AnOvA Production"
        };
      });
      
      setEpisodes((currentEpisodes) => {
        if (currentEpisodes && currentEpisodes.length > 0) return currentEpisodes;
        // Pre-populate fallback episodes
        const eps = [];
        for (let i = 1; i <= 24; i++) {
          eps.push({ id: `${id}-ep-${i}`, number: i, title: `Episode ${i}` });
        }
        return eps;
      });
    }, 4500);

    // Background fetch from Anime SDK & Firebase via api.animeInfo with identity hints & AbortController
    const activeHints = lockedIdentityRef.current;
    api.animeInfo(id, activeHints || undefined).then(async (res) => {
      if (controller.signal.aborted) return;
      if (currentAnimeIdRef.current !== id) {
        console.log(`[API Race Avoided] Detail animeInfo callback for id=${id} ignored because current id is ${currentAnimeIdRef.current}`);
        return;
      }
      if (res) {
        const lockedRes = mergeWithLockedAnimeIdentity(lockedIdentityRef.current, res);
        const formattedAnime = { ...lockedRes, title: formatAnimeTitle(lockedRes.title, id) };
        setAnime(formattedAnime);

        // Preload poster and banner from MAL/AniList/API before finishing loading
        const targetPoster = formattedAnime.poster;
        const targetBanner = formattedAnime.banner || formattedAnime.poster;
        if (targetPoster || targetBanner) {
          await preloadAnimeMedia(targetPoster, targetBanner);
          if (currentAnimeIdRef.current === id) {
            if (targetPoster) setDisplayedPoster(targetPoster);
            if (targetBanner) setDisplayedBanner(targetBanner);
            setIsMediaResolving(false);
            finishTopLoading();
          }
        } else {
          setIsMediaResolving(false);
          finishTopLoading();
        }
      }
    }).catch((err) => {
      console.error("api.animeInfo failed:", err);
      setIsMediaResolving(false);
      finishTopLoading();
    });

    api.episodes(id, activeHints || undefined).then((res) => {
      if (controller.signal.aborted) return;
      if (currentAnimeIdRef.current !== id) {
        console.log(`[API Race Avoided] Detail episodes callback for id=${id} ignored because current id is ${currentAnimeIdRef.current}`);
        return;
      }
      if (res && res.length > 0) {
        setEpisodes(res);
      }
    }).catch((err) => {
      console.error("api.episodes failed:", err);
    });

    setSeasons([]);
    setSeasonsLoading(true);
    const seasonsParams = buildAnimeIdentityQueryParams(activeHints);
    const seasonsQs = seasonsParams.toString();
    fetch(`/api/emnex/anime/${encodeURIComponent(id)}/seasons${seasonsQs ? `?${seasonsQs}` : ''}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json().catch(() => null) : null))
      .then((json) => {
        if (!controller.signal.aborted && currentAnimeIdRef.current === id) {
          setSeasons(Array.isArray(json?.data) ? json.data : []);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setSeasonsLoading(false);
      });

    return () => {
      controller.abort();
      clearTimeout(fallbackTimer);
      finishTopLoading();
    };
  }, [id, identityHints]);

  if (!anime) {
    return (
      <div className="relative min-h-[75vh] w-full bg-[#050505] flex items-center justify-center">
        <RealLoaderOverlay variant="inline" size="lg" testId="detail-page-loader" />
      </div>
    );
  }

  const isFav = favorites.some(f => f.id === anime.id);
  const isBookmarked = bookmarks.some(b => b.id === anime.id);

  return (
    <div className="min-h-screen pb-24 relative bg-[#050505]">
      {/* Hero Cover Image & Back Banner Container */}
      <div className="relative min-h-[460px] md:min-h-[500px] w-full overflow-hidden border-b border-white/5 flex flex-col justify-between pt-16 md:pt-20">
        {/* Background Banner Image */}
        <div className="absolute inset-0 pointer-events-none z-0 bg-[#050812]">
          {!bannerFailed && (displayedBanner || displayedPoster) && (
            <img 
              src={displayedBanner || displayedPoster} 
              alt="" 
              referrerPolicy="no-referrer"
              className={`w-full h-full object-cover object-[center_20%] transition-all duration-500 ${isMediaResolving ? 'opacity-20 blur-sm' : 'opacity-35 md:opacity-25'}`} 
              onError={() => {
                if (displayedBanner) markImageUrlFailed(displayedBanner);
                if (displayedBanner && displayedPoster && displayedBanner !== displayedPoster) {
                  setDisplayedBanner(displayedPoster);
                } else {
                  setBannerFailed(true);
                }
              }}
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#050505] via-[#050505]/60 to-[#050505]/40" />
        </div>

        {/* Back Button Bar - Positioned comfortably at top left with z-30 */}
        <div className="relative z-30 px-4 md:px-8 max-w-7xl mx-auto w-full pt-2 pb-4">
          <button 
            onClick={() => navigate(-1)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#050c18]/90 hover:bg-[#00e5ff]/10 border border-[#00e5ff]/30 hover:border-[#00e5ff]/50 text-xs text-gray-200 hover:text-white font-bold transition-all duration-300 backdrop-blur-md shadow-lg hover:scale-105 active:scale-95 group cursor-pointer"
          >
            <ArrowLeft size={13} className="group-hover:-translate-x-1 transition-transform text-[#00e5ff]" />
            <span>Back</span>
          </button>
        </div>

        {/* Poster & details overlay */}
        <div className="relative z-20 w-full px-4 md:px-8 max-w-7xl mx-auto pb-6 mt-auto">
          <div className="flex flex-col sm:flex-row items-center sm:items-end gap-5 text-center sm:text-left">
            {/* Main Poster Container with Real-time Media Loading Indicator */}
            <div className="relative w-32 sm:w-36 md:w-44 aspect-[2/3] rounded-2xl overflow-hidden shadow-[0_8px_30px_rgba(0,0,0,0.8)] border border-white/10 shrink-0 bg-[#0c1322] group">
              {posterExhausted ? (
                <div className="w-full h-full bg-gradient-to-br from-[#0d1b38] to-[#070d1c] flex flex-col items-center justify-center p-3 text-center">
                  <Film size={24} className="text-cyan-400/70 mb-2" />
                  <span className="text-xs font-semibold text-zinc-200 line-clamp-3 leading-tight">
                    {anime?.title}
                  </span>
                </div>
              ) : displayedPoster ? (
                <img
                  src={displayedPoster}
                  alt={anime?.title}
                  referrerPolicy="no-referrer"
                  className={`w-full h-full object-cover transition-all duration-500 ${isMediaResolving ? 'blur-xs scale-105 opacity-40' : 'opacity-100 scale-100'}`}
                  onError={() => {
                    const failed = displayedPoster;
                    if (failed) markImageUrlFailed(failed);
                    posterRetryRef.current += 1;
                    setDisplayedPoster('');
                    if (posterRetryRef.current <= 2) {
                      setIsMediaResolving(true);
                      const numId = /^\d+$/.test(String(anime?.anilistId || anime?.al_id || id || ''))
                        ? String(anime?.anilistId || anime?.al_id || id)
                        : undefined;
                      fetchAnimeMetadata(anime?.title || '', numId).then((meta) => {
                        if (currentAnimeIdRef.current !== id) return;
                        if (meta?.poster && meta.poster !== failed && !isInvalidImage(meta.poster)) {
                          setDisplayedPoster(meta.poster);
                          setIsMediaResolving(false);
                        } else {
                          setPosterExhausted(true);
                          setIsMediaResolving(false);
                        }
                      }).catch(() => {
                        setPosterExhausted(true);
                        setIsMediaResolving(false);
                      });
                    } else {
                      setPosterExhausted(true);
                      setIsMediaResolving(false);
                    }
                  }}
                />
              ) : null}

              {/* Real Pikachu loader while poster artwork is resolving */}
              {(isMediaResolving || (!displayedPoster && !posterExhausted)) && (
                <RealLoaderOverlay variant="card" size="sm" testId="detail-poster-loader" />
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-3 w-full sm:max-w-[460px]">
              <h1 className="text-xl sm:text-2xl md:text-3xl font-black text-white leading-tight drop-shadow-md line-clamp-2">
                {anime.title}
              </h1>

              {/* Action buttons: Watch Now full width, Add to List + More Seasons in 2 columns */}
              <div className="flex flex-col gap-2.5 w-full pt-1">
                {(() => {
                  const watchRoute = buildAnimeWatchRoute(anime, { ep: anime.type === 'Trailer' ? 1 : undefined, id: anime.id || id });
                  return (
                    <Link
                      to={watchRoute.to}
                      state={watchRoute.state}
                      onMouseEnter={() => prefetchAnime(anime.id)}
                      onTouchStart={() => prefetchAnime(anime.id)}
                      className="flex items-center justify-center gap-2 bg-primary hover:bg-[#00cce0] text-black w-full py-3 rounded-xl font-black text-xs md:text-sm transition-all active:scale-[0.98] shadow-[0_0_20px_rgba(0,229,255,0.4)] uppercase tracking-wider"
                    >
                      <Play size={16} fill="currentColor" /> {anime.type === 'Trailer' ? 'Play Trailer' : 'Watch Now'}
                    </Link>
                  );
                })()}

                <div className="grid grid-cols-2 gap-2 w-full">
                  <button
                    onClick={() => isFav ? removeFavorite(anime.id) : addFavorite(anime)}
                    className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl font-bold text-xs border transition-all active:scale-[0.98] ${
                      isFav
                        ? 'bg-pink-500/10 text-pink-400 border-pink-500/40'
                        : 'bg-white/[0.05] text-white border-white/10 hover:bg-white/10'
                    }`}
                  >
                    <Heart size={14} fill={isFav ? "currentColor" : "none"} />
                    <span className="truncate">{isFav ? 'Added' : '+ Add List'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('seasons');
                      const el = document.getElementById('detail-tabs-section');
                      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl font-bold text-xs border transition-all active:scale-[0.98] cursor-pointer ${
                      activeTab === 'seasons'
                        ? 'bg-primary/15 text-primary border-primary/40'
                        : 'bg-white/[0.05] text-white border-white/10 hover:bg-white/10'
                    }`}
                  >
                    <Layers size={14} />
                    <span className="truncate">{seasons.length > 0 ? `Seasons (${seasons.length})` : 'Seasons'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Meta strip below hero */}
      <div className="max-w-7xl mx-auto px-4 md:px-8 mt-6">
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span className="flex items-center gap-1 text-yellow-400 bg-yellow-400/10 border border-yellow-400/30 px-2.5 py-1.5 rounded-lg">
            <Star size={12} fill="currentColor" /> {anime.rating || '8.5'}
          </span>
          <span className="bg-white/5 border border-white/10 px-2.5 py-1.5 rounded-lg text-gray-200">{anime.type || 'TV'}</span>
          {String(anime.type || anime.format || '').toUpperCase() === 'MOVIE' || anime.categories?.['movies'] || anime.categories?.['movie'] ? (
            <span className="bg-blue-500/10 border border-blue-500/30 px-2.5 py-1.5 rounded-lg text-cyan-300">Full Movie</span>
          ) : (
            <span className="bg-white/5 border border-white/10 px-2.5 py-1.5 rounded-lg text-gray-200">{anime.episodes || 12} Eps</span>
          )}
        </div>
        {anime.status && <p className="text-sm text-gray-400 mt-2 font-semibold">{anime.status}</p>}
        <p className="mt-2 text-xs sm:text-sm text-gray-300 font-semibold flex flex-wrap items-center gap-1.5">
          <Star size={14} className="text-yellow-400 shrink-0" fill="currentColor" />
          <span className="text-yellow-400 font-bold">{anime.rating || '8.5'}</span>
          {Array.isArray(anime.genres) && anime.genres.length > 0 && (
            <span className="text-gray-400">• {anime.genres.slice(0, 3).join(' • ')}</span>
          )}
        </p>
      </div>


      {/* Tabs list bar */}
      <div id="detail-tabs-section" className="max-w-7xl mx-auto px-4 md:px-8 mt-8">
        <div className="flex gap-6 border-b border-white/5 pb-3 overflow-x-auto hide-scrollbar text-xs md:text-sm font-bold uppercase tracking-wider">
          {['overview', 'episodes', 'seasons', 'comments'].map(tab => (
            <button 
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`pb-3 -mb-[13px] border-b-2 transition-all whitespace-nowrap cursor-pointer ${
                activeTab === tab 
                  ? 'text-primary border-primary font-black drop-shadow-[0_0_10px_rgba(0,229,255,0.4)]' 
                  : 'text-gray-400 border-transparent hover:text-white'
              }`}
            >
              {tab === 'seasons' && seasons.length > 0 ? `seasons (${seasons.length})` : tab}
            </button>
          ))}
        </div>

        {/* Dynamic Tab Body content */}
        <div className="mt-8">
          
          {/* OVERVIEW TAB */}
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              <div className="md:col-span-2 space-y-4">
                <h3 className="text-base md:text-lg font-black text-white flex items-center gap-2">
                  <BookOpen size={18} className="text-primary" />
                  Synopsis
                </h3>
                <p className="text-gray-300 text-xs md:text-sm leading-relaxed whitespace-pre-wrap bg-[#0a0d14]/30 border border-white/5 rounded-xl p-5">
                  {String(anime.description || 'No detailed synopsis available.')
                    .replace(/<br\s*\/?>/gi, '\n')
                    .replace(/<[^>]+>/g, '')
                    .trim()}
                </p>
              </div>
              
              <div className="space-y-4 bg-[#0a0d14]/40 p-6 rounded-2xl border border-white/5 h-fit">
                <h4 className="text-xs font-black text-white uppercase tracking-widest border-b border-white/5 pb-2 mb-2">Details &amp; Credits</h4>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-gray-500 text-[10px] uppercase font-bold tracking-wider">Director</span>
                    <p className="text-xs font-bold text-gray-200">{anime.director || 'N/A'}</p>
                  </div>
                  <div>
                    <span className="text-gray-500 text-[10px] uppercase font-bold tracking-wider">Studio</span>
                    <p className="text-xs font-bold text-gray-200">{(Array.isArray(anime.studios) && anime.studios.length > 0 ? anime.studios.join(', ') : anime.studio) || 'N/A'}</p>
                  </div>
                  <div>
                    <span className="text-gray-500 text-[10px] uppercase font-bold tracking-wider">Format</span>
                    <p className="text-xs font-bold text-primary">{anime.type || anime.format || 'TV Series'}</p>
                  </div>
                  <div>
                    <span className="text-gray-500 text-[10px] uppercase font-bold tracking-wider">Duration</span>
                    <p className="text-xs font-bold text-gray-200">{anime.duration || '24 min'}</p>
                  </div>
                  <div>
                    <span className="text-gray-500 text-[10px] uppercase font-bold tracking-wider">Status</span>
                    <p className="text-xs font-bold text-emerald-400">{anime.status || 'Streaming'}</p>
                  </div>
                  <div>
                    <span className="text-gray-500 text-[10px] uppercase font-bold tracking-wider">Season / Year</span>
                    <p className="text-xs font-bold text-gray-200">{anime.season || anime.released || anime.season_year || anime.year || 'N/A'}</p>
                  </div>
                </div>
                <div>
                  <span className="text-gray-500 text-[10px] uppercase font-bold tracking-wider">Genres</span>
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {anime.genres?.map((g: string) => (
                      <span key={g} className="bg-white/5 border border-white/10 px-2.5 py-1 rounded text-[10px] text-gray-300 font-bold">{g}</span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
          
          {/* EPISODES / MOVIE TAB */}
          {activeTab === 'episodes' && (
            <div className="space-y-4">
              <div className="mb-4">
                <h3 className="text-base md:text-lg font-black text-white flex items-center gap-2">
                  <Film size={18} className="text-primary" />
                  {String(anime.type || anime.format || '').toUpperCase() === 'MOVIE' || anime.categories?.['movies'] || anime.categories?.['movie']
                    ? 'Movie Video Stream'
                    : `Episodes List (${episodes.length})`}
                </h3>
              </div>
              {String(anime.type || anime.format || '').toUpperCase() === 'MOVIE' || anime.categories?.['movies'] || anime.categories?.['movie'] ? (
                <div className="py-6 flex justify-start">
                  {(() => {
                    const watchRoute = buildAnimeWatchRoute(anime, { ep: 1, id: anime.id || id });
                    return (
                      <Link
                        to={watchRoute.to}
                        state={watchRoute.state}
                        className="bg-gradient-to-r from-[#0066ff] to-[#00d2ff] hover:from-[#00d2ff] hover:to-[#0066ff] text-white px-6 py-3 rounded-xl font-black text-xs uppercase tracking-wider transition-all duration-300 shadow-[0_0_15px_rgba(0,210,255,0.4)] flex items-center gap-2"
                      >
                        <Play size={16} className="fill-white" />
                        Watch Full Movie Now
                      </Link>
                    );
                  })()}
                </div>
              ) : episodes.length === 0 ? (
                <div className="py-12 text-center text-gray-500 bg-white/[0.01] rounded-xl border border-white/5 border-dashed">
                  <p className="text-xs">No episodes listed yet for this series.</p>
                </div>
              ) : (
                <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2.5">
                  {episodes.map((ep: any) => {
                    const watchRoute = buildAnimeWatchRoute(anime, { ep: ep.number, id: anime.id || id });
                    const targetTo = ep.slug ? `${watchRoute.to}&slug=${encodeURIComponent(ep.slug)}` : watchRoute.to;
                    return (
                      <Link
                        key={ep.id}
                        to={targetTo}
                        state={watchRoute.state}
                        onMouseEnter={() => prefetchAnime(anime.id, ep.number)}
                        onTouchStart={() => prefetchAnime(anime.id, ep.number)}
                        className="bg-[#0a0d14]/50 border border-white/5 hover:border-primary/50 text-gray-300 hover:text-primary py-2.5 rounded-xl flex items-center justify-center text-xs font-black transition-all hover:scale-105 active:scale-95 shadow-sm"
                      >
                        EP {ep.number}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* SEASONS TAB */}
          {activeTab === 'seasons' && (
            <div className="space-y-4">
              <h3 className="text-base md:text-lg font-black text-white flex items-center gap-2">
                <Layers size={18} className="text-primary" />
                Related Seasons & Entries
              </h3>
              {seasonsLoading ? (
                <div className="relative py-8 flex items-center justify-center">
                  <RealLoaderOverlay variant="inline" size="md" testId="detail-seasons-loader" />
                </div>
              ) : seasons.length === 0 ? (
                <div className="py-12 text-center text-gray-500 bg-white/[0.01] rounded-xl border border-white/5 border-dashed">
                  <p className="text-xs">No additional seasons or sequels found for this title.</p>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                  {seasons.map((s: any) => {
                    const seasonRoute = buildAnimeDetailRoute(s);
                    return (
                    <Link
                      key={s.id}
                      to={seasonRoute.to}
                      state={seasonRoute.state}
                      className="group bg-[#0a0d14]/60 border border-white/10 hover:border-primary/50 rounded-xl overflow-hidden transition-all hover:scale-[1.02] flex flex-col"
                    >
                      <div className="aspect-[2/3] w-full overflow-hidden bg-[#0c1322] relative">
                        <img
                          src={sanitizePosterUrl(s.poster, s.title, s.id)}
                          alt={s.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                        {s.relationType && (
                          <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/80 text-[10px] font-black uppercase text-primary border border-primary/30">
                            {s.relationType}
                          </span>
                        )}
                      </div>
                      <div className="p-2.5 space-y-1">
                        <p className="text-xs font-bold text-white line-clamp-2 group-hover:text-primary transition-colors">{s.title}</p>
                        <p className="text-[10px] text-gray-400">{s.type || s.format || 'TV'}{s.season_year ? ` • ${s.season_year}` : ''}</p>
                      </div>
                    </Link>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* COMMENTS TAB */}
          {activeTab === 'comments' && (
            <div className="max-w-4xl">
              <CommentSystem animeId={anime.id} />
            </div>
          )}

        </div>

        {/* Lower Sections: Watch Order, Recommended Anime, and Credits & Metadata */}
        <AnimeLowerSections
          anime={anime}
          seasons={seasons}
          episodesCount={episodes.length || anime.episodes}
          mode="detail"
        />
      </div>
    </div>
  );
}
