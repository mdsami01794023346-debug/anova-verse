import React, { useEffect, useState, useMemo, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Play, Film, Search as SearchIcon, X } from 'lucide-react';
import animeProvider, { NETWORKS, getNetworkById, syncExternalApiProviders } from '../services/animeProvider';
import { sanitizePosterUrl } from '../lib/api';
import { buildAnimeWatchRoute } from '../lib/animeNavigation';
import { RealLoaderOverlay } from '../components/RealLoaderOverlay';
import {
  fetchAnimeMetadata,
  getCachedMetadata,
  isInvalidImage,
  markImageUrlFailed,
} from '../services/animeMetadataService';

type NetworkFilterTab = 'ALL' | 'MOVIES' | 'SERIES';
type LanguageFilter = 'all' | 'hindi' | 'english' | 'multi' | 'sub';

interface NetworkPosterCardProps {
  item: any;
}

function NetworkPosterCard({ item }: NetworkPosterCardProps) {
  const retryCountRef = useRef(0);
  const numericAnilistId = useMemo(() => {
    const cand = item?.anilistId || item?.al_id || item?.id;
    const str = cand !== undefined && cand !== null ? String(cand).trim() : '';
    return /^\d+$/.test(str) ? str : undefined;
  }, [item?.anilistId, item?.al_id, item?.id]);

  const getDirectPoster = () => {
    const resolved = sanitizePosterUrl(item.poster, item.title, numericAnilistId || item.id);
    if (resolved && !isInvalidImage(resolved)) {
      return resolved;
    }
    const cached = getCachedMetadata(item.title || '', numericAnilistId);
    if (cached?.poster && !isInvalidImage(cached.poster)) {
      return cached.poster;
    }
    return '';
  };

  const [imgSrc, setImgSrc] = useState(getDirectPoster);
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
    retryCountRef.current = 0;
    setPosterExhausted(false);

    const direct = getDirectPoster();
    if (direct && !isInvalidImage(direct)) {
      setImgSrc((prev) => (prev === direct ? prev : direct));
      return;
    }

    setImgSrc('');
    if (!isInView || (!item.title && !numericAnilistId)) return;

    let cancelled = false;
    fetchAnimeMetadata(item.title || '', numericAnilistId)
      .then((meta) => {
        if (cancelled) return;
        if (meta?.poster && !isInvalidImage(meta.poster)) {
          setImgSrc(meta.poster);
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
  }, [item.id, item.poster, item.title, numericAnilistId, isInView]);

  useEffect(() => {
    if (imgSrc && imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0) {
      setImgLoaded(true);
    } else {
      setImgLoaded(false);
    }
  }, [imgSrc]);

  const handleImgError = () => {
    const failedUrl = imgSrc;
    if (failedUrl) {
      markImageUrlFailed(failedUrl);
    }
    retryCountRef.current += 1;
    setImgLoaded(false);
    setImgSrc('');

    if (retryCountRef.current <= 2 && (item.title || numericAnilistId)) {
      fetchAnimeMetadata(item.title || '', numericAnilistId)
        .then((meta) => {
          if (meta?.poster && meta.poster !== failedUrl && !isInvalidImage(meta.poster)) {
            setImgSrc(meta.poster);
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

  const audioBadge = useMemo(() => {
    const hasHindi = item.hindiAvailable === true;
    const hasEng = item.dubAvailable === true;
    if (hasHindi && hasEng) return { label: 'Multi-Audio', tone: 'text-amber-300' };
    if (hasHindi) return { label: 'Hindi', tone: 'text-[#FFC857]' };
    if (hasEng) return { label: 'Eng Dub', tone: 'text-sky-300' };
    return null;
  }, [item.hindiAvailable, item.dubAvailable]);

  const watchRoute = useMemo(
    () => buildAnimeWatchRoute({ ...item, poster: imgSrc || item.poster }),
    [item, imgSrc]
  );

  return (
    <Link
      ref={cardRef}
      to={watchRoute.to}
      state={watchRoute.state}
      className="group block focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00d2ff] rounded-lg sm:rounded-xl touch-manipulation"
    >
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg sm:rounded-xl bg-[#0c1427] border border-white/[0.07] group-hover:border-[#00d2ff]/60 transition-all duration-200">
        {posterExhausted ? (
          <div className="w-full h-full bg-gradient-to-br from-[#0d1b38] to-[#070d1c] flex flex-col items-center justify-center p-2 text-center">
            <Film size={20} className="text-cyan-400/70 mb-1.5" />
            <span className="text-[11px] font-semibold text-zinc-200 line-clamp-3 leading-tight">
              {item.title}
            </span>
          </div>
        ) : (
          <>
            {(!imgLoaded || !imgSrc) && (
              <div className="absolute inset-0 bg-[#0b1326] animate-pulse">
                <RealLoaderOverlay variant="card" size="sm" testId="network-card-loader" />
              </div>
            )}
            {imgSrc && (
              <img
                ref={imgRef}
                src={imgSrc}
                alt={item.title}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onLoad={() => setImgLoaded(true)}
                onError={handleImgError}
                className={`w-full h-full object-cover transition-all duration-300 group-hover:scale-105 ${imgLoaded ? 'opacity-100' : 'opacity-0'}`}
              />
            )}
          </>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent opacity-55 group-hover:opacity-85 transition-opacity pointer-events-none" />

        {/* Subtle Unboxed Bottom Kicker */}
        <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between text-[10px] font-semibold text-zinc-200 pointer-events-none gap-1">
          <span className="truncate">
            {item.type === 'movie' ? 'Movie' : `${item.episodesCount || 12} Ep`}
          </span>
          {audioBadge && (
            <span className={`${audioBadge.tone} shrink-0 font-bold`}>
              {audioBadge.label}
            </span>
          )}
        </div>

        {/* Centered Play Button on Hover / Focus */}
        <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-200 pointer-events-none">
          <div className="w-11 h-11 rounded-full bg-black/55 border-2 border-white/85 flex items-center justify-center backdrop-blur-sm shadow-lg">
            <Play size={18} className="fill-white text-white ml-0.5" />
          </div>
        </div>
      </div>

      <h3 className="mt-1.5 px-0.5 text-xs sm:text-[13px] font-medium text-zinc-100 truncate group-hover:text-[#00d2ff] transition-colors">
        {item.title}
      </h3>
    </Link>
  );
}

export function Network() {
  const { networkId } = useParams<{ networkId?: string }>();
  const activeNetwork = useMemo(() => getNetworkById(networkId || 'crunchyroll'), [networkId]);

  const [activeTab, setActiveTab] = useState<NetworkFilterTab>('ALL');
  const [langFilter, setLangFilter] = useState<LanguageFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [shows, setShows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [providerLabel, setProviderLabel] = useState('AnOvA Live API');

  useEffect(() => {
    setActiveTab('ALL');
    setLangFilter('all');
    setSearchTerm('');
    setPage(1);
  }, [activeNetwork.id]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setPage(1);

    const loadNetworkCatalog = async () => {
      try {
        await syncExternalApiProviders().catch(() => null);
        const res = await animeProvider.fetchByNetwork(activeNetwork.id, activeTab, 1);
        if (!active) return;
        setShows(Array.isArray(res?.items) ? res.items : []);
        setHasMore(Boolean(res?.hasMore));
        if (res?.providerName) {
          setProviderLabel(res.providerName);
        }
      } catch (err) {
        console.error('Failed to load network catalog:', err);
        if (active) {
          setShows([]);
          setHasMore(false);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    loadNetworkCatalog();
    return () => {
      active = false;
    };
  }, [activeNetwork.id, activeTab]);

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const res = await animeProvider.fetchByNetwork(activeNetwork.id, activeTab, nextPage);
      const nextItems = Array.isArray(res?.items) ? res.items : [];
      let addedCount = 0;
      if (nextItems.length > 0) {
        setShows((prev) => {
          const seen = new Set(prev.map((s) => String(s.id).toLowerCase()));
          const merged = [...prev];
          for (const item of nextItems) {
            const key = String(item.id).toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              merged.push(item);
              addedCount += 1;
            }
          }
          return merged;
        });
      }
      setPage(nextPage);
      const upstreamMore = Boolean(res?.hasMore);
      setHasMore(upstreamMore && (addedCount > 0 || nextItems.length > 0));
    } catch (err) {
      console.error('Failed to load more network shows:', err);
      setHasMore(false);
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    document.title = `${activeNetwork.name} - AnOvA`;
    return () => {
      document.title = 'AnOvA';
    };
  }, [activeNetwork.name]);

  const filteredShows = useMemo(() => {
    let list = shows;
    if (langFilter === 'hindi') {
      list = list.filter((s) => s.hindiAvailable === true || /\bhindi\b/i.test(String(s.language || '')));
    } else if (langFilter === 'english') {
      list = list.filter((s) => s.dubAvailable === true || /\benglish\b/i.test(String(s.language || '')));
    } else if (langFilter === 'multi') {
      list = list.filter(
        (s) =>
          (s.hindiAvailable === true && s.dubAvailable === true) ||
          /\bmulti[\s-]*audio\b/i.test(String(s.language || ''))
      );
    } else if (langFilter === 'sub') {
      list = list.filter((s) => s.subAvailable !== false || /\bsub\b/i.test(String(s.language || '')));
    }

    const q = searchTerm.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (s) =>
          String(s.title || '').toLowerCase().includes(q) ||
          (Array.isArray(s.genres) && s.genres.some((g: string) => String(g).toLowerCase().includes(q)))
      );
    }
    return list;
  }, [shows, langFilter, searchTerm]);

  const heroBackdrop = useMemo(() => {
    const featured = shows[0];
    if (!featured) return '';
    return featured.banner || featured.poster || '';
  }, [shows]);

  return (
    <div className="min-h-screen bg-[#0a0a12] pb-20">
      {/* Top Network Banner */}
      <div
        className="relative w-full overflow-hidden border-b border-white/10"
        style={{
          background: `linear-gradient(135deg, ${activeNetwork.gradientFrom}, ${activeNetwork.gradientTo})`,
        }}
      >
        {heroBackdrop && (
          <img
            src={heroBackdrop}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-30 scale-105 blur-[1px] pointer-events-none"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0a0a12] via-[#0a0a12]/65 to-black/45 pointer-events-none" />

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-5 sm:pb-7">
          {/* Back + Quick Network Switcher */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 mb-4">
            <Link
              to="/home"
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-medium text-zinc-300 hover:text-white transition-colors min-h-[38px] whitespace-nowrap shrink-0 self-start"
            >
              <ArrowLeft size={16} />
              <span>Home</span>
            </Link>

            <div className="flex items-center gap-4 overflow-x-auto scrollbar-none py-1">
              {NETWORKS.map((net) => {
                const isSelected = net.id === activeNetwork.id;
                return (
                  <Link
                    key={net.id}
                    to={`/network/${net.slug}`}
                    className={`relative pb-1 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      isSelected ? 'text-[#00d2ff]' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    {net.name}
                    {isSelected && (
                      <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#00d2ff] rounded-full" />
                    )}
                  </Link>
                );
              })}
            </div>
          </div>

          <h1 className="text-2xl sm:text-4xl font-black text-white tracking-tight">
            {activeNetwork.name}
          </h1>
          <p className="text-xs sm:text-sm text-zinc-300 mt-1.5 max-w-2xl">
            {activeNetwork.tagline}
          </p>
        </div>
      </div>

      {/* Filter Tabs (ALL / MOVIES / SERIES) + Search & Language Filter */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-white/10 mb-5 pb-2 md:pb-0">
          <div className="flex items-center justify-between md:justify-start gap-6 sm:gap-8">
            <div className="flex items-center gap-6 sm:gap-8" role="tablist" aria-label="Filter network catalog">
              {(['ALL', 'MOVIES', 'SERIES'] as NetworkFilterTab[]).map((tab) => {
                const isActive = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab)}
                    className={`relative min-h-[44px] px-1 text-xs sm:text-sm font-bold tracking-wider uppercase whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      isActive ? 'text-white' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {tab}
                    {isActive && (
                      <span className="absolute bottom-0 left-0 right-0 h-[3px] bg-[#00d2ff] rounded-full shadow-[0_0_8px_rgba(0,210,255,0.65)]" />
                    )}
                  </button>
                );
              })}
            </div>

            {!loading && (
              <span className="md:hidden text-[11px] text-zinc-400 whitespace-nowrap shrink-0">
                {filteredShows.length} titles
              </span>
            )}
          </div>

          {/* Search + Language Filter Controls */}
          <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap pb-1 md:py-2">
            <div className="relative flex-1 sm:w-52">
              <SearchIcon size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={`Filter in ${activeNetwork.name}...`}
                className="w-full min-h-[38px] bg-[#0d1630] border border-white/10 focus:border-[#00d2ff]/70 rounded-xl pl-8 pr-8 text-xs text-white placeholder-zinc-500 focus:outline-none transition-colors"
              />
              {searchTerm && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X size={13} />
                </button>
              )}
            </div>

            <select
              aria-label="Filter by audio language"
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value as LanguageFilter)}
              className="min-h-[38px] bg-[#0d1630] border border-white/10 focus:border-[#00d2ff]/70 rounded-xl px-3 text-xs font-medium text-zinc-200 focus:outline-none cursor-pointer"
            >
              <option value="all">All Audio</option>
              <option value="multi">Multi-Audio</option>
              <option value="hindi">Hindi Dub</option>
              <option value="english">English Dub</option>
              <option value="sub">Japanese Sub</option>
            </select>

            {!loading && (
              <span className="hidden md:inline text-xs text-zinc-400 whitespace-nowrap shrink-0 pl-1">
                {filteredShows.length} {filteredShows.length === 1 ? 'title' : 'titles'} · {providerLabel}
              </span>
            )}
          </div>
        </div>

        {/* Responsive Poster Grid (3 columns on mobile, scaling up on wider screens) */}
        {loading ? (
          <div className="relative min-h-[45vh] flex items-center justify-center">
            <RealLoaderOverlay variant="inline" size="lg" testId="network-grid-loader" />
          </div>
        ) : filteredShows.length === 0 ? (
          <div className="py-16 text-center border border-white/10 rounded-2xl bg-[#0c1427]/50">
            <p className="text-sm sm:text-base font-semibold text-white">
              No matching {activeTab === 'MOVIES' ? 'movies' : activeTab === 'SERIES' ? 'series' : 'titles'} found on {activeNetwork.name}.
            </p>
            {(activeTab !== 'ALL' || langFilter !== 'all' || searchTerm) && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('ALL');
                  setLangFilter('all');
                  setSearchTerm('');
                }}
                className="mt-4 px-4 py-2 rounded-xl bg-[#00d2ff] text-[#050812] text-xs font-bold uppercase tracking-wider cursor-pointer hover:brightness-110"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5 sm:gap-4">
              {filteredShows.map((item) => (
                <NetworkPosterCard key={`${activeNetwork.id}-${item.id}`} item={item} />
              ))}
            </div>

            {hasMore && !searchTerm && (
              <div className="mt-8 flex justify-center">
                <button
                  type="button"
                  onClick={handleLoadMore}
                  disabled={loadingMore}
                  className="px-6 py-3 rounded-xl bg-[#0d1630] hover:bg-[#132044] border border-[#00d2ff]/40 text-xs sm:text-sm font-bold text-[#00d2ff] uppercase tracking-wider transition-all cursor-pointer disabled:opacity-60"
                >
                  {loadingMore ? 'Loading More...' : 'Load More Shows'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default Network;
