import React, { useState, useEffect, useRef, useMemo } from "react";
import { Play, Info, Star, ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { Anime } from "../types";
import { startTopLoading } from "../lib/topLoadingManager";
import { prefetchEpisodeStream } from "../lib/playerPreloader";
import { fetchAnimeMetadata, isInvalidImage, markImageUrlFailed } from "../services/animeMetadataService";
import { buildAnimeDetailRoute, buildAnimeWatchRoute } from "../lib/animeNavigation";

interface HeroBannerProps {
  displayAnimes?: Anime[];
  trending?: Anime[];
  spotlight?: Anime[];
}

const DEFAULT_SPOTLIGHT_ANIMES: Anime[] = [
  {
    id: "151807",
    title: "Solo Leveling",
    poster: "",
    banner: "",
    description: "In a world where hunters must battle deadly monsters to protect humanity, Sung Jinwoo awakens with a rare ability to level up without limits.",
    rating: "8.3",
    type: "TV Series",
    status: "Completed",
    released: "2024",
    language: "Sub / English Dub / Hindi Dub",
    genres: ["Action", "Fantasy", "Adventure"],
  },
  {
    id: "145064",
    title: "Jujutsu Kaisen Season 2",
    poster: "",
    banner: "",
    description: "The past comes to light as Satoru Gojo and Suguru Geto take on a fateful mission before the catastrophic Shibuya Incident unfolds.",
    rating: "8.7",
    type: "TV Series",
    status: "Completed",
    released: "2023",
    language: "Sub / English Dub / Hindi Dub",
    genres: ["Action", "Supernatural", "Shounen"],
  },
  {
    id: "154587",
    title: "Frieren: Beyond Journey's End",
    poster: "",
    banner: "",
    description: "After defeating the Demon King, elf mage Frieren embarks on a poignant journey to understand humanity and honor her fallen companions.",
    rating: "9.1",
    type: "TV Series",
    status: "Completed",
    released: "2023",
    language: "Sub / English Dub",
    genres: ["Adventure", "Drama", "Fantasy"],
  },
];

function cleanAnimeTitleForDisplay(title: string | undefined): string {
  if (!title) return "Featured Anime";
  return title
    .replace(/^AniWatch - Watch /i, "")
    .replace(/^AniWatch - /i, "")
    .replace(/^Watch /i, "")
    .replace(/ HD Free$/i, "")
    .replace(/ Online Free$/i, "")
    .replace(/ Free$/i, "")
    .replace(/ Stream Online$/i, "")
    .replace(/ Dub Online HD$/i, "")
    .trim();
}

function cleanDescriptionText(desc: string | undefined): string {
  if (!desc || typeof desc !== "string") return "";
  return desc.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function resolveSlideMedia(item: Anime, recovered?: { banner?: string; poster?: string }) {
  const isCleanUrl = (u?: string) =>
    Boolean(u && (u.startsWith("http") || u.startsWith("/")) && !isInvalidImage(u));

  const rawBanner = recovered?.banner || item.banner;
  const rawPoster = recovered?.poster || item.poster;

  const validBanner = isCleanUrl(rawBanner) && rawBanner !== rawPoster ? rawBanner : "";
  const validPoster = isCleanUrl(rawPoster) ? rawPoster : "";

  const hasLandscapeBanner = Boolean(validBanner);
  const primaryImage = validBanner || validPoster || "";
  const posterImage = validPoster || validBanner || "";

  return {
    primaryImage,
    posterImage,
    hasLandscapeBanner,
  };
}

function preloadImage(url: string) {
  if (!url) return;
  const img = new Image();
  img.src = url;
}

export const HeroBanner: React.FC<HeroBannerProps> = ({ displayAnimes, trending, spotlight }) => {
  const [current, setCurrent] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [brokenSlides, setBrokenSlides] = useState<Record<number, number>>({});
  const [recoveredMedia, setRecoveredMedia] = useState<Record<string, { banner?: string; poster?: string }>>({});
  const touchStartXRef = useRef<number | null>(null);

  const animes = useMemo(() => {
    const rawList =
      displayAnimes && displayAnimes.length > 0
        ? displayAnimes
        : trending && trending.length > 0
        ? trending
        : spotlight && spotlight.length > 0
        ? spotlight
        : DEFAULT_SPOTLIGHT_ANIMES;

    return rawList.slice(0, 7);
  }, [displayAnimes, trending, spotlight]);

  useEffect(() => {
    if (current >= animes.length && animes.length > 0) {
      setCurrent(0);
    }
  }, [animes.length, current]);

  useEffect(() => {
    if (animes.length <= 1 || isPaused) return;
    const interval = setInterval(() => {
      setCurrent((c) => (c + 1) % animes.length);
    }, 6500);
    return () => clearInterval(interval);
  }, [animes.length, isPaused]);

  // Recover artwork via live metadata if active slide has missing/broken poster or banner
  useEffect(() => {
    const active = animes[current];
    if (!active) return;
    const key = String(active.id || active.title || current);
    const media = resolveSlideMedia(active, recoveredMedia[key]);
    if (!media.primaryImage || (brokenSlides[current] || 0) >= 2) {
      const numericId = /^\d+$/.test(String((active as any).anilistId || active.id || ""))
        ? String((active as any).anilistId || active.id)
        : undefined;
      fetchAnimeMetadata(active.title || "", numericId).then((meta) => {
        if (!meta) return;
        setRecoveredMedia((prev) => ({
          ...prev,
          [key]: { banner: meta.banner, poster: meta.poster },
        }));
      }).catch(() => {});
    }
  }, [animes, current, brokenSlides, recoveredMedia]);

  const goPrev = () => {
    if (animes.length <= 1) return;
    setCurrent((c) => (c - 1 + animes.length) % animes.length);
  };

  const goNext = () => {
    if (animes.length <= 1) return;
    setCurrent((c) => (c + 1) % animes.length);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches && e.touches[0]) {
      touchStartXRef.current = e.touches[0].clientX;
      setIsPaused(true);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    setIsPaused(false);
    if (touchStartXRef.current === null || !e.changedTouches?.[0]) return;
    const diff = e.changedTouches[0].clientX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (Math.abs(diff) > 45) {
      if (diff < 0) goNext();
      else goPrev();
    }
  };

  const anime = animes[current] || animes[0] || DEFAULT_SPOTLIGHT_ANIMES[0];

  const displayTitle = (() => {
    const clean = cleanAnimeTitleForDisplay(anime.title);
    if (/^\d+$/.test(clean) || /^custom-\d+$/i.test(String(anime.title || ""))) {
      return "Anime Title #" + String(anime.id || anime.title).replace(/^custom-/i, "");
    }
    return clean;
  })();

  const numericRating = Number(anime.rating);
  const ratingLabel = Number.isFinite(numericRating) && numericRating > 0 ? numericRating.toFixed(1) : null;
  const yearLabel = anime.released || anime.year || anime.season_year || "";
  const mediaTypeLabel = anime.type || anime.format || "TV Series";
  const langLabel = (() => {
    if (anime.language && typeof anime.language === "string" && anime.language.trim()) {
      return anime.language.trim();
    }
    const parts: string[] = [];
    if (anime.subAvailable !== false) parts.push("Sub");
    if (anime.dubAvailable === true) parts.push("English Dub");
    if (anime.hindiAvailable === true) parts.push("Hindi Dub");
    if ((anime as any).koreanAvailable === true) parts.push("Korean Dub");
    return parts.length > 0 ? parts.join(" · ") : "Sub";
  })();
  const synopsis =
    cleanDescriptionText(anime.description || anime.synopsis) ||
    "Stream full episodes across Sub, English Dub, and Hindi Dub with instant server switching.";

  return (
    <section
      aria-label="Featured Anime Spotlight"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="group relative w-full min-h-[400px] sm:min-h-[450px] md:min-h-[500px] lg:min-h-[540px] max-h-[600px] overflow-hidden border-b border-blue-500/20 bg-[#060a14] select-none"
    >
      {/* Background Banner Slides */}
      {animes.map((item, idx) => {
        const isActive = idx === current;
        const slideKey = String(item.id || item.title || idx);
        const media = resolveSlideMedia(item, recoveredMedia[slideKey]);
        const failStage = brokenSlides[idx] || 0;
        const resolvedSrc =
          failStage === 0
            ? media.primaryImage
            : failStage === 1
            ? media.posterImage
            : "";

        return (
          <div
            key={`${item.id || "slide"}-${idx}`}
            aria-hidden={!isActive}
            className="absolute inset-0 transition-opacity duration-700 ease-in-out bg-[#060a14]"
            style={{
              opacity: isActive ? 1 : 0,
              zIndex: isActive ? 1 : 0,
              pointerEvents: isActive ? "auto" : "none",
            }}
          >
            {resolvedSrc ? (
              media.hasLandscapeBanner ? (
                <img
                  src={resolvedSrc}
                  alt={cleanAnimeTitleForDisplay(item.title)}
                  referrerPolicy="no-referrer"
                  onError={() => {
                    markImageUrlFailed(resolvedSrc);
                    setBrokenSlides((prev) => ({
                      ...prev,
                      [idx]: Math.min(2, (prev[idx] || 0) + 1),
                    }));
                  }}
                  className="w-full h-full object-cover object-[center_22%] transition-transform duration-[7000ms] ease-out bg-[#060a14]"
                  style={{ transform: isActive ? "scale(1.03)" : "scale(1)" }}
                />
              ) : (
                /* Atmospheric wide framing when only portrait poster is available */
                <div className="relative w-full h-full bg-[#060a14]">
                  <img
                    src={resolvedSrc}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover blur-2xl scale-110 opacity-45"
                  />
                  <div className="absolute right-6 sm:right-12 lg:right-24 top-6 bottom-12 aspect-[2/3] rounded-2xl overflow-hidden border border-white/15 shadow-2xl hidden xs:block">
                    <img
                      src={resolvedSrc}
                      alt={cleanAnimeTitleForDisplay(item.title)}
                      referrerPolicy="no-referrer"
                      onError={() => {
                        markImageUrlFailed(resolvedSrc);
                        setBrokenSlides((prev) => ({
                          ...prev,
                          [idx]: Math.min(2, (prev[idx] || 0) + 1),
                        }));
                      }}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              )
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-[#0d1b38] via-[#070d1c] to-[#050812]" />
            )}

            {/* Layered directional scrims for guaranteed legibility */}
            <div className="absolute inset-0 bg-gradient-to-t from-[#0a0a12] via-[#0a0a12]/55 via-45% to-black/25 pointer-events-none" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#0a0a12]/95 via-[#0a0a12]/60 via-55% to-transparent pointer-events-none" />
          </div>
        );
      })}

      {/* Prev / Next Navigation Controls (Desktop Hover + Touch Accessible) */}
      {animes.length > 1 && (
        <>
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous spotlight anime"
            className="hidden sm:flex absolute left-3 md:left-5 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-[#060a14]/70 hover:bg-[#0d1630] border border-white/15 hover:border-[#00d2ff]/60 text-white items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all backdrop-blur-md cursor-pointer"
          >
            <ChevronLeft size={20} />
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label="Next spotlight anime"
            className="hidden sm:flex absolute right-3 md:right-5 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-[#060a14]/70 hover:bg-[#0d1630] border border-white/15 hover:border-[#00d2ff]/60 text-white items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all backdrop-blur-md cursor-pointer"
          >
            <ChevronRight size={20} />
          </button>
        </>
      )}

      {/* Slide Content */}
      <div className="relative z-10 max-w-7xl mx-auto h-full min-h-[400px] sm:min-h-[450px] md:min-h-[500px] lg:min-h-[540px] px-4 sm:px-6 lg:px-8 flex flex-col justify-end pb-12 sm:pb-12 pt-16">
        <div className="max-w-xl lg:max-w-2xl space-y-2.5 sm:space-y-3">
          {/* Clean Unboxed Kicker Line */}
          <div className="flex flex-wrap items-center gap-2.5 text-xs sm:text-sm font-semibold">
            <span className="text-[#00d2ff] uppercase tracking-wider">
              Spotlight #{current + 1}
            </span>
            {ratingLabel && (
              <>
                <span className="text-zinc-500">·</span>
                <span className="inline-flex items-center gap-1 text-[#FFC857] font-bold">
                  <Star size={13} className="fill-[#FFC857] text-[#FFC857]" />
                  {ratingLabel}
                </span>
              </>
            )}
            {anime.status && (
              <>
                <span className="text-zinc-500">·</span>
                <span className="text-zinc-300 font-medium">{anime.status}</span>
              </>
            )}
          </div>

          {/* Display Title */}
          <h1 className="text-2xl sm:text-3xl md:text-4xl lg:text-[42px] font-black text-white leading-[1.12] tracking-tight line-clamp-2 drop-shadow-[0_3px_14px_rgba(0,0,0,0.9)]">
            {displayTitle}
          </h1>

          {/* Concise Unboxed Metadata Row */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs sm:text-sm text-zinc-200 font-medium">
            <span className="text-white font-semibold uppercase tracking-wide">
              {mediaTypeLabel}
            </span>
            {yearLabel && (
              <>
                <span className="text-zinc-500">·</span>
                <span className="text-zinc-300">{yearLabel}</span>
              </>
            )}
            <span className="text-zinc-500">·</span>
            <span className="text-cyan-300 font-semibold">{langLabel}</span>
          </div>

          {/* Synopsis */}
          <p className="text-zinc-300 max-w-xl text-xs sm:text-sm leading-relaxed line-clamp-2">
            {synopsis}
          </p>

          {/* Primary & Secondary Action Buttons */}
          {(() => {
            const watchRoute = buildAnimeWatchRoute(anime);
            const detailRoute = buildAnimeDetailRoute(anime);
            return (
          <div className="flex flex-wrap items-center gap-3 pt-1.5">
            <Link
              to={watchRoute.to}
              state={watchRoute.state}
              onMouseEnter={() => prefetchEpisodeStream(anime.id)}
              onTouchStart={() => prefetchEpisodeStream(anime.id)}
              onClick={() => {
                startTopLoading("anime_" + anime.id);
                if (anime.poster) preloadImage(anime.poster);
              }}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 sm:px-6 rounded-xl btn-primary font-bold text-xs sm:text-sm text-white whitespace-nowrap shrink-0 shadow-[0_4px_18px_rgba(0,210,255,0.4)] hover:shadow-[0_6px_24px_rgba(0,210,255,0.6)] active:scale-95 transition-all"
            >
              <Play fill="white" size={15} />
              <span>Watch Now</span>
            </Link>
            <Link
              to={detailRoute.to}
              state={detailRoute.state}
              onMouseEnter={() => prefetchEpisodeStream(anime.id)}
              onTouchStart={() => prefetchEpisodeStream(anime.id)}
              onClick={() => {
                startTopLoading("anime_" + anime.id);
                if (anime.poster) preloadImage(anime.poster);
              }}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 sm:px-5 rounded-xl bg-[#0d1630]/85 hover:bg-[#132046] text-zinc-100 hover:text-white font-semibold text-xs sm:text-sm whitespace-nowrap shrink-0 border border-white/15 hover:border-[#00d2ff]/60 backdrop-blur-md active:scale-95 transition-all"
            >
              <Info size={15} className="text-[#00d2ff]" />
              <span>Details</span>
            </Link>
          </div>
            );
          })()}
        </div>
      </div>

      {/* Accessible Slide Dots (Positioned cleanly below/right without crowding buttons) */}
      {animes.length > 1 && (
        <div className="absolute bottom-2.5 sm:bottom-4 left-4 right-4 sm:left-auto sm:right-8 flex items-center justify-center sm:justify-end gap-1 z-20">
          {animes.map((_, idx) => {
            const isCurrent = idx === current;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => setCurrent(idx)}
                aria-label={`Go to spotlight slide ${idx + 1}`}
                aria-current={isCurrent ? "true" : undefined}
                className="min-w-[26px] min-h-[30px] flex items-center justify-center cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00d2ff] rounded-md"
              >
                <span
                  className={`h-1.5 rounded-full transition-all duration-300 ${
                    isCurrent
                      ? "w-6 bg-gradient-to-r from-[#0066ff] to-[#00d2ff] shadow-[0_0_10px_#00d2ff]"
                      : "w-1.5 bg-white/35 hover:bg-white/65"
                  }`}
                />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default HeroBanner;
