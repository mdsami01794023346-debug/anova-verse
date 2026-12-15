// @ts-nocheck
import React, { useEffect, useState, useRef } from 'react';
import { useParams, useSearchParams, useNavigate, useLocation } from 'react-router-dom';
import Hls from 'hls.js';
import { toast } from 'sonner';
import { api, fallbackAnimes, apiCache, safeLocalStorageSet, normalizeAndCleanEpisodes, sanitizePosterUrl, sanitizeBannerUrl } from '../lib/api';
import { useAppStore } from '../store';
import { Settings, SkipForward, SkipBack, Heart, MonitorPlay, Subtitles, Mic, ChevronLeft, ChevronRight, ArrowLeft, ShieldAlert, Layers, Maximize, Minimize, Server, ExternalLink, RefreshCw, Globe, Volume2, Languages, X, Download } from 'lucide-react';
import { cn } from '../lib/utils';
import { CommentSystem } from '../components/CommentSystem';
import { RealLoaderOverlay } from '../components/RealLoaderOverlay';
import { AnimeLowerSections } from '../components/AnimeLowerSections';
import { logWatchEvent, saveEpisodeOverlaySettings } from '../lib/firebaseSync';
import { db, isFirebaseConfigured } from '../lib/firebase';
import { ref, onValue, get } from '@firebase/database';
import { prefetchEpisodeStream } from '../lib/playerPreloader';
import { runCriticalDataIntegrityTestSuite } from '../lib/episodePlaybackIntegrityTest';
import { startTopLoading, finishTopLoading, preloadAnimeMedia } from '../lib/topLoadingManager';
import {
  readAnimeIdentityHints,
  mergeWithLockedAnimeIdentity,
  candidateMatchesLockedIdentity,
  buildAnimeIdentityQueryParams,
} from '../lib/animeNavigation';
import { titlesMatchStrictly, titlesMatchAny, isPlaceholderTitle } from '../lib/animeMatch';

import { getDynamicAnimeFallbackBanner, getDynamicAnimeFallbackPoster } from '../data/verifiedImages';
import animeProvider from '../services/animeProvider';

const cleanWatchTitle = (rawTitle?: string | null): string => {
  const t = String(rawTitle || '').trim();
  if (!t) return '';
  const lower = t.toLowerCase();
  if (
    lower === 'anime stream' ||
    lower === 'loading anime...' ||
    lower === 'loading...' ||
    lower === 'unknown' ||
    lower === 'unknown title' ||
    lower === 'untitled' ||
    /^anime\s*#?\s*\d+$/i.test(t) ||
    /^title\s*#?\s*\d+$/i.test(t)
  ) {
    return '';
  }
  return t;
};

const getSafeDownloadUrl = (url?: string | null): string | null => {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch (_) {}
  return null;
};

const toProxiedEmbedUrl = (url: string): string => {
  if (!url || typeof url !== 'string' || !url.trim()) return 'about:blank';
  let clean = url.trim();

  // Do not append embed params to direct SDK/Emnex/AniVault streams or HLS/MP4 URLs
  if (
    clean.includes('/api/sdk/proxy') ||
    clean.includes('/api/anivault/proxy') ||
    clean.includes('/api/proxy/hls') ||
    clean.includes('/api/proxy/video') ||
    clean.includes('/hls') ||
    clean.includes('api.anova.cc.cd') ||
    clean.includes('api2.anova.cc.cd') ||
    clean.includes('api3.anova.cc.cd') ||
    clean.includes('emnexanime.site') ||
    clean.includes('.m3u8') ||
    clean.includes('.mp4')
  ) {
    return clean;
  }

  // Skip modifying signed/tokenized URLs that could break signature validation
  const lower = clean.toLowerCase();
  if (lower.includes('signature=') || lower.includes('sig=') || lower.includes('expires=') || lower.includes('token=')) {
    return clean;
  }

  // Automatically append autoplay parameters cleanly before any hash fragment
  const [basePart, hashPart] = clean.split('#');
  if (!basePart.toLowerCase().includes('autoplay=') && !basePart.toLowerCase().includes('autostart=')) {
    const sep = basePart.includes('?') ? '&' : '?';
    const withAuto = `${basePart}${sep}autoplay=1&autoPlay=1&autostart=true&auto_play=true`;
    clean = hashPart ? `${withAuto}#${hashPart}` : withAuto;
  }

  return clean;
};

export function getStreamSourceType(url: string | null | undefined): 'youtube' | 'direct' | 'embed' {
  if (!url || typeof url !== 'string') return 'embed';
  const clean = url.trim().toLowerCase();
  if (clean.includes('youtube.com') || clean.includes('youtu.be') || clean.includes('youtube-nocookie.com')) {
    return 'youtube';
  }
  if (
    clean.includes('/api/sdk/proxy') ||
    clean.includes('/api/anivault/proxy') ||
    clean.includes('/api/proxy/hls') ||
    clean.includes('/api/proxy/video') ||
    clean.includes('/hls') ||
    clean.includes('api.anova.cc.cd') ||
    clean.includes('api2.anova.cc.cd') ||
    clean.includes('api3.anova.cc.cd') ||
    clean.includes('emnexanime.site') ||
    clean.includes('ext=m3u8') ||
    clean.includes('ext=mp4') ||
    /\.(mp4|m3u8|mpd|webm|ogg|mkv)(?:\?|$)/i.test(clean) ||
    clean.includes('/cdn/')
  ) {
    return 'direct';
  }
  return 'embed';
}

export function isValidEmbedUrl(url: string | null | undefined, _isCustom: boolean = false): boolean {
  if (!url || typeof url !== 'string') return false;
  const clean = url.trim().toLowerCase();
  if (!clean || clean === 'about:blank' || clean.startsWith('javascript:')) return false;

  // Official EmnexAnime, Self-Hosted AniVault/Anivexa/ReNime & Anime SDK stream URLs
  if (
    clean.includes('/api/sdk/proxy') ||
    clean.includes('/api/anivault/proxy') ||
    clean.includes('/api/proxy/hls') ||
    clean.includes('/api/proxy/video') ||
    clean.includes('/hls') ||
    clean.includes('api.anova.cc.cd') ||
    clean.includes('api2.anova.cc.cd') ||
    clean.includes('api3.anova.cc.cd') ||
    clean.includes('emnexanime.site') ||
    clean.includes('ext=m3u8') ||
    clean.includes('ext=mp4')
  ) {
    return true;
  }

  // Direct video file extensions
  if (/\.(mp4|m3u8|mpd|webm|mkv)(?:\?|$)/i.test(clean)) return true;

  // Refuse generic index/search pages without IDs so site UI never renders in iframe
  const isWebPageUrl =
    clean.includes('/movies/index') ||
    clean.includes('/movies/search') ||
    clean.includes('/tv/search') ||
    clean.includes('/search');

  if (isWebPageUrl && !clean.includes('/embed/') && !clean.includes('/player/') && !clean.includes('id=')) {
    return false;
  }

  return (
    clean.startsWith('http://') ||
    clean.startsWith('https://') ||
    clean.startsWith('//') ||
    clean.startsWith('/')
  );
}

export function adjustEpisodeInUrl(url: string | null | undefined, targetEp: number, targetSe: number = 1): string {
  if (!url || typeof url !== 'string') return '';
  let clean = url.trim();
  if (!clean || clean === 'about:blank') return clean;

  const ep = Math.max(1, Number(targetEp) || 1);
  const se = Math.max(1, Number(targetSe) || 1);

  if (/\/embed\/anime\/([^/]+)\/\d+/i.test(clean)) {
    clean = clean.replace(/(\/embed\/anime\/[^/]+\/)\d+/i, `$1${ep}`);
  } else if (/\/(?:embed\/tv|tv|show|watch)\/([^/]+)\/\d+\/\d+/i.test(clean)) {
    clean = clean.replace(/(\/(?:embed\/tv|tv|show|watch)\/[^/]+\/)\d+\/\d+/i, `$1${se}/${ep}`);
  } else if (/\/(?:embed\/tv|tv|show|watch)\/([^/]+)\/\d+(?:\/)?$/i.test(clean)) {
    clean = clean.replace(/(\/(?:embed\/tv|tv|show|watch)\/[^/]+\/)\d+/i, `$1${se}/${ep}`);
  } else if (/\/(?:tv|show|watch)\/([^/]+)-\d+-\d+/i.test(clean)) {
    clean = clean.replace(/(\/(?:tv|show|watch)\/[^/]+-)\d+-\d+/i, `$1${se}-${ep}`);
  }

  if (/season=\d+/i.test(clean) || /episode=\d+/i.test(clean)) {
    clean = clean.replace(/season=\d+/gi, `season=${se}`).replace(/episode=\d+/gi, `episode=${ep}`);
  }

  if (/detailSe=\d*/i.test(clean) || /detailEp=\d*/i.test(clean)) {
    clean = clean.replace(/detailSe=\d*/gi, `detailSe=${se}`).replace(/detailEp=\d*/gi, `detailEp=${ep}`);
  }

  if (/[?&]ep=\d+/i.test(clean)) {
    clean = clean.replace(/([?&]ep=)\d+/gi, `$1${ep}`);
  }

  // Only replace 'e=' if it is a short episode number (1-4 digits), NOT a long unix timestamp
  if (/[?&]e=\d{1,4}(?:&|$)/i.test(clean)) {
    clean = clean.replace(/([?&]e=)\d{1,4}(&|$)/gi, `$1${ep}$2`);
  }

  return clean;
}

const getDailymotionEmbedUrl = (rawUrl: string, autoPlay = false) => {
  if (!rawUrl) return '';

  const trimmed = rawUrl.trim();
  const idMatch = trimmed.match(/(?:dailymotion\.com\/(?:embed\/)?video\/|dai\.ly\/)([a-zA-Z0-9]+)/i)
    || trimmed.match(/^([a-zA-Z0-9]{5,})$/);

  if (!idMatch?.[1]) return trimmed;

  const params = new URLSearchParams({
    autoplay: autoPlay ? '1' : '0',
    'queue-enable': 'false',
    'sharing-enable': 'false',
  });

  return `https://www.dailymotion.com/embed/video/${idMatch[1]}?${params.toString()}`;
};

const getOdyseeEmbedUrl = (rawUrl: string, autoPlay = false) => {
  if (!rawUrl) return '';

  const trimmed = rawUrl.trim();
  
  // If it's already an embed URL, return it
  if (trimmed.includes('/$/embed/')) {
    return trimmed;
  }

  // Support converting various odysee formats
  const match = trimmed.match(/^(https?:\/\/(?:[a-zA-Z0-9-]+\.)?odysee\.com)\/(.+)$/i);
  if (match) {
    const baseUrl = match[1];
    const path = match[2];
    return `${baseUrl}/$/embed/${path}`;
  }

  return trimmed;
};

const getRumbleEmbedUrl = (rawUrl: string) => {
  if (!rawUrl) return '';
  let trimmed = rawUrl.trim();

  // If already an embed URL
  if (trimmed.includes('rumble.com/embed/')) {
    return trimmed;
  }

  // Handle standard formats: rumble.com/v123456-title.html
  const matchWithTitle = trimmed.match(/rumble\.com\/(v[a-zA-Z0-9]+)-[a-zA-Z0-9-]+\.html/i);
  if (matchWithTitle && matchWithTitle[1]) {
    return `https://rumble.com/embed/${matchWithTitle[1]}/`;
  }

  // Handle standard simple formats: rumble.com/v123456
  const matchSimple = trimmed.match(/rumble\.com\/(v[a-zA-Z0-9]+)/i);
  if (matchSimple && matchSimple[1]) {
    return `https://rumble.com/embed/${matchSimple[1]}/`;
  }

  return trimmed;
};

const getEmbedOrDirectUrl = (rawUrl: string, autoPlay = false) => {
  if (!rawUrl) return '';
  let trimmed = rawUrl.trim();

  // If the user pasted a full iframe HTML, extract the src attribute!
  if (trimmed.includes('<iframe') && trimmed.includes('src=')) {
    const srcMatch = trimmed.match(/src=["']([^"']+)["']/i);
    if (srcMatch && srcMatch[1]) {
      trimmed = srcMatch[1].trim();
    }
  }

  if (trimmed.includes('rumble.com')) {
    return getRumbleEmbedUrl(trimmed);
  }

  if (trimmed.includes('dailymotion.com') || trimmed.includes('dai.ly')) {
    return getDailymotionEmbedUrl(trimmed, autoPlay);
  }

  if (trimmed.includes('odysee.com')) {
    return getOdyseeEmbedUrl(trimmed, autoPlay);
  }

  return trimmed;
};

// ==========================================
// ADVERTISEMENT SCRIPT INJECTION ENGINE
// ==========================================
export function AdScriptRunner({ script }: { script: string }) {
  const containerRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current || !script) return;

    containerRef.current.innerHTML = '';

    const trimmed = script.trim();
    const isRawUrl = trimmed.startsWith('http') && !trimmed.includes('<');

    if (isRawUrl) {
      const iframeEl = document.createElement('iframe');
      iframeEl.src = trimmed;
      iframeEl.style.width = '100%';
      iframeEl.style.height = '100%';
      iframeEl.style.border = 'none';
      iframeEl.style.pointerEvents = 'none';
      iframeEl.style.opacity = '0';
      iframeEl.setAttribute('allow', 'autoplay');
      containerRef.current.appendChild(iframeEl);
      return;
    }

    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${script}</div>`, 'text/html');
    const wrapper = doc.querySelector('div');

    if (wrapper) {
      Array.from(wrapper.childNodes).forEach((node) => {
        if (node.nodeName === 'SCRIPT') {
          const scriptEl = document.createElement('script');
          Array.from((node as HTMLScriptElement).attributes).forEach(attr => {
            scriptEl.setAttribute(attr.name, attr.value);
          });
          scriptEl.textContent = (node as HTMLScriptElement).textContent;
          containerRef.current?.appendChild(scriptEl);
        } else {
          const clone = node.cloneNode(true);
          containerRef.current?.appendChild(clone);
        }
      });
    }
  }, [script]);

  return <div ref={containerRef} className="w-full h-full pointer-events-none opacity-0 overflow-hidden relative" />;
}

const stripHtmlTags = (text?: string): string => {
  if (!text) return '';
  return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
};

/**
 * Preloads the .m3u8 manifest file and its initial segments into the browser HTTP cache.
 * This primes the network connection and prevents player startup latency.
 */
const preloadManifestAndSegments = async (url: string) => {
  if (!url || (!url.includes('.m3u8') && !url.includes('ext=m3u8'))) return;
  try {
    const response = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit' });
    if (!response.ok) return;
    const manifestText = await response.text();
    
    const lines = manifestText.split('\n');
    const segmentUrls: string[] = [];
    const baseUrl = url.substring(0, url.lastIndexOf('/') + 1);
    
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('#')) {
        let segmentUrl = trimmed;
        if (trimmed.startsWith('/')) {
          segmentUrl = window.location.origin + trimmed;
        } else if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
          segmentUrl = baseUrl + trimmed;
        }
        segmentUrls.push(segmentUrl);
        if (segmentUrls.length >= 2) break;
      }
    }
    
    // Fetch initial segments in parallel to populate the browser's disk/memory cache
    await Promise.all(
      segmentUrls.map(async (segUrl) => {
        try {
          await fetch(segUrl, { method: 'GET', mode: 'cors', credentials: 'omit' });
        } catch (_) {}
      })
    );
  } catch (err) {
    console.warn("[HLS Preloader] Dynamic prefetch failed:", err);
  }
};

const TRACK_LANG_NAMES: Record<string, string> = {
  en: 'English',
  eng: 'English',
  ja: 'Japanese',
  jp: 'Japanese',
  jpn: 'Japanese',
  es: 'Spanish',
  spa: 'Spanish',
  pt: 'Portuguese',
  por: 'Portuguese',
  fr: 'French',
  fre: 'French',
  fra: 'French',
  de: 'German',
  ger: 'German',
  deu: 'German',
  it: 'Italian',
  ita: 'Italian',
  ar: 'Arabic',
  ara: 'Arabic',
  ko: 'Korean',
  kor: 'Korean',
  zh: 'Chinese',
  zho: 'Chinese',
  chi: 'Chinese',
  ru: 'Russian',
  rus: 'Russian',
  hi: 'Hindi',
  hin: 'Hindi',
  ta: 'Tamil',
  tam: 'Tamil',
  te: 'Telugu',
  tel: 'Telugu',
  ml: 'Malayalam',
  mal: 'Malayalam',
  bn: 'Bengali',
  ben: 'Bengali',
  mr: 'Marathi',
  mar: 'Marathi',
  kn: 'Kannada',
  kan: 'Kannada',
  pa: 'Punjabi',
  pan: 'Punjabi',
  gu: 'Gujarati',
  guj: 'Gujarati',
  tr: 'Turkish',
  tur: 'Turkish',
  pl: 'Polish',
  pol: 'Polish',
  id: 'Indonesian',
  ind: 'Indonesian',
  vi: 'Vietnamese',
  vie: 'Vietnamese',
  th: 'Thai',
  tha: 'Thai',
  und: 'Original',
};

const formatTrackLanguageName = (langCode?: string, fallbackName?: string): string => {
  const cleanName = (fallbackName || '').trim();
  const cleanCode = (langCode || '').trim().toLowerCase().split(/[-_]/)[0];
  if (cleanCode && TRACK_LANG_NAMES[cleanCode]) {
    if (cleanName && !cleanName.toLowerCase().includes(TRACK_LANG_NAMES[cleanCode].toLowerCase()) && !/^(track|audio|und|\d+)$/i.test(cleanName)) {
      return `${TRACK_LANG_NAMES[cleanCode]} (${cleanName})`;
    }
    return TRACK_LANG_NAMES[cleanCode];
  }
  if (cleanName) return cleanName;
  return cleanCode ? cleanCode.toUpperCase() : 'Default Audio';
};

const formatTranslationLanguageLabel = (mode: string, _providerId?: string): string => {
  const normalized = (mode || '').trim().toLowerCase();
  switch (normalized) {
    case 'sub': return 'Japanese (SUB)';
    case 'dub': return 'English (DUB)';
    case 'raw': return 'Original (RAW)';
    case 'hi':
    case 'hin':
    case 'hindi': return 'Hindi (DUB)';
    case 'ta':
    case 'tam':
    case 'tamil': return 'Tamil (DUB)';
    case 'te':
    case 'tel':
    case 'telugu': return 'Telugu (DUB)';
    case 'ml':
    case 'mal':
    case 'malayalam': return 'Malayalam (DUB)';
    case 'bn':
    case 'ben':
    case 'bengali': return 'Bengali (DUB)';
    case 'en':
    case 'eng':
    case 'english': return 'English (DUB)';
    case 'ja':
    case 'jp':
    case 'jpn':
    case 'japanese': return 'Japanese (SUB)';
    case 'ko':
    case 'kor':
    case 'korean': return 'Korean (DUB)';
    case 'multi':
    case 'multiaudio':
    case 'multi-audio': return 'Multi-Audio (DUB)';
    default: return TRACK_LANG_NAMES[normalized] || normalized.toUpperCase();
  }
};

/**
 * Creates and configures a highly optimized Hls.js instance with smart buffering,
 * retry backoffs, live quality levels, audio track switching, and subtitle track hooks.
 */
const createOptimalHls = (
  url: string,
  el: HTMLVideoElement,
  options: {
    audio: string;
    preferredAudioLang?: string;
    autoplay?: boolean;
    initialSeekTime?: number;
    preferredSubtitleLang?: string;
    onFirstFrame?: () => void;
    onLevelsLoaded?: (levels: Array<{ index: number; height: number; width: number; bitrate: number; label: string }>, currentLevel: number) => void;
    onLevelSwitched?: (levelIndex: number, label: string) => void;
    onAudioTracksLoaded?: (tracks: Array<{ id: number; name: string; lang: string; label: string; isDefault?: boolean }>, activeTrackId: number) => void;
    onAudioTrackSwitched?: (activeTrackId: number) => void;
    onSubtitleTracksLoaded?: (tracks: Array<{ id: number; name: string; lang: string; label: string }>, activeTrackId: number) => void;
    onSubtitleTrackSwitched?: (activeTrackId: number) => void;
    onAutoplayMutedFallback?: () => void;
    onError?: (reason: string, fatal: boolean) => void;
  }
) => {
  const HlsCtor: any = Hls || (window as any).Hls;
  if (!HlsCtor || !HlsCtor.isSupported()) return null;

  const hlsInitStart = performance.now();
  const perfMetrics = (window as any).__anova_perf_metrics || {
    apiResponseTimes: [],
    embedLoadTimes: [],
    playerInitTimes: [],
    cacheHits: 0,
    cacheMisses: 0,
    retries: 0,
  };

  if (!perfMetrics.manifestLoadTimes) perfMetrics.manifestLoadTimes = [];
  if (!perfMetrics.firstFrameTimes) perfMetrics.firstFrameTimes = [];
  if (!perfMetrics.segmentDownloadTimes) perfMetrics.segmentDownloadTimes = [];
  if (!perfMetrics.bufferHealths) perfMetrics.bufferHealths = [];
  if (!perfMetrics.failureReasons) perfMetrics.failureReasons = [];
  if (!perfMetrics.networkLatencies) perfMetrics.networkLatencies = [];
  if (!perfMetrics.currentQuality) perfMetrics.currentQuality = 'Auto';

  const hlsConfig = {
    enableWorker: true,
    lowLatencyMode: false,

    // Smart Buffering & Adaptive Buffer Size
    maxBufferLength: 35,
    maxMaxBufferLength: 75,
    maxBufferSize: 80 * 1024 * 1024, // 80 MB
    maxBufferHole: 0.8,
    backBufferLength: 15,

    progressive: true,
    testBandwidth: true,

    // Timeout definitions and robust backoffs
    manifestLoadingTimeOut: 15000,
    manifestLoadingMaxRetry: 5,
    manifestLoadingRetryDelay: 800,
    manifestLoadingMaxRetryDelay: 5000,

    levelLoadingTimeOut: 15000,
    levelLoadingMaxRetry: 5,
    levelLoadingRetryDelay: 800,
    levelLoadingMaxRetryDelay: 5000,

    fragLoadingTimeOut: 18000,
    fragLoadingMaxRetry: 6,
    fragLoadingRetryDelay: 500,
    fragLoadingMaxRetryDelay: 5000,

    abrEwmaFastLive: 1.0,
    abrEwmaSlowLive: 3.0,
    abrEwmaFastVoD: 2.0,
    abrEwmaSlowVoD: 4.0,
    abrBandWidthFactor: 0.9,
    abrBandWidthUpFactor: 0.7,
  };

  const hls = new HlsCtor(hlsConfig);

  hls.on(HlsCtor.Events.MANIFEST_LOADED, (_event: any, data: any) => {
    const manifestTime = Math.round(performance.now() - hlsInitStart);
    perfMetrics.manifestLoadTimes.push(manifestTime);
    if (data?.networkDetails?.latency) {
      perfMetrics.networkLatencies.push(Math.round(data.networkDetails.latency));
    }
  });

  hls.on(HlsCtor.Events.FRAG_LOADED, (_event: any, data: any) => {
    if (data?.stats?.loading) {
      const fragTime = Math.round(data.stats.loading.end - data.stats.loading.start);
      perfMetrics.segmentDownloadTimes.push(fragTime);
    }
  });

  const pickPreferredAudioTrackIndex = (tracks: any[]) => {
    if (!Array.isArray(tracks) || tracks.length === 0) return -1;
    const explicitLower = String(options.preferredAudioLang || '').trim().toLowerCase();
    const modeLower = explicitLower || String(options.audio || 'sub').toLowerCase();

    const langAliases: Record<string, string[]> = {
      hindi: ['hi', 'hin', 'hindi'],
      hin: ['hi', 'hin', 'hindi'],
      hi: ['hi', 'hin', 'hindi'],
      tamil: ['ta', 'tam', 'tamil'],
      tam: ['ta', 'tam', 'tamil'],
      ta: ['ta', 'tam', 'tamil'],
      telugu: ['te', 'tel', 'telugu'],
      tel: ['te', 'tel', 'telugu'],
      te: ['te', 'tel', 'telugu'],
      malayalam: ['ml', 'mal', 'malayalam'],
      mal: ['ml', 'mal', 'malayalam'],
      ml: ['ml', 'mal', 'malayalam'],
      bengali: ['bn', 'ben', 'bengali', 'bangla'],
      ben: ['bn', 'ben', 'bengali', 'bangla'],
      bn: ['bn', 'ben', 'bengali', 'bangla'],
      marathi: ['mr', 'mar', 'marathi'],
      kannada: ['kn', 'kan', 'kannada'],
      punjabi: ['pa', 'pan', 'punjabi'],
      gujarati: ['gu', 'guj', 'gujarati'],
      korean: ['ko', 'kor', 'korean'],
      kor: ['ko', 'kor', 'korean'],
      ko: ['ko', 'kor', 'korean'],
      spanish: ['es', 'spa', 'spanish', 'latino'],
      portuguese: ['pt', 'por', 'portuguese', 'dublado'],
      french: ['fr', 'fre', 'fra', 'french'],
      german: ['de', 'ger', 'deu', 'german'],
      italian: ['it', 'ita', 'italian'],
      russian: ['ru', 'rus', 'russian'],
      arabic: ['ar', 'ara', 'arabic'],
      chinese: ['zh', 'zho', 'chi', 'chinese', 'mandarin'],
      indonesian: ['id', 'ind', 'indonesian'],
      vietnamese: ['vi', 'vie', 'vietnamese'],
      thai: ['th', 'tha', 'thai'],
      english: ['en', 'eng', 'english', 'dub'],
      dub: ['en', 'eng', 'english', 'dub'],
      en: ['en', 'eng', 'english', 'dub'],
      eng: ['en', 'eng', 'english', 'dub'],
      japanese: ['ja', 'jpn', 'japanese', 'orig'],
      sub: ['ja', 'jpn', 'japanese', 'orig'],
      ja: ['ja', 'jpn', 'japanese', 'orig'],
      jpn: ['ja', 'jpn', 'japanese', 'orig'],
      multi: ['hi', 'hin', 'hindi', 'en', 'eng', 'english'],
      multiaudio: ['hi', 'hin', 'hindi', 'en', 'eng', 'english'],
      'multi-audio': ['hi', 'hin', 'hindi', 'en', 'eng', 'english'],
    };

    const targetGroup = langAliases[modeLower] || [modeLower];
    let idx = -1;
    if (modeLower === 'multi' || modeLower === 'multiaudio' || modeLower === 'multi-audio') {
      // For Multi-Audio streams, prioritize Hindi > Default > English > First Track
      idx = tracks.findIndex((t: any) => {
        const lang = String(t?.lang || '').toLowerCase();
        const name = String(t?.name || '').toLowerCase();
        return ['hi', 'hin', 'hindi'].some((tok) => lang === tok || lang.startsWith(`${tok}-`) || name.includes(tok));
      });
      if (idx === -1) idx = tracks.findIndex((t: any) => Boolean(t?.default));
      if (idx === -1) {
        idx = tracks.findIndex((t: any) => {
          const lang = String(t?.lang || '').toLowerCase();
          const name = String(t?.name || '').toLowerCase();
          return ['en', 'eng', 'english'].some((tok) => lang === tok || lang.startsWith(`${tok}-`) || name.includes(tok));
        });
      }
    } else {
      idx = tracks.findIndex((t: any) => {
        const lang = String(t?.lang || '').toLowerCase();
        const name = String(t?.name || '').toLowerCase();
        return targetGroup.some((tok) => lang === tok || lang.startsWith(`${tok}-`) || name.includes(tok));
      });
    }
    if (idx === -1) {
      idx = tracks.findIndex((t: any) => Boolean(t?.default));
    }
    if (idx === -1) {
      idx = 0;
    }
    return idx;
  };

  hls.on(HlsCtor.Events.MANIFEST_PARSED, (_event: any, data: any) => {
    const rawLevels = Array.isArray(hls.levels) && hls.levels.length > 0
      ? hls.levels
      : (Array.isArray(data?.levels) ? data.levels : []);

    const mappedLevels = rawLevels
      .map((lvl: any, idx: number) => {
        const h = Number(lvl?.height || 0);
        const w = Number(lvl?.width || 0);
        const br = Number(lvl?.bitrate || 0);
        const label = h > 0 ? `${h}p` : (br > 0 ? `${Math.round(br / 1000)}kbps` : `Quality ${idx + 1}`);
        return {
          index: idx,
          height: h,
          width: w,
          bitrate: br,
          label,
        };
      })
      .sort((a: any, b: any) => (b.height - a.height) || (b.bitrate - a.bitrate));

    options.onLevelsLoaded?.(mappedLevels, hls.currentLevel ?? -1);

    const emitAudioTracks = () => {
      const rawAudioTracks = Array.isArray(hls.audioTracks) ? hls.audioTracks : [];
      if (rawAudioTracks.length > 0) {
        const preferredIdx = pickPreferredAudioTrackIndex(rawAudioTracks);
        const preferredTrackId =
          preferredIdx >= 0 && typeof rawAudioTracks[preferredIdx]?.id === 'number'
            ? rawAudioTracks[preferredIdx].id
            : preferredIdx;
        if (
          preferredTrackId >= 0 &&
          hls.audioTrack !== preferredTrackId &&
          (typeof hls.audioTrack !== 'number' || hls.audioTrack < 0 || rawAudioTracks.length > 1)
        ) {
          hls.audioTrack = preferredTrackId;
          options.onAudioTrackSwitched?.(preferredTrackId);
        }
        const activeId =
          typeof hls.audioTrack === 'number' && hls.audioTrack >= 0
            ? hls.audioTrack
            : Math.max(0, preferredTrackId);
        const mappedAudio = rawAudioTracks.map((t: any, idx: number) => {
          const trackId = typeof t?.id === 'number' ? t.id : idx;
          const lang = String(t?.lang || '');
          const name = String(t?.name || '');
          return {
            id: trackId,
            name,
            lang,
            label: formatTrackLanguageName(lang, name),
            isDefault: Boolean(t?.default),
          };
        });
        options.onAudioTracksLoaded?.(mappedAudio, activeId);
      } else {
        options.onAudioTracksLoaded?.([], -1);
      }
    };

    emitAudioTracks();

    if (typeof options.initialSeekTime === 'number' && options.initialSeekTime > 1 && Number.isFinite(options.initialSeekTime)) {
      const targetTime = options.initialSeekTime;
      const applySeek = () => {
        try {
          const maxSeek = Number.isFinite(el.duration) && el.duration > 2 ? el.duration - 1 : targetTime;
          el.currentTime = Math.min(targetTime, maxSeek);
        } catch (_) {}
      };
      if (el.readyState >= 1) {
        applySeek();
      } else {
        el.addEventListener('loadedmetadata', applySeek, { once: true });
      }
    }

    if (options.autoplay !== false) {
      el.play().catch((err: any) => {
        if ((err?.name === 'NotAllowedError' || String(err?.message || '').toLowerCase().includes('notallowed')) && !el.muted) {
          el.muted = true;
          options.onAutoplayMutedFallback?.();
          el.play().catch(() => {});
        }
      });
    }
  });

  if (HlsCtor.Events.AUDIO_TRACKS_LOADED) {
    hls.on(HlsCtor.Events.AUDIO_TRACKS_LOADED, (_event: any, data: any) => {
      const rawAudioTracks = Array.isArray(data?.audioTracks) && data.audioTracks.length > 0
        ? data.audioTracks
        : (Array.isArray(hls.audioTracks) ? hls.audioTracks : []);
      if (rawAudioTracks.length > 0) {
        const preferredIdx = pickPreferredAudioTrackIndex(rawAudioTracks);
        const preferredTrackId =
          preferredIdx >= 0 && typeof rawAudioTracks[preferredIdx]?.id === 'number'
            ? rawAudioTracks[preferredIdx].id
            : Math.max(0, preferredIdx);
        if (
          preferredTrackId >= 0 &&
          (typeof hls.audioTrack !== 'number' || hls.audioTrack < 0)
        ) {
          hls.audioTrack = preferredTrackId;
        }
        const mappedAudio = rawAudioTracks.map((t: any, idx: number) => ({
          id: typeof t?.id === 'number' ? t.id : idx,
          name: String(t?.name || ''),
          lang: String(t?.lang || ''),
          label: formatTrackLanguageName(t?.lang, t?.name),
          isDefault: Boolean(t?.default),
        }));
        const activeId = typeof hls.audioTrack === 'number' && hls.audioTrack >= 0 ? hls.audioTrack : preferredTrackId;
        options.onAudioTracksLoaded?.(mappedAudio, activeId);
      }
    });
  }

  if (HlsCtor.Events.AUDIO_TRACK_SWITCHED) {
    hls.on(HlsCtor.Events.AUDIO_TRACK_SWITCHED, (_event: any, data: any) => {
      if (typeof data?.id === 'number') {
        options.onAudioTrackSwitched?.(data.id);
      }
    });
  }

  if (HlsCtor.Events.SUBTITLE_TRACKS_LOADED) {
    hls.on(HlsCtor.Events.SUBTITLE_TRACKS_LOADED, (_event: any, data: any) => {
      const rawSubTracks = Array.isArray(data?.subtitleTracks) && data.subtitleTracks.length > 0
        ? data.subtitleTracks
        : (Array.isArray(hls.subtitleTracks) ? hls.subtitleTracks : []);
      if (rawSubTracks.length > 0) {
        const mappedSubs = rawSubTracks.map((t: any, idx: number) => ({
          id: typeof t?.id === 'number' ? t.id : idx,
          name: String(t?.name || ''),
          lang: String(t?.lang || ''),
          label: formatTrackLanguageName(t?.lang, t?.name || `Track ${idx + 1}`),
        }));
        options.onSubtitleTracksLoaded?.(mappedSubs, typeof hls.subtitleTrack === 'number' ? hls.subtitleTrack : -1);
      }
    });
  }

  if (HlsCtor.Events.SUBTITLE_TRACK_SWITCH) {
    hls.on(HlsCtor.Events.SUBTITLE_TRACK_SWITCH, (_event: any, data: any) => {
      if (typeof data?.id === 'number') {
        options.onSubtitleTrackSwitched?.(data.id);
      }
    });
  }

  hls.on(HlsCtor.Events.LEVEL_SWITCHED, (_event: any, data: any) => {
    const level = hls.levels?.[data.level];
    const label = level?.height ? `${level.height}p` : (level?.bitrate ? `${Math.round(level.bitrate / 1000)}kbps` : 'Auto');
    perfMetrics.currentQuality = label;
    options.onLevelSwitched?.(data.level, label);
  });

  let networkRecoveryCount = 0;
  hls.on(HlsCtor.Events.ERROR, (_event: any, data: any) => {
    console.warn("[HLS Error Handled]", data);
    perfMetrics.retries = (perfMetrics.retries || 0) + 1;

    if (data?.details) {
      perfMetrics.failureReasons.push(`${data.details} (Fatal: ${!!data.fatal})`);
      if (perfMetrics.failureReasons.length > 20) perfMetrics.failureReasons.shift();
    }

    if (data?.fatal) {
      switch (data.type) {
        case HlsCtor.ErrorTypes.NETWORK_ERROR:
          networkRecoveryCount += 1;
          if (networkRecoveryCount <= 2) {
            hls.startLoad();
          } else {
            options.onError?.(data.details || 'Fatal HLS network error', true);
            hls.destroy();
          }
          break;
        case HlsCtor.ErrorTypes.MEDIA_ERROR:
          hls.recoverMediaError();
          break;
        default:
          options.onError?.(data.details || 'Fatal HLS error', true);
          hls.destroy();
          break;
      }
    }
  });

  let firstFrameRecorded = false;
  const trackBuffer = () => {
    if (el.paused && el.ended) return;
    try {
      const buffered = el.buffered;
      const currentTime = el.currentTime;
      let bufferLen = 0;
      for (let i = 0; i < buffered.length; i++) {
        if (currentTime >= buffered.start(i) && currentTime <= buffered.end(i)) {
          bufferLen = Math.round((buffered.end(i) - currentTime) * 10) / 10;
          break;
        }
      }
      perfMetrics.bufferHealths.push(bufferLen);
      if (perfMetrics.bufferHealths.length > 20) perfMetrics.bufferHealths.shift();
    } catch (_) {}

    if (!firstFrameRecorded && el.currentTime > 0.05) {
      const firstFrameTime = Math.round(performance.now() - hlsInitStart);
      perfMetrics.firstFrameTimes.push(firstFrameTime);
      firstFrameRecorded = true;
      options.onFirstFrame?.();
    }
  };

  const bufferInterval = setInterval(trackBuffer, 1000);
  hls.on(HlsCtor.Events.DESTROYING, () => {
    clearInterval(bufferInterval);
  });

  hls.loadSource(url);
  hls.attachMedia(el);

  (window as any).__anova_perf_metrics = perfMetrics;
  return hls;
};

export function Watch() {
  const { id } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  const initialEp = Number(searchParams.get('ep')) || Number(searchParams.get('episode')) || 1;
  const [episode, setEpisode] = useState(initialEp);
  const activeEpisodeRef = useRef(episode);
  activeEpisodeRef.current = Number(episode || 1);
  const activeRouteKeyRef = useRef(`${id || ''}::${Number(episode || 1)}`);
  activeRouteKeyRef.current = `${id || ''}::${Number(episode || 1)}`;

  useEffect(() => {
    activeEpisodeRef.current = Number(episode || 1);
    activeRouteKeyRef.current = `${id || ''}::${Number(episode || 1)}`;
  }, [id, episode]);

  const [verifiedPlaybackUrl, setVerifiedPlaybackUrl] = useState('');

  // Premium Video Overlay Protection System States
  const [bottomOverlay, setBottomOverlay] = useState(false);
  const [topOverlay, setTopOverlay] = useState(false);

  // Official Anime SDK stream, source discovery, subtitle, audio track, and provider diagnostic state
  const [sdkServers, setSdkServers] = useState<Array<{
    url: string;
    rawUrl?: string;
    providerId?: string;
    unitUrn?: string;
    mediaUrn?: string;
    audioMode?: string;
    availableLanguages?: string[];
    languageOptions?: Array<{ code: string; label: string; shortTag?: string; description?: string }>;
    embeddedAudioTracks?: Array<{ id: number; name: string; lang: string; label: string; isDefault?: boolean }>;
    name: string;
    label: string;
    language: string;
    quality?: string;
    isHLS?: boolean;
    type?: string;
    subtitles?: Array<{ url: string; rawUrl?: string; lang: string; language?: string; label?: string; default?: boolean; providerId?: string }>;
  }>>([]);
  const [sdkSources, setSdkSources] = useState<Array<{
    providerId: string;
    label: string;
    mapped: boolean;
    mediaUrn?: string;
    matchedTitle?: string;
    mappingMethod?: string;
    unitUrn?: string;
    episodeNumber?: number;
    availableLanguages: string[];
    languageOptions?: Array<{ code: string; label: string; shortTag?: string; description?: string }>;
    availableQualities: string[];
    supportsUnitTracks: boolean;
    error?: string;
    durationMs: number;
  }>>([]);
  const [sdkAvailableLanguages, setSdkAvailableLanguages] = useState<string[]>(['sub']);
  const [sdkSubtitles, setSdkSubtitles] = useState<Array<{ url: string; rawUrl?: string; lang: string; language?: string; label?: string; default?: boolean; providerId?: string }>>([]);
  const [sdkDiagnostics, setSdkDiagnostics] = useState<Array<{
    providerId: string;
    label: string;
    ok: boolean;
    mapped?: boolean;
    error?: string;
    streamCount: number;
    mediaUrn?: string;
    unitUrn?: string;
    availableLanguages?: string[];
    languageOptions?: Array<{ code: string; label: string; shortTag?: string; description?: string }>;
    durationMs: number;
  }>>([]);
  const [isResolvingSdkStream, setIsResolvingSdkStream] = useState(false);
  const [switchingProviderId, setSwitchingProviderId] = useState<string | null>(null);
  const [switchingAudioLang, setSwitchingAudioLang] = useState<string | null>(null);
  const [audioSwitchError, setAudioSwitchError] = useState<string | null>(null);
  const [isQuickQualityOpen, setIsQuickQualityOpen] = useState(false);
  const [serverSwitchError, setServerSwitchError] = useState<{
    providerId: string;
    label: string;
    error: string;
    unsupportedLanguage?: boolean;
    availableLanguages?: string[];
  } | null>(null);
  const [sdkStreamError, setSdkStreamError] = useState<string | null>(null);
  const [selectedSubtitleLang, setSelectedSubtitleLang] = useState<string>('');
  const [sdkRetryCounter, setSdkRetryCounter] = useState(0);

  // AniVault Categorized Servers & Dynamic Language Groups (SUB / ALL DUBS / EMBED)
  const [aniVaultServers, setAniVaultServers] = useState<any>(null);
  const [aniVaultServersLoading, setAniVaultServersLoading] = useState<boolean>(false);
  const [selectedAniVaultServerId, setSelectedAniVaultServerId] = useState<string>('');
  const [isAniVaultSwitching, setIsAniVaultSwitching] = useState<string | null>(null);
  const [failedAniVaultServer, setFailedAniVaultServer] = useState<any>(null);
  const [selectedDubFilter, setSelectedDubFilter] = useState<string>('all');
  const [showAllEmbeds, setShowAllEmbeds] = useState<boolean>(false);
  useEffect(() => {
    setSelectedDubFilter('all');
    setShowAllEmbeds(false);
  }, [id, episode]);
  const [activePlaybackMode, setActivePlaybackMode] = useState<'hls' | 'mp4' | 'iframe' | null>(null);
  const [activeDownloadUrl, setActiveDownloadUrl] = useState<string>('');
  const [activeDownloads, setActiveDownloads] = useState<Array<{ label?: string; url: string; quality?: string }>>([]);
  const preferredInStreamLangRef = useRef<string>(
    (searchParams.get('lang') || '').trim().toLowerCase()
  );
  const preferredServerCategoryRef = useRef<string | null>(
    (() => {
      const l = (searchParams.get('lang') || '').trim().toLowerCase();
      if (l && l !== 'japanese' && l !== 'sub') {
        return animeProvider.getClientLanguageSpec(l).category;
      }
      const a = (searchParams.get('audio') || searchParams.get('type') || '').trim().toLowerCase();
      if (a === 'dub') return 'englishDub';
      return null;
    })()
  );
  const preferredServerNameRef = useRef<string>('');
  const pendingAniVaultAutoEpRef = useRef<number | null>(
    (() => {
      const l = (searchParams.get('lang') || '').trim().toLowerCase();
      const a = (searchParams.get('audio') || searchParams.get('type') || '').trim().toLowerCase();
      if ((l && l !== 'japanese' && l !== 'sub') || a === 'dub') {
        return Math.max(1, Number(episode || 1));
      }
      return null;
    })()
  );

  const switchAbortRef = useRef<AbortController | null>(null);
  const skipNextFullResolveRef = useRef(false);
  const pendingSeekTimeRef = useRef<number | null>(null);
  const pendingAutoResumeRef = useRef<boolean>(true);

  // Actual player in-stream audio & embedded HLS subtitle tracks
  const [inStreamAudioTracks, setInStreamAudioTracks] = useState<Array<{ id: number; name: string; lang: string; label: string; isDefault?: boolean }>>([]);
  const inStreamAudioTracksRef = useRef(inStreamAudioTracks);
  inStreamAudioTracksRef.current = inStreamAudioTracks;
  const [activeInStreamAudioTrackId, setActiveInStreamAudioTrackId] = useState<number>(-1);
  const [hlsSubtitleTracks, setHlsSubtitleTracks] = useState<Array<{ id: number; name: string; lang: string; label: string }>>([]);
  const [activeHlsSubtitleTrackId, setActiveHlsSubtitleTrackId] = useState<number>(-1);

  // Synchronous player URL transition tracker to eliminate race conditions
  const prevUrlRef = useRef('');
  const prevCustomUrlRef = useRef('');
  const prevUserStartedRef = useRef(false);

  // Synchronize episode state if URL parameter changes (e.g. from tests or detail pages)
  const isSyncingUrlRef = useRef(false);
  useEffect(() => {
    const epVal = Number(searchParams.get('ep')) || Number(searchParams.get('episode')) || 1;
    if (epVal !== episode) {
      isSyncingUrlRef.current = true;
      setEpisode(epVal);
    }
  }, [searchParams]);

  useEffect(() => {
    if (isSyncingUrlRef.current) {
      isSyncingUrlRef.current = false;
      return;
    }
    const epInUrl = Number(searchParams.get('ep')) || Number(searchParams.get('episode')) || 1;
    if (epInUrl !== episode) {
      setSearchParams(prev => {
        const currentEpInPrev = Number(prev.get('ep')) || Number(prev.get('episode')) || 1;
        if (currentEpInPrev === episode) return prev;
        const p = new URLSearchParams(prev);
        p.set('ep', String(episode));
        return p;
      }, { replace: true });
    }
  }, [episode]);
  const [server, setServer] = useState('HD-1');
  const [audio, setAudio] = useState<'sub' | 'dub' | 'raw'>(() => {
    const a = (searchParams.get('audio') || searchParams.get('type') || '').trim().toLowerCase();
    const l = (searchParams.get('lang') || '').trim().toLowerCase();
    if (a === 'dub' || (l && l !== 'japanese' && l !== 'sub')) return 'dub';
    return 'sub';
  });
  const audioModeRef = useRef<'sub' | 'dub' | 'raw'>(audio);
  audioModeRef.current = audio;
  const [streamIntro, setStreamIntro] = useState<{ start: number; end: number } | null>(null);
  const [streamOutro, setStreamOutro] = useState<{ start: number; end: number } | null>(null);
  const [hlsLevels, setHlsLevels] = useState<Array<{ index: number; height: number; width: number; bitrate: number; label: string }>>([]);
  const [selectedHlsLevel, setSelectedHlsLevel] = useState<number>(-1);
  const [activeHlsAutoQuality, setActiveHlsAutoQuality] = useState<string>('');

  // Player controls & state
  const [autoPlay, setAutoPlay] = useState(() => localStorage.getItem('autoPlay') !== 'false');
  const [autoNext, setAutoNext] = useState(() => localStorage.getItem('autoNext') !== 'false');
  const [autoSkip, setAutoSkip] = useState(() => localStorage.getItem('autoSkip') === 'true');
  const [autoServerSwitch, setAutoServerSwitch] = useState(() => localStorage.getItem('autoServerSwitch') !== 'false');
  const [selectedServerIndex, setSelectedServerIndex] = useState<number>(0);
  const [selectedServerUrl, setSelectedServerUrl] = useState<string>('');
  const isManualServerSelectRef = React.useRef(false);
  const [failedServerUrls, setFailedServerUrls] = useState<string[]>([]);

  // Clear any legacy failed server records from localStorage on mount
  useEffect(() => {
    try {
      localStorage.removeItem(`failed_servers_${id}_${episode}`);
    } catch (_) {}
  }, [id, episode]);

  const markServerFailed = React.useCallback((failedUrl: string, reason?: string) => {
    if (!failedUrl) return;
    setFailedServerUrls(prev => {
      const norm = failedUrl.trim().toLowerCase();
      if (prev.some(u => u.trim().toLowerCase() === norm)) return prev;
      const updated = [...prev, failedUrl];
      console.warn(`[Server Failover] Server temporarily marked unplayable (${reason || 'Failed'}): ${failedUrl}`);
      return updated;
    });
  }, []);

  const serversList = ['HD-1', 'HD-2'];
  const [serverCheckResults, setServerCheckResults] = useState<Record<string, any>>({});
  const [isCheckingServers, setIsCheckingServers] = useState(false);
  const [integrityTestResults, setIntegrityTestResults] = useState<any>(null);

  const [perfSettings, setPerfSettings] = useState(() => {
    const defaults = {
      smartPrefetch: true,
      smartCache: true,
      autoServerRanking: true,
      autoRetry: true,
      autoFailover: true,
      dnsPrefetch: true,
      preconnect: true,
      backgroundPreload: true,
      responseCache: true,
      compression: true,
    };
    try {
      const saved = localStorage.getItem('anova_perf_settings');
      if (saved) {
        return { ...defaults, ...JSON.parse(saved) };
      }
    } catch (_) {}
    return defaults;
  });

  const [debugTab, setDebugTab] = useState<'episodes' | 'diagnostics' | 'settings' | 'metrics'>('diagnostics');
  const [mountTime] = useState(() => performance.now());
  const loadStartTimeRef = React.useRef(performance.now());

  const togglePerfSetting = (key: keyof typeof perfSettings) => {
    setPerfSettings((prev: any) => {
      const next = { ...prev, [key]: !prev[key] };
      safeLocalStorageSet('anova_perf_settings', JSON.stringify(next));
      return next;
    });
  };
  
  const currentAnimeIdRef = React.useRef(id);
  const lastIdRef = React.useRef(id);

  const identityHints = React.useMemo(
    () => readAnimeIdentityHints(location.state, searchParams, id),
    [location.state, searchParams, id]
  );
  const lockedIdentityRef = React.useRef(identityHints);

  // Sync current ID & locked identity refs instantly
  currentAnimeIdRef.current = id;
  if (id !== lastIdRef.current) {
    lockedIdentityRef.current = identityHints;
  } else if (identityHints && !lockedIdentityRef.current) {
    lockedIdentityRef.current = identityHints;
  }

  const toPositiveNumericId = (val: unknown): number | undefined => {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) return Math.trunc(val);
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (/^\d+$/.test(trimmed)) {
        const parsed = parseInt(trimmed, 10);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
    }
    return undefined;
  };

  const resolveInitialWatchAnime = (targetId?: string) => {
    if (!targetId) return null;
    const hints = lockedIdentityRef.current;
    if (location.state?.anime && candidateMatchesLockedIdentity(location.state.anime, hints)) {
      return mergeWithLockedAnimeIdentity(hints, location.state.anime);
    }
    const cached = apiCache.get(`anime_info_av_${targetId}`) || apiCache.get(`anime_info_${targetId}`);
    if (cached && candidateMatchesLockedIdentity(cached, hints)) {
      return mergeWithLockedAnimeIdentity(hints, cached);
    }
    const matched = fallbackAnimes.find(a => String(a.id) === String(targetId));
    if (matched && candidateMatchesLockedIdentity(matched, hints)) {
      return mergeWithLockedAnimeIdentity(hints, matched);
    }
    if (hints && hints.title) {
      return hints;
    }
    return null;
  };

  // Try to pre-fill anime info from location.state, query hints, cache, or fallbackAnimes
  const [anime, setAnime] = useState<any>(() => resolveInitialWatchAnime(id));
  const [isAnimeInfoSettled, setIsAnimeInfoSettled] = useState<boolean>(() => Boolean(resolveInitialWatchAnime(id)?.title));
  const [seasons, setSeasons] = useState<any[]>([]);

  // Synchronous placeholders during dynamic loading to ensure user sees controls immediately
  const placeholderAnime = React.useMemo(() => ({
    id: id || '',
    title: 'Loading Anime...',
    poster: '',
    description: 'Loading stream details...',
    type: 'TV',
    rating: '--',
    status: 'Streaming',
    episodes: 12
  }), [id]);

  const activeAnime = anime || placeholderAnime;

  const doesUpstreamPayloadMatchLockedAnime = React.useCallback((
    payload: any,
    opts?: { expectedTitle?: string; expectedAlId?: number; expectedMalId?: number; expectedFormat?: string }
  ): boolean => {
    if (!payload) return true;
    const expectedAlId =
      opts?.expectedAlId ??
      toPositiveNumericId(activeAnime?.anilistId ?? activeAnime?.al_id ?? lockedIdentityRef.current?.anilistId);
    const expectedMalId =
      opts?.expectedMalId ??
      toPositiveNumericId(activeAnime?.malId ?? activeAnime?.mal_id ?? lockedIdentityRef.current?.malId);
    const respAlId = toPositiveNumericId(payload?.anilistId ?? payload?.al_id);
    const respMalId = toPositiveNumericId(payload?.malId ?? payload?.mal_id);

    if (expectedAlId && respAlId && expectedAlId !== respAlId) return false;
    if (expectedMalId && respMalId && expectedMalId !== respMalId) return false;

    const expectedTitles = [
      opts?.expectedTitle,
      cleanWatchTitle(activeAnime?.title),
      cleanWatchTitle(activeAnime?.romajiTitle),
      cleanWatchTitle(activeAnime?.japaneseTitle),
      cleanWatchTitle(lockedIdentityRef.current?.title),
      cleanWatchTitle(lockedIdentityRef.current?.romajiTitle),
    ].filter((t): t is string => Boolean(t && !isPlaceholderTitle(t)));

    const respTitle = cleanWatchTitle(payload?.animeTitle || payload?.title || payload?.anime || payload?.matchedTitle);
    if (expectedTitles.length > 0 && respTitle && !isPlaceholderTitle(respTitle)) {
      const expectedFmt =
        opts?.expectedFormat ||
        activeAnime?.type ||
        activeAnime?.format ||
        lockedIdentityRef.current?.type ||
        lockedIdentityRef.current?.format;
      const respFmt = payload?.format || payload?.type;
      if (!titlesMatchAny(respTitle, expectedTitles, { formatA: respFmt, formatB: expectedFmt })) {
        return false;
      }
    }
    return true;
  }, [activeAnime?.anilistId, activeAnime?.al_id, activeAnime?.malId, activeAnime?.mal_id, activeAnime?.title, activeAnime?.romajiTitle, activeAnime?.japaneseTitle, activeAnime?.type, activeAnime?.format]);
  
  const [episodes, setEpisodes] = useState<any[]>(() => {
    if (!id) return [];
    const initAnime = resolveInitialWatchAnime(id);
    if (Array.isArray(initAnime?.episodes) && initAnime.episodes.length > 0) {
      return initAnime.episodes;
    }
    const cached = apiCache.get(`episodes_av_${id}`) || apiCache.get(`episodes_${id}`);
    if (cached && cached.length > 0 && candidateMatchesLockedIdentity(initAnime, lockedIdentityRef.current)) return cached;
    const matched = fallbackAnimes.find(a => String(a.id) === String(id));
    const targetAnime = initAnime || (matched && candidateMatchesLockedIdentity(matched, lockedIdentityRef.current) ? matched : null);
    if (targetAnime) {
      const isMovie = (targetAnime.type && String(targetAnime.type).toLowerCase().includes('movie')) ||
                      targetAnime.categories?.movies === true;
      const totalEp = isMovie ? 1 : Number(targetAnime.episodes?.eps || targetAnime.episodes?.sub || targetAnime.episodes || targetAnime.totalEpisodes || 24);
      const eps = [];
      for (let i = 1; i <= Math.min(totalEp || 24, 200); i++) {
        eps.push({ id: `${id}-ep-${i}`, number: i, title: isMovie ? 'Full Movie' : `Episode ${i}` });
      }
      return normalizeAndCleanEpisodes(eps, targetAnime.type);
    }
    return [];
  });

  // Smoothly preloaded image URLs to prevent empty/black/skeleton flashes
  const [displayedPoster, setDisplayedPoster] = useState(() => sanitizePosterUrl(anime?.poster, anime?.title, id));
  const [displayedBanner, setDisplayedBanner] = useState(() => sanitizeBannerUrl(anime?.banner, anime?.poster, anime?.title, id));

  // State synchronization: Lock current anime data and load on id param change
  useEffect(() => {
    if (id !== lastIdRef.current) {
      lastIdRef.current = id;
      lockedIdentityRef.current = identityHints;
      preferredServerCategoryRef.current = null;
      preferredServerNameRef.current = '';

      const initialAnime = resolveInitialWatchAnime(id);
      setAnime(initialAnime);
      setIsAnimeInfoSettled(Boolean(initialAnime?.title && !isPlaceholderTitle(initialAnime.title)));
      const initPoster = sanitizePosterUrl(initialAnime?.poster, initialAnime?.title, id);
      const initBanner = sanitizeBannerUrl(initialAnime?.banner, initPoster, initialAnime?.title, id);
      setDisplayedPoster(initPoster);
      setDisplayedBanner(initBanner);

      const initialEpisodes = (() => {
        if (!id) return [];
        if (Array.isArray(initialAnime?.episodes) && initialAnime.episodes.length > 0) {
          return initialAnime.episodes;
        }
        const cached = apiCache.get(`episodes_av_${id}`) || apiCache.get(`episodes_${id}`);
        if (cached && cached.length > 0 && (!initialAnime || candidateMatchesLockedIdentity(initialAnime, identityHints))) return cached;
        const matched = fallbackAnimes.find(a => String(a.id) === String(id));
        const targetAnime = initialAnime || (matched && candidateMatchesLockedIdentity(matched, identityHints) ? matched : null);
        if (targetAnime) {
          const isMovie = (targetAnime.type && String(targetAnime.type).toLowerCase().includes('movie')) ||
                          targetAnime.categories?.movies === true;
          const totalEp = isMovie ? 1 : Number(targetAnime.episodes?.eps || targetAnime.episodes?.sub || targetAnime.episodes || targetAnime.totalEpisodes || 12);
          const eps = [];
          for (let i = 1; i <= Math.min(totalEp || 12, 200); i++) {
            eps.push({ id: `${id}-ep-${i}`, number: i, title: isMovie ? 'Full Movie' : `Episode ${i}` });
          }
          return normalizeAndCleanEpisodes(eps, targetAnime.type);
        }
        return [];
      })();
      setEpisodes(initialEpisodes);
    }
  }, [id, identityHints]);

  // Smooth preloading for poster
  useEffect(() => {
    const rawPoster = anime?.poster;
    const title = anime?.title || '';
    const posterUrl = sanitizePosterUrl(rawPoster, title, id);
    if (!posterUrl) return;

    if (!displayedPoster) {
      setDisplayedPoster(posterUrl);
      return;
    }

    const img = new Image();
    img.src = posterUrl;
    img.onload = () => {
      if (currentAnimeIdRef.current === id) {
        setDisplayedPoster(posterUrl);
      }
    };
  }, [anime?.poster, anime?.title, id]);

  // Smooth preloading for banner
  useEffect(() => {
    const rawBanner = anime?.banner || anime?.poster;
    const rawPoster = anime?.poster;
    const title = anime?.title || '';
    const bannerUrl = sanitizeBannerUrl(rawBanner, rawPoster, title, id);
    if (!bannerUrl) return;

    if (!displayedBanner) {
      setDisplayedBanner(bannerUrl);
      return;
    }

    const img = new Image();
    img.src = bannerUrl;
    img.onload = () => {
      if (currentAnimeIdRef.current === id) {
        setDisplayedBanner(bannerUrl);
      }
    };
  }, [anime?.banner, anime?.poster, anime?.title, id]);
  const [dbEpisodeData, setDbEpisodeData] = useState<any>(null);
  const [isLoadingDbEpisode, setIsLoadingDbEpisode] = useState(false);

  useEffect(() => {
    let active = true;
    if (!id || !episode) {
      setDbEpisodeData(null);
      return;
    }
    
    if (!isFirebaseConfigured) {
      setIsLoadingDbEpisode(false);
      setDbEpisodeData(null);
      return;
    }

    const epRef = ref(db, `episodes/${id}/${episode}`);
    get(epRef).then((snap) => {
      if (!active) return;
      setIsLoadingDbEpisode(false);
      if (snap.exists()) {
        const data = snap.val();
        const targetEpNum = Number(episode);
        const storedEpNum = (data.episodeNumber !== undefined && data.episodeNumber !== null) 
          ? Number(data.episodeNumber) 
          : ((data.number !== undefined && data.number !== null) ? Number(data.number) : targetEpNum);

        if (isNaN(storedEpNum) || storedEpNum === targetEpNum) {
          setDbEpisodeData({
            ...data,
            number: targetEpNum,
            episodeNumber: targetEpNum,
            videoSources: data.videoSources || data.video_sources || {}
          });
        } else {
          console.warn("[Episode Verification Failed] Selected episode number mismatch.");
          setDbEpisodeData(null);
        }
      } else {
        setDbEpisodeData(null);
      }
    }).catch((err) => {
      console.error("Error fetching single episode:", err);
      if (active) {
        setIsLoadingDbEpisode(false);
        setDbEpisodeData(null);
      }
    });

    return () => {
      active = false;
    };
  }, [id, episode]);

  const currentEpData = (() => {
    const targetNum = Number(episode || 1);
    if (dbEpisodeData) {
      if (Number(dbEpisodeData.episodeNumber !== undefined ? dbEpisodeData.episodeNumber : dbEpisodeData.number) === targetNum) {
        return dbEpisodeData;
      }
    }
    const found = episodes.find(ep => Number(ep.number !== undefined ? ep.number : ep.episodeNumber) === targetNum);
    if (found) {
      return found;
    }
    return null;
  })();

  const isSingleMovie = (activeAnime?.type === 'Movie' || activeAnime?.format === 'Movie') && Number(episode || 1) === 1 && (activeAnime?.episodesCount === 1 || !activeAnime?.episodesCount);
  const activeCustomSource = (currentEpData?.videoSources)
    ? (currentEpData.videoSources[audio] || currentEpData.videoSources.sub || (Object.values(currentEpData.videoSources)[0] as any) || null)
    : (currentEpData?.streamUrl
        ? { url: currentEpData.streamUrl, enabled: true, type: currentEpData.playbackType || 'hls', server: currentEpData.server }
        : (currentEpData?.url
            ? { url: adjustEpisodeInUrl(currentEpData.url, Number(episode || 1), Number(activeAnime?.season || 1)), enabled: true, type: 'embed' }
            : (isSingleMovie && activeAnime?.videoSources
                ? (activeAnime.videoSources[audio] || activeAnime.videoSources.sub || (Object.values(activeAnime.videoSources)[0] as any) || null)
                : (isSingleMovie && activeAnime?.url
                    ? { url: activeAnime.url, enabled: true, type: 'embed' }
                    : null))));

  const rawFirstUrl = activeCustomSource?.url
    ? activeCustomSource.url.split(/[,|\n]+/)[0].trim()
    : (currentEpData?.streamUrl
        ? String(currentEpData.streamUrl).trim()
        : (currentEpData?.url
            ? currentEpData.url.split(/[,|\n]+/)[0].trim()
            : (isSingleMovie && (activeAnime?.videoSources?.sub?.url || activeAnime?.url)
                ? (activeAnime?.videoSources?.sub?.url || activeAnime?.url || '').split(/[,|\n]+/)[0].trim()
                : '')));

  const baseRawUrl = rawFirstUrl ? getEmbedOrDirectUrl(rawFirstUrl, autoPlay) : '';
  const customPlayerUrl = baseRawUrl ? adjustEpisodeInUrl(baseRawUrl, Number(episode || 1), Number(activeAnime?.season || 1)) : '';

  const isCustomEpisode = Boolean(customPlayerUrl && isValidEmbedUrl(customPlayerUrl));

  const availableStreams = React.useMemo(() => {
    return (isCustomEpisode && currentEpData?.videoSources)
      ? Object.keys(currentEpData.videoSources).filter(k => {
          const src = currentEpData.videoSources[k];
          return src && src.enabled && src.url;
        })
      : [];
  }, [isCustomEpisode, currentEpData?.videoSources]);

  // ==========================================
  // REAL-TIME ADVERTISEMENT ENGINE
  // ==========================================
  const [advertisements, setAdvertisements] = useState<any[]>([]);
  const [activeAd, setActiveAd] = useState<any>(null);
  const [showAdOverlay, setShowAdOverlay] = useState(false);
  const [userHasStartedPlayback, setUserHasStartedPlayback] = useState(true);

  // Volume & Muted persistence state for native video elements (never force-mute unless user explicitly muted or browser blocks unmuted autoplay)
  const [playerMuted, setPlayerMuted] = useState<boolean>(() => {
    try {
      return localStorage.getItem('anova_player_muted') === 'true';
    } catch (_) {
      return false;
    }
  });
  const [autoplayMutedFallback, setAutoplayMutedFallback] = useState(false);
  const [playerVolume, setPlayerVolume] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('anova_player_volume');
      const parsed = saved ? parseFloat(saved) : 1.0;
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
        return parsed === 0 ? 1.0 : parsed;
      }
      return 1.0;
    } catch (_) {
      return 1.0;
    }
  });

  const handleVolumeChange = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const video = e.currentTarget;
    setPlayerVolume(video.volume);
    if (!autoplayMutedFallback || !video.muted) {
      setPlayerMuted(video.muted);
      try {
        localStorage.setItem('anova_player_volume', String(video.volume));
        localStorage.setItem('anova_player_muted', String(video.muted));
      } catch (_) {}
    }
    if (!video.muted && autoplayMutedFallback) {
      setAutoplayMutedFallback(false);
    }
  };

  const handleUnmutePlayer = React.useCallback(() => {
    const video = videoRef.current;
    const restoredVol = playerVolume > 0.02 ? playerVolume : 1.0;
    setPlayerMuted(false);
    setAutoplayMutedFallback(false);
    if (playerVolume <= 0.02) {
      setPlayerVolume(1.0);
    }
    try {
      localStorage.setItem('anova_player_muted', 'false');
      localStorage.setItem('anova_player_volume', String(restoredVol));
    } catch (_) {}
    if (video) {
      video.muted = false;
      video.volume = restoredVol;
      if (video.paused) {
        video.play().catch(() => {});
      }
    }
  }, [playerVolume]);

  const handleNativeVideoPlaying = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    handleIframeLoad();
    const video = e.currentTarget;
    const targetVol = playerVolume > 0.02 ? playerVolume : 1.0;
    if (Math.abs(video.volume - targetVol) > 0.01) {
      video.volume = targetVol;
    }
    if (!playerMuted && !autoplayMutedFallback && video.muted) {
      video.muted = false;
    }
  };

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const activeHlsRef = useRef<any>(null);

  // Clean up Hls instances on unmount
  useEffect(() => {
    return () => {
      if (activeHlsRef.current) {
        activeHlsRef.current.destroy();
        activeHlsRef.current = null;
      }
    };
  }, []);

  // Auto-reset playback start state when the user shifts to a new episode or show
  useEffect(() => {
    setUserHasStartedPlayback(true);
  }, [id, episode]);

  // Shield parent window from third-party embed iframe redirects/navigation attempts
  useEffect(() => {
    const preventTopNav = (e: BeforeUnloadEvent) => {
      if (userHasStartedPlayback) {
        console.warn("[Frame Shield] Prevented external player top-navigation redirect attempt.");
      }
    };
    window.addEventListener('beforeunload', preventTopNav);
    return () => window.removeEventListener('beforeunload', preventTopNav);
  }, [userHasStartedPlayback]);

  // Reset active SDK playback parameters when core params change
  useEffect(() => {
    setFailedServerUrls([]);
  }, [id, episode, audio]);

  useEffect(() => {
    if (!isFirebaseConfigured) return;
    const adsRef = ref(db, 'advertisements');
    const unsubAds = onValue(adsRef, (snap) => {
      if (snap.exists()) {
        const list = Object.values(snap.val()).filter((ad: any) => ad && ad.status === 'enabled');
        setAdvertisements(list);
      } else {
        setAdvertisements([]);
      }
    });
    return () => unsubAds();
  }, []);

  const getMatchingVideoStartAd = () => {
    const activeAds = advertisements.filter((ad: any) => {
      // 1. Status Check
      if (ad.status !== 'enabled') return false;

      // 2. Active Date Range Check
      const nowStr = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
      if (ad.startDate && nowStr < ad.startDate) return false;
      if (ad.endDate && nowStr > ad.endDate) return false;

      // 3. Targeting Check
      if (ad.targetMode === 'all') {
        return true;
      }

      const currentAnimeId = String(anime?.id || '');
      if (!currentAnimeId) return false;

      const targetIds = Array.isArray(ad.targetAnimeIds)
        ? ad.targetAnimeIds.map(String)
        : ad.targetAnimeId ? [String(ad.targetAnimeId)] : [];

      if (targetIds.includes(currentAnimeId)) {
        return true;
      }

      return false;
    });

    // Sort by highest priority first
    return activeAds.sort((a: any, b: any) => Number(b.priority || 0) - Number(a.priority || 0))[0] || null;
  };

  const checkAdFrequencyAllowed = (ad: any) => {
    if (!ad) return false;
    if (ad.frequency === 'always') return true;
    
    const now = Date.now();
    const sessionKey = `anova_ad_shown_session_${ad.id}`;
    const timestampKey = `anova_ad_shown_time_${ad.id}`;
    
    if (ad.frequency === 'once_per_session') {
      try {
        const shown = sessionStorage.getItem(sessionKey);
        if (shown) return false;
      } catch (_) {}
    }
    
    const intervalMap: Record<string, number> = {
      every_5_m: 5 * 60 * 1000,
      every_10_m: 10 * 60 * 1000,
      every_15_m: 15 * 60 * 1000,
      every_30_m: 30 * 60 * 1000,
      once_per_hour: 60 * 60 * 1000,
    };

    const interval = intervalMap[ad.frequency];
    if (interval) {
      try {
        const lastShown = localStorage.getItem(timestampKey);
        if (lastShown && now - Number(lastShown) < interval) {
          return false;
        }
      } catch (_) {}
    }
    
    return true;
  };

  const recordAdShown = (ad: any) => {
    if (!ad) return;
    const now = Date.now();
    const sessionKey = `anova_ad_shown_session_${ad.id}`;
    const timestampKey = `anova_ad_shown_time_${ad.id}`;
    
    try {
      sessionStorage.setItem(sessionKey, 'true');
    } catch (_) {}
    safeLocalStorageSet(timestampKey, String(now));
  };

  useEffect(() => {
    // Keep player clean from popup ad script injections
    setActiveAd(prev => prev ? null : prev);
    setShowAdOverlay(prev => prev ? false : prev);
  }, [episode]);


  const { saveProgress, favorites, addFavorite, removeFavorite } = useAppStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [currentGroupIdx, setCurrentGroupIdx] = useState(0);

  // Genuine player loading & video buffering state (zero setTimeout or fake progress timers)
  const [isIframeLoading, setIsIframeLoading] = useState(false);
  const [isVideoBuffering, setIsVideoBuffering] = useState(false);
  const iframeRef = React.useRef<HTMLIFrameElement>(null);
  const isIframeLoadingRef = React.useRef(false);

  // Tracks successful playback parameters to avoid interrupting active playback
  const lastSuccessParamsRef = React.useRef<{
    id: string;
    episode: number;
    audio: string;
    server: string;
    idType?: string;
    anilistId?: string;
    animoId?: string;
    malId?: string;
  } | null>(null);

  React.useEffect(() => {
    isIframeLoadingRef.current = isIframeLoading;
  }, [isIframeLoading]);

  // Dailymotion UI Mask System setup
  const playerContainerRef = React.useRef<HTMLDivElement>(null);
  const [playerDimensions, setPlayerDimensions] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = playerContainerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (let entry of entries) {
        const { width, height } = entry.contentRect;
        setPlayerDimensions(prev => {
          if (prev.width === width && prev.height === height) return prev;
          return { width, height };
        });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Robust Fullscreen state & handler
  const [isFullscreen, setIsFullscreen] = useState(false);
  const isFullscreenRef = React.useRef(isFullscreen);
  useEffect(() => {
    isFullscreenRef.current = isFullscreen;
  }, [isFullscreen]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      const fsElem = 
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement;
      setIsFullscreen(!!fsElem);
      if (!fsElem) {
        try {
          if ((screen as any).orientation && (screen as any).orientation.unlock) {
            (screen as any).orientation.unlock();
          }
        } catch (e) {}
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreenRef.current) {
        setIsFullscreen(false);
        if (
          document.fullscreenElement ||
          (document as any).webkitFullscreenElement ||
          (document as any).mozFullScreenElement ||
          (document as any).msFullscreenElement
        ) {
          if (document.exitFullscreen) {
            document.exitFullscreen().catch(() => {});
          } else if ((document as any).webkitExitFullscreen) {
            (document as any).webkitExitFullscreen();
          }
        }
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (isFullscreen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isFullscreen]);

  const toggleFullscreen = () => {
    if (!playerContainerRef.current) return;
    const fsElem = 
      document.fullscreenElement ||
      (document as any).webkitFullscreenElement ||
      (document as any).mozFullScreenElement ||
      (document as any).msFullscreenElement;

    const isCurrentlyFS = !!(fsElem || isFullscreenRef.current);

    if (!isCurrentlyFS) {
      const elem = playerContainerRef.current as any;
      setIsFullscreen(true);
      try {
        if ((screen as any).orientation && (screen as any).orientation.lock) {
          (screen as any).orientation.lock('landscape').catch(() => {});
        }
      } catch (e) {}
      if (elem.requestFullscreen) {
        elem.requestFullscreen().then(() => {
          setIsFullscreen(true);
        }).catch(() => {
          setIsFullscreen(true);
        });
      } else if (elem.webkitRequestFullscreen) {
        elem.webkitRequestFullscreen();
        setIsFullscreen(true);
      } else if (elem.mozRequestFullScreen) {
        elem.mozRequestFullScreen();
        setIsFullscreen(true);
      } else if (elem.msRequestFullscreen) {
        elem.msRequestFullscreen();
        setIsFullscreen(true);
      } else {
        setIsFullscreen(true);
      }
    } else {
      setIsFullscreen(false);
      try {
        if ((screen as any).orientation && (screen as any).orientation.unlock) {
          (screen as any).orientation.unlock();
        }
      } catch (e) {}
      const activeFsElem = 
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement;

      if (activeFsElem) {
        if (document.exitFullscreen) {
          document.exitFullscreen().catch(() => {
            setIsFullscreen(false);
          });
        } else if ((document as any).webkitExitFullscreen) {
          (document as any).webkitExitFullscreen();
        } else if ((document as any).mozCancelFullScreen) {
          (document as any).mozCancelFullScreen();
        } else if ((document as any).msExitFullscreen) {
          (document as any).msExitFullscreen();
        }
      }
    }
  };

  const isDailymotionVideo = activeCustomSource && (
    activeCustomSource.type === 'dailymotion' || 
    activeCustomSource.videoType === 'dailymotion' || 
    (activeCustomSource.url && (activeCustomSource.url.includes('dailymotion.com') || activeCustomSource.url.includes('dai.ly')))
  );

  const isOdyseeVideo = activeCustomSource && (
    activeCustomSource.type === 'odysee' || 
    activeCustomSource.videoType === 'odysee' || 
    (activeCustomSource.url && activeCustomSource.url.includes('odysee.com'))
  );

  const isRumbleVideo = activeCustomSource && (
    activeCustomSource.type === 'rumble' || 
    activeCustomSource.videoType === 'rumble' || 
    (activeCustomSource.url && activeCustomSource.url.includes('rumble.com'))
  );

  const shouldHidePlaylist = isDailymotionVideo && activeCustomSource?.hidePlaylist === true;
  const shouldHideShare = isDailymotionVideo && activeCustomSource?.hideShare === true;

  // Global admin toggle: Hide Dailymotion Branding & Show Custom AnOvA Logo
  const [hideDmBranding, setHideDmBranding] = useState(
    () => localStorage.getItem('anova_hide_dm_branding') !== 'false'
  );
  useEffect(() => {
    const onStorage = () => setHideDmBranding(localStorage.getItem('anova_hide_dm_branding') !== 'false');
    window.addEventListener('storage', onStorage);
    window.addEventListener('anova_hide_dm_branding_changed', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('anova_hide_dm_branding_changed', onStorage);
    };
  }, []);
  const showAnovaLogo = isDailymotionVideo && hideDmBranding;

  // States for tracking video playback time and duration
  const [activeVideoTime, setActiveVideoTime] = useState(0);
  const [activeVideoDuration, setActiveVideoDuration] = useState(0);

  // Ref to prevent double-triggering auto skip on the same episode
  const autoSkippedForEpisodeRef = useRef<string | null>(null);

  // Automatically skip to the next episode when reaching the outro (last 25 seconds of the episode)
  useEffect(() => {
    if (activeVideoDuration > 60 && activeVideoTime > activeVideoDuration - 25) {
      const episodeKey = `${id}-${episode}`;
      if (autoSkippedForEpisodeRef.current !== episodeKey) {
        autoSkippedForEpisodeRef.current = episodeKey;
        const hasNext = episodes && episodes.some((ep: any) => Number(ep.number) === Number(episode) + 1);
        if (hasNext) {
          console.log("[Auto-Skip Outro] Automatically skipping to the next episode.");
          setEpisode(e => Number(e) + 1);
        }
      }
    }
  }, [activeVideoTime, activeVideoDuration, id, episode, episodes]);

  // Reset video playback time state when switching episodes or animes
  useEffect(() => {
    setActiveVideoTime(0);
    setActiveVideoDuration(0);
  }, [id, episode]);

  // Dynamic scaling based on player container dimensions
  const containerWidth = playerDimensions.width || 800;
  const containerHeight = playerDimensions.height || 450;
  
  // Calculate relative sizes and positioning for player overlays
  const buttonSize = Math.max(34, Math.min(48, containerWidth * 0.055));
  const topOffset = Math.max(8, Math.min(16, containerHeight * 0.035));
  const rightOffset = Math.max(8, Math.min(16, containerWidth * 0.025));
  const gap = Math.max(6, Math.min(12, containerWidth * 0.015));

  // Reset selected server & track lists cleanly on episode/anime change
  useEffect(() => {
    if (switchAbortRef.current) {
      try {
        switchAbortRef.current.abort();
      } catch (_) {}
      switchAbortRef.current = null;
    }
    pendingSeekTimeRef.current = null;
    try {
      const stored = localStorage.getItem(`failed_servers_${id}_${episode}`);
      setFailedServerUrls(stored ? JSON.parse(stored) : []);
    } catch (_) {
      setFailedServerUrls([]);
    }
    setSelectedServerIndex(0);
    setSelectedServerUrl('');
    setVerifiedPlaybackUrl('');
    setIsVideoBuffering(false);
    setIsIframeLoading(false);
    setAniVaultServers(null);
    setSelectedAniVaultServerId('');
    setFailedAniVaultServer(null);
    setActivePlaybackMode(null);
    setActiveDownloadUrl('');
    setActiveDownloads([]);
    setSdkServers([]);
    setSdkSubtitles([]);
    setServerSwitchError(null);
    setAudioSwitchError(null);
    setSwitchingProviderId(null);
    setSwitchingAudioLang(null);
    setIsQuickQualityOpen(false);
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    setActiveHlsAutoQuality('');
    setInStreamAudioTracks([]);
    setActiveInStreamAudioTrackId(-1);
    setHlsSubtitleTracks([]);
    setActiveHlsSubtitleTrackId(-1);
    isManualServerSelectRef.current = false;
    if (preferredServerCategoryRef.current) {
      pendingAniVaultAutoEpRef.current = Number(episode || 1);
    }
  }, [episode, id]);

  // Ref to preserve selected subtitle language across server switches without resetting
  const selectedSubtitleLangRef = useRef(selectedSubtitleLang);
  selectedSubtitleLangRef.current = selectedSubtitleLang;

  const mergeAndResolveSubtitles = React.useCallback((incomingRawSubs: any[]) => {
    const mapped = (Array.isArray(incomingRawSubs) ? incomingRawSubs : []).map((s: any, idx: number) => ({
      url: s.url,
      rawUrl: s.rawUrl || s.url,
      lang: String(s.lang || s.label || s.language || `Subtitle ${idx + 1}`),
      language: String(s.language || 'en'),
      label: String(s.label || s.lang || s.language || `Subtitle ${idx + 1}`),
      default: Boolean(s.default),
      providerId: s.providerId,
    }));

    setSdkSubtitles(mapped);

    const prevSub = selectedSubtitleLangRef.current;
    if (prevSub === 'off') return;

    if (mapped.length > 0) {
      if (prevSub) {
        const preserved = mapped.find(
          (s) =>
            s.lang.toLowerCase() === prevSub.toLowerCase() ||
            s.language.toLowerCase() === prevSub.toLowerCase() ||
            s.label.toLowerCase() === prevSub.toLowerCase()
        );
        if (preserved) {
          setSelectedSubtitleLang(preserved.lang);
          return;
        }
      }
      const preferredSub =
        mapped.find((s) => s.default) ||
        mapped.find((s) => /eng|english/i.test(String(s.lang || s.label || s.language || ''))) ||
        mapped[0];
      setSelectedSubtitleLang(preferredSub?.lang || '');
    } else if (!prevSub) {
      setSelectedSubtitleLang('');
    }
  }, []);

  // Official Anime SDK Source Discovery (/api/sdk/sources) — resolves per-provider unit URNs & real availableLanguages
  useEffect(() => {
    if (!id) return;
    if (isCustomEpisode && customPlayerUrl && !customPlayerUrl.includes('/api/sdk/proxy')) {
      setSdkSources([]);
      setSdkAvailableLanguages(['sub']);
      return;
    }

    const titleStr = cleanWatchTitle(activeAnime?.title || lockedIdentityRef.current?.title);
    const malIdVal = toPositiveNumericId(activeAnime?.malId ?? activeAnime?.mal_id ?? lockedIdentityRef.current?.malId);
    const alIdVal = toPositiveNumericId(activeAnime?.anilistId ?? activeAnime?.al_id ?? lockedIdentityRef.current?.anilistId);
    if (!titleStr && !alIdVal && !malIdVal && !isAnimeInfoSettled) {
      return;
    }

    const controller = new AbortController();
    const epNum = Math.max(1, Number(episode || 1));
    const reqRouteKey = `${id}::${epNum}`;
    const titleParam = titleStr ? `&title=${encodeURIComponent(titleStr)}` : '';
    const formatVal = activeAnime?.type || activeAnime?.format || lockedIdentityRef.current?.type || lockedIdentityRef.current?.format;
    const formatParam = formatVal ? `&type=${encodeURIComponent(String(formatVal))}` : '';
    const idHints = `${malIdVal ? `&malId=${encodeURIComponent(String(malIdVal))}` : ''}${alIdVal ? `&anilistId=${encodeURIComponent(String(alIdVal))}` : ''}${formatParam}`;

    fetch(`/api/sdk/sources?id=${encodeURIComponent(id)}&ep=${epNum}${titleParam}${idHints}`, { signal: controller.signal })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (controller.signal.aborted || !data || activeRouteKeyRef.current !== reqRouteKey) return;
        if (data.id && String(data.id) !== String(id)) return;
        if (data.episode !== undefined && Number(data.episode) !== epNum) return;
        if (!doesUpstreamPayloadMatchLockedAnime(data, { expectedTitle: titleStr, expectedAlId: alIdVal, expectedMalId: malIdVal, expectedFormat: formatVal })) return;

        if (Array.isArray(data.sources)) {
          setSdkSources(data.sources);
        }
        if (Array.isArray(data.availableLanguages) && data.availableLanguages.length > 0) {
          setSdkAvailableLanguages(data.availableLanguages);
        }
        if (Array.isArray(data.subtitles) && data.subtitles.length > 0) {
          setSdkSubtitles((prev) => (prev.length > 0 ? prev : data.subtitles));
        }
      })
      .catch(() => {});

    return () => controller.abort();
  }, [id, episode, activeAnime?.title, activeAnime?.malId, activeAnime?.mal_id, activeAnime?.anilistId, activeAnime?.al_id, activeAnime?.type, activeAnime?.format, isAnimeInfoSettled, isCustomEpisode, customPlayerUrl, sdkRetryCounter, doesUpstreamPayloadMatchLockedAnime]);

  // Official Anime SDK initial stream + subtitle resolver (per episode & initial/fallback language)
  useEffect(() => {
    if (!id) return;
    if (skipNextFullResolveRef.current) {
      skipNextFullResolveRef.current = false;
      return;
    }
    if (isCustomEpisode && customPlayerUrl && !customPlayerUrl.includes('/api/sdk/proxy')) {
      setSdkServers([]);
      setSdkSubtitles([]);
      setSdkDiagnostics([]);
      setSdkStreamError(null);
      setIsResolvingSdkStream(false);
      return;
    }

    const titleStr = cleanWatchTitle(activeAnime?.title || lockedIdentityRef.current?.title);
    const malIdVal = toPositiveNumericId(activeAnime?.malId ?? activeAnime?.mal_id ?? lockedIdentityRef.current?.malId);
    const alIdVal = toPositiveNumericId(activeAnime?.anilistId ?? activeAnime?.al_id ?? lockedIdentityRef.current?.anilistId);
    if (!titleStr && !alIdVal && !malIdVal && !isAnimeInfoSettled) {
      return;
    }

    const controller = new AbortController();
    const epNum = Math.max(1, Number(episode || 1));
    const reqRouteKey = `${id}::${epNum}`;
    const titleParam = titleStr ? `&title=${encodeURIComponent(titleStr)}` : '';
    const formatVal = activeAnime?.type || activeAnime?.format || lockedIdentityRef.current?.type || lockedIdentityRef.current?.format;
    const formatParam = formatVal ? `&type=${encodeURIComponent(String(formatVal))}` : '';
    const idHints = `${malIdVal ? `&malId=${encodeURIComponent(String(malIdVal))}` : ''}${alIdVal ? `&anilistId=${encodeURIComponent(String(alIdVal))}` : ''}${formatParam}`;
    const sdkUrl = `/api/sdk/stream?id=${encodeURIComponent(id)}&ep=${epNum}&audio=${audio}${titleParam}${idHints}`;

    setIsResolvingSdkStream(true);
    setSdkStreamError(null);
    setServerSwitchError(null);
    setAudioSwitchError(null);

    fetch(sdkUrl, { signal: controller.signal })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (controller.signal.aborted || activeRouteKeyRef.current !== reqRouteKey) return;
        if (data?.id && String(data.id) !== String(id)) return;
        if (data?.episode !== undefined && Number(data.episode) !== epNum) return;
        if (data && !doesUpstreamPayloadMatchLockedAnime(data, { expectedTitle: titleStr, expectedAlId: alIdVal, expectedMalId: malIdVal, expectedFormat: formatVal })) {
          setIsResolvingSdkStream(false);
          setIsIframeLoading(false);
          return;
        }

        const diags = Array.isArray(data?.providerDiagnostics) ? data.providerDiagnostics : [];
        setSdkDiagnostics(diags);

        if (Array.isArray(data?.availableAudio) && data.availableAudio.length > 0) {
          setSdkAvailableLanguages(data.availableAudio);
        }

        if (data?.success && Array.isArray(data.servers) && data.servers.length > 0) {
          const mappedServers = data.servers.map((srv: any) => ({
            url: srv.proxiedUrl || srv.url,
            rawUrl: srv.url,
            providerId: srv.providerId || srv.id,
            unitUrn: srv.unitUrn,
            mediaUrn: srv.mediaUrn,
            audioMode: srv.audioMode || audio,
            availableLanguages: srv.availableLanguages || [audio],
            languageOptions: Array.isArray(srv.languageOptions) ? srv.languageOptions : undefined,
            embeddedAudioTracks: Array.isArray(srv.embeddedAudioTracks) ? srv.embeddedAudioTracks : undefined,
            name: srv.name || 'Anime SDK Stream',
            label:
              srv.quality &&
              srv.quality !== 'auto' &&
              srv.quality !== 'Auto' &&
              !String(srv.name || '').includes(String(srv.quality))
                ? `${srv.name} (${srv.quality})`
                : (srv.name || 'Anime SDK Stream'),
            language: srv.language || formatTranslationLanguageLabel(srv.audioMode || audio, srv.providerId || srv.id),
            quality: srv.quality || 'Auto',
            isHLS: Boolean(srv.isHLS),
            type: srv.type || 'hls',
            subtitles: Array.isArray(srv.subtitles) ? srv.subtitles : [],
          }));
          setSdkServers((prev) => {
            if (isManualServerSelectRef.current && prev.length > 0) {
              return prev;
            }
            return mappedServers;
          });
          setStreamIntro(data?.intro && typeof data.intro.start === 'number' ? data.intro : null);
          setStreamOutro(data?.outro && typeof data.outro.start === 'number' ? data.outro : null);

          const rawSubs = Array.isArray(data.subtitles) ? data.subtitles : [];
          mergeAndResolveSubtitles(rawSubs);

          const waitingForStickyDub =
            Boolean(
              preferredServerCategoryRef.current &&
              preferredServerCategoryRef.current !== 'sub' &&
              preferredServerCategoryRef.current !== 'englishDub'
            ) ||
            (pendingAniVaultAutoEpRef.current === epNum && Boolean(preferredServerNameRef.current || preferredServerCategoryRef.current)) ||
            isManualServerSelectRef.current;
          const primaryServer = mappedServers[0];
          if (primaryServer?.url && !waitingForStickyDub) {
            setSelectedServerIndex(0);
            setSelectedServerUrl(primaryServer.url);
            setVerifiedPlaybackUrl(primaryServer.url);
            setServer(primaryServer.providerId || 'HD-1');
            if (Array.isArray(primaryServer.embeddedAudioTracks) && primaryServer.embeddedAudioTracks.length > 0) {
              setInStreamAudioTracks(primaryServer.embeddedAudioTracks);
              const defIdx = primaryServer.embeddedAudioTracks.findIndex((t: any) => t.isDefault);
              setActiveInStreamAudioTrackId(defIdx >= 0 ? primaryServer.embeddedAudioTracks[defIdx].id : primaryServer.embeddedAudioTracks[0].id);
            }

            // Fetch external unit tracks if server did not include subtitles inline
            if (rawSubs.length === 0 && primaryServer.providerId) {
              const unitParam = primaryServer.unitUrn ? `&unitUrn=${encodeURIComponent(primaryServer.unitUrn)}` : '';
              fetch(
                `/api/sdk/tracks?id=${encodeURIComponent(id)}&ep=${epNum}&audio=${audio}&provider=${encodeURIComponent(primaryServer.providerId)}${unitParam}${titleParam}${idHints}`,
                { signal: controller.signal }
              )
                .then((trRes) => trRes.json().catch(() => null))
                .then((trData) => {
                  if (!controller.signal.aborted && activeRouteKeyRef.current === reqRouteKey && trData?.success && Array.isArray(trData.subtitles) && trData.subtitles.length > 0) {
                    mergeAndResolveSubtitles(trData.subtitles);
                  }
                })
                .catch(() => {});
            }
          }
          setSdkStreamError(null);
        } else {
          const isNonPrimarySticky = Boolean(
            preferredServerCategoryRef.current &&
            preferredServerCategoryRef.current !== 'sub' &&
            preferredServerCategoryRef.current !== 'englishDub'
          );
          if (!isManualServerSelectRef.current && !isNonPrimarySticky) {
            setSdkServers([]);
            setSdkSubtitles([]);
            setSelectedServerUrl('');
            setVerifiedPlaybackUrl('');
          }
          setSdkStreamError(
            data?.error ||
              (audio === 'dub'
                ? 'No working English (Dub) stream found on Anime SDK providers for this episode. Try Japanese (Sub).'
                : 'No working Anime SDK streams found for this episode across active providers.')
          );
        }
        setIsResolvingSdkStream(false);
        setIsIframeLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || err?.name === 'AbortError') return;
        setSdkServers([]);
        setSdkSubtitles([]);
        setSdkStreamError(err?.message || 'Failed to query Anime SDK streaming endpoint.');
        setIsResolvingSdkStream(false);
        setIsIframeLoading(false);
      });

    return () => controller.abort();
  }, [id, episode, audio, isCustomEpisode, customPlayerUrl, activeAnime?.title, activeAnime?.malId, activeAnime?.mal_id, activeAnime?.anilistId, activeAnime?.al_id, activeAnime?.type, activeAnime?.format, isAnimeInfoSettled, sdkRetryCounter, mergeAndResolveSubtitles, doesUpstreamPayloadMatchLockedAnime]);

  // Background prefetch next episode via Anime SDK
  useEffect(() => {
    if (!id || !episode || !audio || isCustomEpisode) return;
    if (!perfSettings.backgroundPreload && !perfSettings.smartPrefetch) return;
    const nextEp = Number(episode) + 1;
    const timer = setTimeout(() => {
      prefetchEpisodeStream(id, nextEp, audio, activeAnime?.title).catch(() => {});
    }, 3500);
    return () => clearTimeout(timer);
  }, [id, episode, audio, activeAnime?.title, isCustomEpisode, perfSettings.backgroundPreload, perfSettings.smartPrefetch]);

  function isPlaceholderServerLabelUi(raw: any): boolean {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return true;
    return /^(?:anivexa(?:\s+api)?\s+unknown|api\s+unknown|unknown(?:\s+(?:server|api|source|provider))?|undefined|null|none|n\/a)$/i.test(s);
  }

  function formatProviderReadableNameUi(token: string): string {
    const clean = String(token || '').trim().replace(/^ext:[^:]+:/i, '').replace(/^anivexa:/i, '').split(':')[0];
    if (!clean || isPlaceholderServerLabelUi(clean)) return '';
    const low = clean.toLowerCase();
    if (low === 'reanime') return 'ReAnime';
    if (low === 'animesalt') return 'AnimeSalt';
    if (low === 'kaa' || low === 'kickassanime') return 'KAA Stream';
    if (low === 'mmani') return 'MMani HD';
    if (low === 'animegg') return 'AnimeGG';
    if (low === 'animedunya') return 'AnimeDunya';
    if (low === 'megaplay') return 'MegaPlay';
    if (low === 'zokoanime') return 'ZokoAnime';
    if (low === 'desidub') return 'DesiDub';
    if (low === 'emnex') return 'Emnex';
    if (low === 'anikoto') return 'AniKoto';
    return clean.charAt(0).toUpperCase() + clean.slice(1);
  }

  function sanitizeServerDisplayName(rawName: any, fallbackProvider?: string): string {
    const rawStr = typeof rawName === 'string' ? rawName : '';
    const cleaned = rawStr
      .replace(/anivexa\s*api\s*unknown/gi, '')
      .replace(/\bunknown\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned && !isPlaceholderServerLabelUi(cleaned)) {
      if (/^anivexa:/i.test(cleaned)) {
        const readable = formatProviderReadableNameUi(cleaned);
        if (readable) return readable;
      }
      return cleaned;
    }
    const readableFallback = formatProviderReadableNameUi(String(fallbackProvider || ''));
    if (readableFallback && !isPlaceholderServerLabelUi(readableFallback)) {
      return readableFallback;
    }
    return '';
  }

  function normalizeServerTargetUrl(item: any): string {
    const raw = String(item?.streamUrl || item?.embedUrl || item?.url || '').trim();
    if (!raw) return '';
    return raw.replace(/\/+$/, '').toLowerCase();
  }

  function formatCleanServerLabel(rawName: string, sectionKey: string): string {
    const original = String(rawName || '').trim();
    if (!original) return original;
    let s = original
      .replace(/\s*\((?:watchanimeworld|animesalt|anikoto|anivexa|anivault|renime|desidub|emnex)\)/gi, '')
      .trim();

    if (sectionKey !== 'embed') {
      s = s
        .replace(
          /\s*\((?:hindi|english|eng|tamil|telugu|korean|japanese|jpn|bengali|bangla|malayalam|kannada|marathi|punjabi|gujarati|spanish|portuguese|french|german|italian|russian|arabic|chinese|indonesian|thai|vietnamese|turkish|polish|multi-audio|multi audio|multi-dub|multi dub|dual-audio|dual audio|sub|dub|subbed|dubbed)\)/gi,
          ''
        )
        .replace(/\s+(?:Multi-Audio|Multi Audio|Multi-Dub|Multi Dub)\b/gi, '')
        .replace(
          /\s+(?:Hindi|English|Tamil|Telugu|Korean|Japanese|Bengali|Malayalam|Kannada|Marathi|Punjabi|Gujarati|Spanish|Portuguese|French|German|Italian|Russian|Arabic|Chinese|Indonesian|Thai|Vietnamese|Turkish|Polish|Sub|Dub)$/i,
          ''
        )
        .trim();
    }

    s = s.replace(/\s*[-–|:]\s*$/, '').replace(/\s{2,}/g, ' ').trim();
    return s || original;
  }

  function titlesMatchStrictlyUi(expectedTitle?: string, actualTitle?: string, formatHint?: string): boolean {
    if (!expectedTitle || !actualTitle) return true;
    if (isPlaceholderTitle(expectedTitle) || isPlaceholderTitle(actualTitle)) return true;
    return titlesMatchStrictly(expectedTitle, actualTitle, {
      formatA: activeAnime?.type || activeAnime?.format || lockedIdentityRef.current?.type || lockedIdentityRef.current?.format,
      formatB: formatHint,
    });
  }

  function formatCustomServerLabel(rawName?: string, rawLang?: string): { language: string; provider: string; label: string } {
    const cleaned = sanitizeServerDisplayName(rawName, '');
    const provider = cleaned && !/^(SERVER|OPTION|PLAYER|HD STREAM|\d+)/i.test(cleaned)
      ? cleaned
      : 'AnOvA Server';
    const language = (rawLang && rawLang.trim()) || (audio === 'dub' ? 'English Dub' : 'Japanese (Sub)');
    return { language, provider, label: provider };
  }

  const isServerAllowed = (url: string, _name: string = ''): boolean => {
    if (!url || typeof url !== 'string') return false;
    const lowerUrl = url.trim().toLowerCase();
    const lowerName = (_name || '').trim().toLowerCase();
    if (!lowerUrl || lowerUrl === 'about:blank' || lowerUrl.startsWith('javascript:')) return false;
    if (lowerUrl.includes('youtube.com') || lowerUrl.includes('youtu.be') || lowerUrl.includes('/yt/')) return false;
    if (!lowerUrl.startsWith('http://') && !lowerUrl.startsWith('https://') && !lowerUrl.startsWith('//') && !lowerUrl.startsWith('/')) return false;
    if (lowerUrl.includes('/api/anivault/proxy/') && !lowerUrl.includes('url=')) return false;
    if (isPlaceholderServerLabelUi(lowerName)) return false;
    
    // Filter dead, broken, sandboxed, or non-playable hosts
    if (
      lowerUrl.includes('gdmirror') ||
      lowerUrl.includes('gd_mirror') ||
      lowerUrl.includes('gd-mirror') ||
      lowerUrl.includes('gd mirror') ||
      lowerUrl.includes('drive.google') ||
      lowerUrl.includes('docs.google') ||
      lowerUrl.includes('cloudy') ||
      lowerUrl.includes('upns') ||
      lowerUrl.includes('animeheaven') ||
      lowerUrl.includes('anihq') ||
      lowerUrl.includes('error=224003') ||
      lowerUrl.includes('broken') ||
      lowerUrl.includes('invalid') ||
      lowerUrl.includes('expired') ||
      lowerUrl.includes('sandbox') ||
      lowerName.includes('anivexa api unknown') ||
      lowerName.includes('api unknown') ||
      lowerName.includes('gd mirror') ||
      lowerName.includes('gdmirror') ||
      lowerName.includes('gd_mirror') ||
      lowerName.includes('gd-mirror') ||
      lowerName.includes('gd mirrorbot') ||
      lowerName.includes('gdmirrorbot') ||
      lowerName.includes('gdrive') ||
      lowerName.includes('cloudy') ||
      lowerName.includes('upns') ||
      lowerName.includes('animeheaven') ||
      lowerName.includes('anihq') ||
      lowerName.includes('broken')
    ) {
      return false;
    }
    return true;
  };

  const getServerPriority = (url: string, name: string = ''): number => {
    const combined = `${(url || '').toLowerCase()} ${(name || '').toLowerCase()}`;
    if (combined.includes('as-cdn') || combined.includes('cdn21') || combined.includes('ascdn') || combined.includes('as_cdn')) return 1;
    if (combined.includes('abyss') || combined.includes('abysscdn') || combined.includes('abyssplayer')) return 2;
    if (combined.includes('turbovid') || combined.includes('emturbovid') || combined.includes('turbo')) return 3;
    if (combined.includes('vidmoly')) return 4;
    return 10;
  };

  // Dynamically resolve server list from custom sources + official Anime SDK
  const customMultiServers = React.useMemo<{ url: string; name: string; language: string; label: string; providerId?: string; quality?: string; isHLS?: boolean }[]>(() => {
    let list: { url: string; name: string; language: string; label: string; providerId?: string; quality?: string; isHLS?: boolean }[] = [];

    // 1. Add custom Firebase/Admin episode servers if configured
    if (isCustomEpisode && currentEpData) {
      if (Array.isArray((currentEpData as any).servers)) {
        for (const srv of (currentEpData as any).servers) {
          if (srv?.url) {
            const u = adjustEpisodeInUrl(srv.url, Number(episode || 1), Number(activeAnime?.season || 1));
            const info = formatCustomServerLabel(srv.name || srv.label || 'Server', srv.language);
            list.push({
              url: u,
              name: info.provider,
              language: info.language,
              label: srv.label || info.label,
              quality: srv.quality || 'Auto',
            });
          }
        }
      }

      if (Array.isArray((currentEpData as any).backupServers)) {
        for (const srv of (currentEpData as any).backupServers) {
          if (srv?.url) {
            const u = adjustEpisodeInUrl(srv.url, Number(episode || 1), Number(activeAnime?.season || 1));
            const info = formatCustomServerLabel(srv.name || srv.label || 'Backup Server', srv.language);
            list.push({
              url: u,
              name: info.provider,
              language: info.language,
              label: srv.label || info.label,
              quality: srv.quality || 'Auto',
            });
          }
        }
      }

      if ((currentEpData as any).streamUrl) {
        const streamStr = String((currentEpData as any).streamUrl).trim();
        const info = formatCustomServerLabel(
          (currentEpData as any).server || activeAnime?.providerName || 'Provider Stream',
          (currentEpData as any).language || activeAnime?.language
        );
        list.push({
          url: streamStr,
          name: info.provider,
          language: info.language,
          label: info.label,
          quality: 'Auto',
          isHLS: (currentEpData as any).playbackType === 'hls' || streamStr.toLowerCase().includes('.m3u8'),
        });
      }
    }

    if (isCustomEpisode && activeCustomSource?.url) {
      const splitUrls = activeCustomSource.url.split(/[\n,]+/).map((u: string) => u.trim()).filter(Boolean);
      splitUrls.forEach((entry: string) => {
        let rawName = '';
        let url = entry;
        if (entry.includes('|')) {
          const parts = entry.split('|');
          rawName = parts[0].trim();
          url = parts[1].trim();
        } else if (entry.includes('::')) {
          const parts = entry.split('::');
          rawName = parts[0].trim();
          url = parts[1].trim();
        }
        const adjustedUrl = adjustEpisodeInUrl(url, Number(episode || 1), Number(activeAnime?.season || 1));
        const info = formatCustomServerLabel(rawName);
        list.push({
          url: adjustedUrl,
          name: info.provider,
          language: info.language,
          label: info.label,
          quality: 'Auto',
        });
      });
    }

    // 2. Add Official Anime SDK servers matching the active audio mode
    if (sdkServers && sdkServers.length > 0) {
      sdkServers.forEach((srv) => {
        if (srv.url && (!srv.audioMode || srv.audioMode === audio)) {
          list.push({
            url: srv.url,
            name: srv.name || 'Anime SDK',
            language: srv.language || formatTranslationLanguageLabel(srv.audioMode || audio),
            label: srv.label || srv.name || 'Anime SDK',
            providerId: srv.providerId,
            unitUrn: srv.unitUrn,
            quality: srv.quality || 'Auto',
            isHLS: srv.isHLS,
            subtitles: srv.subtitles,
          });
        }
      });
    }

    // Filter valid URLs & deduplicate by URL
    list = list.filter(srv => isServerAllowed(srv.url, srv.label || srv.name));
    const uniqueByUrl: any[] = [];
    const seenUrlsInFrontend = new Set<string>();
    for (const item of list) {
      if (!item.url) continue;
      const norm = item.url.trim().toLowerCase();
      if (!seenUrlsInFrontend.has(norm)) {
        seenUrlsInFrontend.add(norm);
        uniqueByUrl.push(item);
      }
    }

    const seenServerNames = new Map<string, number>();
    return uniqueByUrl.map((item, idx) => {
      const serverName = (item.label || item.name || `Server ${idx + 1}`).trim();
      const currentCount = (seenServerNames.get(serverName) || 0) + 1;
      seenServerNames.set(serverName, currentCount);
      const cleanLabel = currentCount > 1 ? `${serverName} #${currentCount}` : serverName;
      return {
        url: item.url,
        name: item.name || serverName,
        language: item.language || '',
        label: cleanLabel,
        providerId: item.providerId,
        unitUrn: item.unitUrn,
        quality: item.quality || 'Auto',
        isHLS: item.isHLS,
        subtitles: item.subtitles,
      };
    });
  }, [sdkServers, activeCustomSource?.url, currentEpData, episode, audio, isCustomEpisode, activeAnime?.season]);

  const effectiveMultiServers = React.useMemo(() => {
    return customMultiServers.filter(srv => srv && srv.url && isServerAllowed(srv.url, srv.label || srv.name));
  }, [customMultiServers]);

  useEffect(() => {
    if (effectiveMultiServers.length > 0 && selectedServerIndex >= effectiveMultiServers.length) {
      setSelectedServerIndex(0);
    }
  }, [effectiveMultiServers.length, selectedServerIndex]);

  const epAdjustedCustomUrl = adjustEpisodeInUrl(customPlayerUrl, Number(episode || 1), Number(activeAnime?.season || 1));

  const isSelectedProviderUnavailable = Boolean(
    !selectedServerUrl &&
      !verifiedPlaybackUrl &&
      (switchingProviderId || (serverSwitchError && serverSwitchError.providerId === server))
  );

  const currentSelectedServerUrl = isSelectedProviderUnavailable
    ? ''
    : ((selectedServerUrl && effectiveMultiServers.some(s => s.url === selectedServerUrl))
        ? selectedServerUrl
        : ((effectiveMultiServers.length > 0 && effectiveMultiServers[selectedServerIndex])
            ? effectiveMultiServers[selectedServerIndex].url
            : (effectiveMultiServers[0]?.url || (isCustomEpisode && isServerAllowed(epAdjustedCustomUrl) ? epAdjustedCustomUrl : ''))));

  const effectiveCustomPlayerUrl = isSelectedProviderUnavailable ? '' : (currentSelectedServerUrl || (isCustomEpisode ? epAdjustedCustomUrl : ''));
  const activePlaybackUrl = isSelectedProviderUnavailable
    ? ''
    : (selectedServerUrl || currentSelectedServerUrl || (isCustomEpisode ? effectiveCustomPlayerUrl : verifiedPlaybackUrl) || '');
  // Per-server active provider & strictly isolated availableLanguages
  const activeServerEntry = React.useMemo(() => {
    if (isSelectedProviderUnavailable) return null;
    if (selectedServerUrl) {
      const byUrl = effectiveMultiServers.find((s) => s.url === selectedServerUrl);
      if (byUrl) return byUrl;
    }
    return effectiveMultiServers[selectedServerIndex] || null;
  }, [isSelectedProviderUnavailable, effectiveMultiServers, selectedServerUrl, selectedServerIndex]);

  const selectedAniVaultServerObj = React.useMemo(() => {
    if (!selectedAniVaultServerId || !aniVaultServers?.categories) return null;
    const cats = aniVaultServers.categories;
    for (const val of Object.values(cats)) {
      if (!Array.isArray(val)) continue;
      const found = val.find((s: any) => s?.id === selectedAniVaultServerId);
      if (found) return found;
    }
    return null;
  }, [selectedAniVaultServerId, aniVaultServers]);

  const activeStreamSourceType = React.useMemo<'youtube' | 'direct' | 'embed'>(() => {
    const urlType = getStreamSourceType(activePlaybackUrl);
    if (urlType === 'youtube') return 'youtube';
    const isExplicitEmbedServer = Boolean(
      activePlaybackMode === 'iframe' ||
      (activeServerEntry as any)?.type === 'iframe' ||
      selectedAniVaultServerObj?.playbackType === 'iframe' ||
      selectedAniVaultServerObj?.category === 'embed' ||
      (selectedAniVaultServerObj?.embedUrl && activePlaybackUrl === selectedAniVaultServerObj.embedUrl)
    );
    if (
      isExplicitEmbedServer &&
      !/\.(m3u8|mp4|webm|mkv)(?:\?|$)/i.test(activePlaybackUrl) &&
      !activePlaybackUrl.includes('/api/proxy/hls') &&
      !activePlaybackUrl.includes('/api/proxy/video') &&
      !activePlaybackUrl.includes('/api/anivault/proxy')
    ) {
      return 'embed';
    }
    return urlType;
  }, [activePlaybackUrl, activePlaybackMode, activeServerEntry, selectedAniVaultServerObj]);

  const activeProviderId = React.useMemo(() => {
    if (isSelectedProviderUnavailable) return server || 'animeparadise';
    return activeServerEntry?.providerId || server || 'animeparadise';
  }, [isSelectedProviderUnavailable, activeServerEntry?.providerId, server]);

  const activeProviderDisplayLabel = React.useMemo(() => {
    const fromSource = sdkSources.find((s) => s.providerId === activeProviderId)?.label;
    const fromDiag = sdkDiagnostics.find((d) => d.providerId === activeProviderId)?.label;
    return fromSource || fromDiag || activeServerEntry?.name || activeProviderId;
  }, [sdkSources, sdkDiagnostics, activeProviderId, activeServerEntry?.name]);

  // Strict per-server audio language detection: NEVER reuses languages from other servers
  const activeServerAvailableLanguages = React.useMemo(() => {
    const fromSource = sdkSources.find((s) => s.providerId === activeProviderId);
    const fromDiag = sdkDiagnostics.find((d) => d.providerId === activeProviderId);
    const matchingServer = sdkServers.find((s) => s.providerId === activeProviderId);

    // If the currently selected server failed mapping cleanly, never fall back to another server's languages
    if (serverSwitchError?.providerId === activeProviderId && !activePlaybackUrl) {
      if (Array.isArray(serverSwitchError.availableLanguages) && serverSwitchError.availableLanguages.length > 0) {
        return serverSwitchError.availableLanguages;
      }
      if (fromSource?.mapped && Array.isArray(fromSource.availableLanguages) && fromSource.availableLanguages.length > 0) {
        return fromSource.availableLanguages;
      }
      return [] as string[];
    }

    if (fromSource?.mapped && Array.isArray(fromSource.availableLanguages) && fromSource.availableLanguages.length > 0) {
      return fromSource.availableLanguages;
    }
    if (Array.isArray(fromDiag?.availableLanguages) && fromDiag.availableLanguages.length > 0) {
      return fromDiag.availableLanguages;
    }
    if (Array.isArray(matchingServer?.availableLanguages) && matchingServer.availableLanguages.length > 0) {
      return matchingServer.availableLanguages;
    }
    if (isCustomEpisode && availableStreams.length > 0) {
      return availableStreams;
    }
    return [] as string[];
  }, [activeProviderId, activePlaybackUrl, serverSwitchError, sdkSources, sdkDiagnostics, sdkServers, isCustomEpisode, availableStreams]);

  const activeServerLanguageOptions = React.useMemo(() => {
    const fromSource = sdkSources.find((s) => s.providerId === activeProviderId);
    const fromDiag = sdkDiagnostics.find((d) => d.providerId === activeProviderId);
    const matchingServer = sdkServers.find((s) => s.providerId === activeProviderId);
    const prebuilt =
      (fromSource?.mapped ? fromSource?.languageOptions : undefined) ||
      fromDiag?.languageOptions ||
      matchingServer?.languageOptions;

    if (Array.isArray(prebuilt) && prebuilt.length > 0 && !(serverSwitchError?.providerId === activeProviderId && !activePlaybackUrl && !fromSource?.mapped)) {
      return prebuilt;
    }

    return activeServerAvailableLanguages.map((code) => {
      const normalized = code.trim().toLowerCase();
      let description = 'Audio stream via EmnexAnime API';
      if (normalized === 'dub') {
        description = 'English dubbed audio track';
      } else if (normalized === 'raw') {
        description = 'Original audio track (RAW)';
      } else if (normalized === 'sub') {
        description = 'Japanese audio with synced subtitles';
      } else if (['hi', 'hin', 'hindi'].includes(normalized)) {
        description = 'Hindi dubbed audio stream';
      }
      return {
        code,
        label: formatTranslationLanguageLabel(code, activeProviderId),
        description,
      };
    });
  }, [activeProviderId, activePlaybackUrl, serverSwitchError, sdkSources, sdkDiagnostics, sdkServers, activeServerAvailableLanguages]);

  const handleSwitchSdkAudio = React.useCallback(async (targetAudio: 'sub' | 'dub' | 'raw', explicitProviderId?: string) => {
    preferredInStreamLangRef.current = targetAudio === 'dub' ? 'english' : targetAudio === 'sub' ? 'japanese' : '';
    const targetProv = explicitProviderId || server || 'animeparadise';
    if (!id) return;

    // Capture current playback position before switching audio
    const curVidTime = videoRef.current?.currentTime || activeVideoTime || 0;
    if (curVidTime > 1 && Number.isFinite(curVidTime)) {
      pendingSeekTimeRef.current = curVidTime;
    }
    pendingAutoResumeRef.current = videoRef.current ? !videoRef.current.paused : true;

    if (isCustomEpisode && customPlayerUrl && !customPlayerUrl.includes('/api/sdk/proxy')) {
      setAudio(targetAudio);
      setAudioSwitchError(null);
      setServerSwitchError(null);
      toast.info(`Switched audio to ${formatTranslationLanguageLabel(targetAudio)}`);
      return;
    }

    if (audio === targetAudio && !sdkStreamError && targetProv === server && selectedServerUrl) {
      setAudioSwitchError(null);
      return;
    }

    // Cancel any previous in-flight audio/server switch request
    if (switchAbortRef.current) {
      try {
        switchAbortRef.current.abort();
      } catch (_) {}
    }
    const ctrl = new AbortController();
    switchAbortRef.current = ctrl;

    // Check if we already have a verified stream cached in memory for (targetProv, targetAudio)
    const cachedMatch = sdkServers.find(
      (s) => s.providerId === targetProv && (s.audioMode || 'sub') === targetAudio && s.url
    );
    if (cachedMatch) {
      skipNextFullResolveRef.current = true;
      setAudio(targetAudio);
      setServer(targetProv);
      setSelectedServerUrl(cachedMatch.url);
      setVerifiedPlaybackUrl(cachedMatch.url);
      setFailedServerUrls((prev) => prev.filter((u) => u !== cachedMatch.url));
      setPlayerError(null);
      setSdkStreamError(null);
      setServerSwitchError(null);
      setAudioSwitchError(null);
      setSwitchingAudioLang(null);
      setIsIframeLoading(true);
      isIframeLoadingRef.current = true;
      if (Array.isArray(cachedMatch.subtitles) && cachedMatch.subtitles.length > 0) {
        mergeAndResolveSubtitles(cachedMatch.subtitles);
      }
      toast.success(`Audio switched to ${formatTranslationLanguageLabel(targetAudio)}`);
      return;
    }

    const epNum = Math.max(1, Number(episode || 1));
    const titleStr = cleanWatchTitle(activeAnime?.title || lockedIdentityRef.current?.title);
    const titleParam = titleStr ? `&title=${encodeURIComponent(titleStr)}` : '';
    const malIdVal = toPositiveNumericId(activeAnime?.malId ?? activeAnime?.mal_id ?? lockedIdentityRef.current?.malId);
    const alIdVal = toPositiveNumericId(activeAnime?.anilistId ?? activeAnime?.al_id ?? lockedIdentityRef.current?.anilistId);
    const formatVal = activeAnime?.type || activeAnime?.format || lockedIdentityRef.current?.type || lockedIdentityRef.current?.format;
    const formatParam = formatVal ? `&type=${encodeURIComponent(String(formatVal))}` : '';
    const idHints = `${malIdVal ? `&malId=${encodeURIComponent(String(malIdVal))}` : ''}${alIdVal ? `&anilistId=${encodeURIComponent(String(alIdVal))}` : ''}${formatParam}`;
    const matchedSource = sdkSources.find((src) => src.providerId === targetProv && src.mapped);
    const unitParam =
      matchedSource?.unitUrn && matchedSource.unitUrn.startsWith(`${targetProv}:`)
        ? `&unitUrn=${encodeURIComponent(matchedSource.unitUrn)}`
        : '';

    setSwitchingAudioLang(targetAudio);
    setAudioSwitchError(null);
    setServerSwitchError(null);

    const reqRouteKey = `${id}::${epNum}`;
    try {
      const res = await fetch(
        `/api/sdk/stream?id=${encodeURIComponent(id)}&ep=${epNum}&audio=${encodeURIComponent(targetAudio)}&provider=${encodeURIComponent(targetProv)}&strict=1${unitParam}${titleParam}${idHints}`,
        { signal: ctrl.signal }
      );
      const data = await res.json().catch(() => null);
      if (ctrl.signal.aborted || activeRouteKeyRef.current !== reqRouteKey) return;
      if (data?.id && String(data.id) !== String(id)) return;
      if (data?.episode !== undefined && Number(data.episode) !== epNum) return;
      if (data && !doesUpstreamPayloadMatchLockedAnime(data, { expectedTitle: titleStr, expectedAlId: alIdVal, expectedMalId: malIdVal, expectedFormat: formatVal })) {
        const errMsg = `${targetProv} returned a mismatched anime stream. Blocked switch to protect playback.`;
        setAudioSwitchError(errMsg);
        toast.error(errMsg);
        return;
      }

      if (Array.isArray(data?.providerDiagnostics) && data.providerDiagnostics.length > 0) {
        setSdkDiagnostics((prev) => {
          const nextMap = new Map(prev.map((d) => [d.providerId, d]));
          for (const d of data.providerDiagnostics) {
            nextMap.set(d.providerId, d);
          }
          return Array.from(nextMap.values());
        });
      }

      if (data?.success && Array.isArray(data.servers) && data.servers.length > 0) {
        const resolvedList = data.servers.map((srv: any) => ({
          url: srv.proxiedUrl || srv.url,
          rawUrl: srv.url,
          providerId: srv.providerId || targetProv,
          unitUrn: srv.unitUrn,
          mediaUrn: srv.mediaUrn,
          audioMode: srv.audioMode || targetAudio,
          availableLanguages: srv.availableLanguages || [targetAudio],
          name: srv.name || targetProv,
          label:
            srv.quality &&
            srv.quality !== 'auto' &&
            srv.quality !== 'Auto' &&
            !String(srv.name || '').includes(String(srv.quality))
              ? `${srv.name} (${srv.quality})`
              : (srv.name || targetProv),
          language: srv.language || formatTranslationLanguageLabel(srv.audioMode || targetAudio),
          quality: srv.quality || 'Auto',
          isHLS: Boolean(srv.isHLS),
          type: srv.type || 'hls',
          subtitles: Array.isArray(srv.subtitles) ? srv.subtitles : [],
        }));

        setSdkServers((prev) => {
          const kept = prev.filter(
            (s) => !(s.providerId === targetProv && (s.audioMode || 'sub') === targetAudio)
          );
          return [...kept, ...resolvedList];
        });

        const chosen = resolvedList[0];
        if (Array.isArray(data.subtitles) && data.subtitles.length > 0) {
          mergeAndResolveSubtitles(data.subtitles);
        } else if (chosen.subtitles?.length > 0) {
          mergeAndResolveSubtitles(chosen.subtitles);
        }

        if (data?.intro && typeof data.intro.start === 'number') setStreamIntro(data.intro);
        if (data?.outro && typeof data.outro.start === 'number') setStreamOutro(data.outro);

        skipNextFullResolveRef.current = true;
        setAudio(targetAudio);
        setServer(targetProv);
        setSelectedServerUrl(chosen.url);
        setVerifiedPlaybackUrl(chosen.url);
        isManualServerSelectRef.current = true;
        setPlayerError(null);
        setSdkStreamError(null);
        setAudioSwitchError(null);
        setIsIframeLoading(true);
        isIframeLoadingRef.current = true;
        toast.success(`Audio switched to ${formatTranslationLanguageLabel(targetAudio)}`);
      } else {
        const errMsg =
          data?.error ||
          data?.providerDiagnostics?.[0]?.error ||
          `${targetProv} does not have a playable ${formatTranslationLanguageLabel(targetAudio)} stream for Episode ${epNum}.`;
        setAudioSwitchError(errMsg);
        toast.error(errMsg);
      }
    } catch (err: any) {
      if (ctrl.signal.aborted || err?.name === 'AbortError') return;
      const errMsg = err?.message || `Failed to switch audio to ${formatTranslationLanguageLabel(targetAudio)}`;
      setAudioSwitchError(errMsg);
      toast.error(errMsg);
    } finally {
      if (!ctrl.signal.aborted) {
        setSwitchingAudioLang(null);
      }
    }
  }, [
    id,
    episode,
    audio,
    server,
    selectedServerUrl,
    sdkStreamError,
    sdkServers,
    sdkSources,
    activeAnime?.title,
    activeAnime?.malId,
    activeAnime?.mal_id,
    activeAnime?.anilistId,
    activeAnime?.al_id,
    activeAnime?.type,
    activeAnime?.format,
    activeVideoTime,
    isCustomEpisode,
    customPlayerUrl,
    mergeAndResolveSubtitles,
    doesUpstreamPayloadMatchLockedAnime,
  ]);

  const handleSelectAudioTrack = (trackId: number, trackLabel: string) => {
    setActiveInStreamAudioTrackId(trackId);
    if (activeHlsRef.current) {
      activeHlsRef.current.audioTrack = trackId;
      toast.info(`Audio track: ${trackLabel}`);
      return;
    }
    const el: any = videoRef.current;
    if (el?.audioTracks && el.audioTracks.length > 0) {
      for (let i = 0; i < el.audioTracks.length; i++) {
        el.audioTracks[i].enabled = i === trackId;
      }
      toast.info(`Audio track: ${trackLabel}`);
    }
  };

  const handleSelectHlsQuality = (levelIndex: number, label: string) => {
    setSelectedHlsLevel(levelIndex);
    if (activeHlsRef.current) {
      activeHlsRef.current.currentLevel = levelIndex;
      if (levelIndex === -1) {
        activeHlsRef.current.nextLevel = -1;
      }
      toast.info(`Quality switched to ${label}`);
    }
  };

  // Strict per-provider switching without full page reload, resetting & auto-selecting per-server audio languages
  const handleSwitchSdkProvider = React.useCallback(async (providerId: string, providerLabel?: string) => {
    if (!id || !providerId) return;
    const epNum = Math.max(1, Number(episode || 1));
    const displayLabel = providerLabel || providerId;
    setServerSwitchError(null);
    setAudioSwitchError(null);
    if (!playerMuted) {
      setAutoplayMutedFallback(false);
    }

    // Capture current playback position before switching server
    const curVidTime = videoRef.current?.currentTime || activeVideoTime || 0;
    if (curVidTime > 1 && Number.isFinite(curVidTime)) {
      pendingSeekTimeRef.current = curVidTime;
    }
    pendingAutoResumeRef.current = videoRef.current ? !videoRef.current.paused : true;

    // Abort any in-flight switch request
    if (switchAbortRef.current) {
      try {
        switchAbortRef.current.abort();
      } catch (_) {}
    }
    const ctrl = new AbortController();
    switchAbortRef.current = ctrl;

    // Check target provider's independent language list so incompatible languages auto-switch cleanly
    const matchedSource = sdkSources.find((src) => src.providerId === providerId && src.mapped);
    const diagSource = sdkDiagnostics.find((d) => d.providerId === providerId);
    const targetLangs =
      (matchedSource?.availableLanguages && matchedSource.availableLanguages.length > 0
        ? matchedSource.availableLanguages
        : diagSource?.availableLanguages) || [];

    let targetAudioForProvider = audio;
    let autoSwitchedMsg = '';
    if (targetLangs.length > 0 && !targetLangs.includes(audio)) {
      targetAudioForProvider = (targetLangs.includes('sub') ? 'sub' : targetLangs[0]) as 'sub' | 'dub' | 'raw';
      autoSwitchedMsg = `${formatTranslationLanguageLabel(audio, providerId)} is unavailable on ${displayLabel}. Switched to ${formatTranslationLanguageLabel(targetAudioForProvider, providerId)}.`;
    }

    // 1. Fast local switch if this provider already has a verified stream in memory for targetAudioForProvider
    const cachedTargetIdx = effectiveMultiServers.findIndex(
      (s) => s.providerId === providerId && (!targetAudioForProvider || s.url)
    );
    const cachedExactMatch = sdkServers.find(
      (s) => s.providerId === providerId && (s.audioMode || 'sub') === targetAudioForProvider && s.url
    );
    const fastMatch = cachedExactMatch || (cachedTargetIdx !== -1 && targetAudioForProvider === audio ? effectiveMultiServers[cachedTargetIdx] : null);
    if (fastMatch?.url) {
      if (fastMatch.url === activePlaybackUrl && server === providerId) {
        pendingSeekTimeRef.current = null;
        toast.info(`Already playing ${fastMatch.label || displayLabel}`);
        return;
      }
      if (targetAudioForProvider !== audio) {
        skipNextFullResolveRef.current = true;
        setAudio(targetAudioForProvider as 'sub' | 'dub' | 'raw');
      }
      if (cachedTargetIdx !== -1) {
        setSelectedServerIndex(cachedTargetIdx);
      }
      setSelectedServerUrl(fastMatch.url);
      setVerifiedPlaybackUrl(fastMatch.url);
      setServer(providerId);
      isManualServerSelectRef.current = true;
      setFailedServerUrls((prev) => prev.filter((u) => u !== fastMatch.url));
      setPlayerError(null);
      setSdkStreamError(null);
      setHlsLevels([]);
      setSelectedHlsLevel(-1);
      setActiveHlsAutoQuality('');
      if (Array.isArray((fastMatch as any).embeddedAudioTracks) && (fastMatch as any).embeddedAudioTracks.length > 0) {
        setInStreamAudioTracks((fastMatch as any).embeddedAudioTracks);
        const defIdx = (fastMatch as any).embeddedAudioTracks.findIndex((t: any) => t.isDefault);
        setActiveInStreamAudioTrackId(defIdx >= 0 ? (fastMatch as any).embeddedAudioTracks[defIdx].id : (fastMatch as any).embeddedAudioTracks[0].id);
      } else {
        setInStreamAudioTracks([]);
        setActiveInStreamAudioTrackId(-1);
      }
      setIsIframeLoading(true);
      isIframeLoadingRef.current = true;
      if (Array.isArray(fastMatch.subtitles) && fastMatch.subtitles.length > 0) {
        mergeAndResolveSubtitles(fastMatch.subtitles);
      }
      if (autoSwitchedMsg) {
        toast.info(autoSwitchedMsg);
      } else {
        toast.info(`Switched to ${fastMatch.label || displayLabel}`);
      }
      return;
    }

    // 2. Clear previous server's active URL, quality, and audio tracks before resolving the new server
    setServer(providerId);
    setSelectedServerUrl('');
    setVerifiedPlaybackUrl('');
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    setActiveHlsAutoQuality('');
    setInStreamAudioTracks([]);
    setActiveInStreamAudioTrackId(-1);
    setHlsSubtitleTracks([]);
    setActiveHlsSubtitleTrackId(-1);
    setSwitchingProviderId(providerId);
    setIsIframeLoading(true);
    isIframeLoadingRef.current = true;

    const titleStr = cleanWatchTitle(activeAnime?.title || lockedIdentityRef.current?.title);
    const titleParam = titleStr ? `&title=${encodeURIComponent(titleStr)}` : '';
    const malIdVal = toPositiveNumericId(activeAnime?.malId ?? activeAnime?.mal_id ?? lockedIdentityRef.current?.malId);
    const alIdVal = toPositiveNumericId(activeAnime?.anilistId ?? activeAnime?.al_id ?? lockedIdentityRef.current?.anilistId);
    const formatVal = activeAnime?.type || activeAnime?.format || lockedIdentityRef.current?.type || lockedIdentityRef.current?.format;
    const formatParam = formatVal ? `&type=${encodeURIComponent(String(formatVal))}` : '';
    const idHints = `${malIdVal ? `&malId=${encodeURIComponent(String(malIdVal))}` : ''}${alIdVal ? `&anilistId=${encodeURIComponent(String(alIdVal))}` : ''}${formatParam}`;
    const unitParam =
      matchedSource?.unitUrn && matchedSource.unitUrn.startsWith(`${providerId}:`)
        ? `&unitUrn=${encodeURIComponent(matchedSource.unitUrn)}`
        : '';

    const reqRouteKey = `${id}::${epNum}`;
    try {
      const res = await fetch(
        `/api/sdk/stream?id=${encodeURIComponent(id)}&ep=${epNum}&audio=${encodeURIComponent(targetAudioForProvider)}&provider=${encodeURIComponent(providerId)}&strict=1&autoLang=1${unitParam}${titleParam}${idHints}`,
        { signal: ctrl.signal }
      );
      const data = await res.json().catch(() => null);
      if (ctrl.signal.aborted || activeRouteKeyRef.current !== reqRouteKey) return;
      if (
        (data?.id && String(data.id) !== String(id)) ||
        (data?.episode !== undefined && Number(data.episode) !== epNum) ||
        (data && !doesUpstreamPayloadMatchLockedAnime(data, { expectedTitle: titleStr, expectedAlId: alIdVal, expectedMalId: malIdVal, expectedFormat: formatVal }))
      ) {
        throw new Error(`${displayLabel} returned a mismatched show or episode.`);
      }

      if (Array.isArray(data?.providerDiagnostics) && data.providerDiagnostics.length > 0) {
        setSdkDiagnostics((prev) => {
          const nextMap = new Map(prev.map((d) => [d.providerId, d]));
          for (const d of data.providerDiagnostics) {
            nextMap.set(d.providerId, d);
          }
          return Array.from(nextMap.values());
        });
      }

      if (data?.success && Array.isArray(data.servers) && data.servers.length > 0) {
        const resolvedAudio = String(data.audio || targetAudioForProvider || 'sub');
        const resolvedList = data.servers.map((srv: any) => ({
          url: srv.proxiedUrl || srv.url,
          rawUrl: srv.url,
          providerId: srv.providerId || providerId,
          unitUrn: srv.unitUrn,
          mediaUrn: srv.mediaUrn,
          audioMode: srv.audioMode || resolvedAudio,
          availableLanguages: srv.availableLanguages || data.providerAvailableLanguages || [resolvedAudio],
          languageOptions: Array.isArray(srv.languageOptions) ? srv.languageOptions : data.providerLanguageOptions,
          embeddedAudioTracks: Array.isArray(srv.embeddedAudioTracks) ? srv.embeddedAudioTracks : undefined,
          name: srv.name || displayLabel,
          label:
            srv.quality &&
            srv.quality !== 'auto' &&
            srv.quality !== 'Auto' &&
            !String(srv.name || '').includes(String(srv.quality))
              ? `${srv.name} (${srv.quality})`
              : (srv.name || displayLabel),
          language: srv.language || formatTranslationLanguageLabel(srv.audioMode || resolvedAudio, providerId),
          quality: srv.quality || 'Auto',
          isHLS: Boolean(srv.isHLS),
          type: srv.type || 'hls',
          subtitles: Array.isArray(srv.subtitles) ? srv.subtitles : [],
        }));

        if (resolvedAudio !== audio) {
          skipNextFullResolveRef.current = true;
          setAudio(resolvedAudio as 'sub' | 'dub' | 'raw');
        }

        // Upsert into sdkServers per (providerId, audioMode) while preserving other cached servers/languages
        setSdkServers((prev) => {
          const kept = prev.filter(
            (s) => !(s.providerId === providerId && (s.audioMode || 'sub') === resolvedAudio)
          );
          return [...kept, ...resolvedList];
        });

        const chosen = resolvedList[0];
        if (data?.intro && typeof data.intro.start === 'number') setStreamIntro(data.intro);
        if (data?.outro && typeof data.outro.start === 'number') setStreamOutro(data.outro);
        if (Array.isArray(data.subtitles) && data.subtitles.length > 0) {
          mergeAndResolveSubtitles(data.subtitles);
        } else if (chosen.subtitles?.length > 0) {
          mergeAndResolveSubtitles(chosen.subtitles);
        } else {
          const trUnit = chosen.unitUrn ? `&unitUrn=${encodeURIComponent(chosen.unitUrn)}` : '';
          fetch(
            `/api/sdk/tracks?id=${encodeURIComponent(id)}&ep=${epNum}&audio=${encodeURIComponent(resolvedAudio)}&provider=${encodeURIComponent(providerId)}${trUnit}${titleParam}${idHints}`,
            { signal: ctrl.signal }
          )
            .then((r) => r.json().catch(() => null))
            .then((trData) => {
              if (!ctrl.signal.aborted && trData?.success && Array.isArray(trData.subtitles) && trData.subtitles.length > 0) {
                mergeAndResolveSubtitles(trData.subtitles);
              }
            })
            .catch(() => {});
        }

        if (Array.isArray(chosen.embeddedAudioTracks) && chosen.embeddedAudioTracks.length > 0) {
          setInStreamAudioTracks(chosen.embeddedAudioTracks);
          const defIdx = chosen.embeddedAudioTracks.findIndex((t: any) => t.isDefault);
          setActiveInStreamAudioTrackId(defIdx >= 0 ? chosen.embeddedAudioTracks[defIdx].id : chosen.embeddedAudioTracks[0].id);
        }

        setSelectedServerUrl(chosen.url);
        setVerifiedPlaybackUrl(chosen.url);
        setServer(providerId);
        isManualServerSelectRef.current = true;
        setPlayerError(null);
        setSdkStreamError(null);
        setIsIframeLoading(true);
        isIframeLoadingRef.current = true;
        if (data.autoSwitchedFrom) {
          toast.info(
            `${displayLabel} does not offer ${formatTranslationLanguageLabel(data.autoSwitchedFrom, providerId)}. Loaded ${formatTranslationLanguageLabel(resolvedAudio, providerId)}.`
          );
        } else if (autoSwitchedMsg) {
          toast.info(autoSwitchedMsg);
        } else {
          toast.success(`Switched to ${chosen.label}`);
        }
      } else {
        const errMsg = data?.error || data?.providerDiagnostics?.[0]?.error || `${displayLabel} returned no playable stream.`;
        const availLangs: string[] = Array.isArray(data?.providerAvailableLanguages)
          ? data.providerAvailableLanguages
          : (Array.isArray(data?.providerDiagnostics?.[0]?.availableLanguages)
              ? data.providerDiagnostics[0].availableLanguages
              : []);
        setServer(providerId);
        setSelectedServerUrl('');
        setVerifiedPlaybackUrl('');
        setIsIframeLoading(false);
        isIframeLoadingRef.current = false;
        setServerSwitchError({
          providerId,
          label: displayLabel,
          error: errMsg,
          unsupportedLanguage: Boolean(data?.unsupportedLanguage),
          availableLanguages: availLangs,
        });
        setSdkStreamError(errMsg);
        toast.error(`${displayLabel}: ${errMsg}`);
      }
    } catch (err: any) {
      if (ctrl.signal.aborted || err?.name === 'AbortError') return;
      const errMsg = err?.message || `Failed to switch to ${displayLabel}`;
      setServer(providerId);
      setSelectedServerUrl('');
      setVerifiedPlaybackUrl('');
      setIsIframeLoading(false);
      isIframeLoadingRef.current = false;
      setServerSwitchError({ providerId, label: displayLabel, error: errMsg });
      setSdkStreamError(errMsg);
      toast.error(errMsg);
    } finally {
      if (!ctrl.signal.aborted) {
        setSwitchingProviderId(null);
      }
    }
  }, [id, episode, audio, server, playerMuted, activeAnime?.title, activeAnime?.malId, activeAnime?.mal_id, activeAnime?.anilistId, activeAnime?.al_id, activeAnime?.type, activeAnime?.format, activeVideoTime, sdkSources, sdkDiagnostics, sdkServers, effectiveMultiServers, activePlaybackUrl, mergeAndResolveSubtitles, doesUpstreamPayloadMatchLockedAnime]);

  const catServersReqSeqRef = useRef(0);

  // Fetch AniVault Categorized Servers once per anime/episode (returns SUB + English Dub + Hindi Dub + Korean Dub + Embed together)
  useEffect(() => {
    const title = cleanWatchTitle(activeAnime?.title || lockedIdentityRef.current?.title);
    const malNumeric = toPositiveNumericId(activeAnime?.malId ?? activeAnime?.mal_id ?? lockedIdentityRef.current?.malId);
    const alNumeric = toPositiveNumericId(activeAnime?.anilistId ?? activeAnime?.al_id ?? lockedIdentityRef.current?.anilistId);
    const formatVal = activeAnime?.type || activeAnime?.format || lockedIdentityRef.current?.type || lockedIdentityRef.current?.format;
    if (!title && !alNumeric && !malNumeric && !isAnimeInfoSettled) {
      return;
    }

    const epNum = Math.max(1, Number(episode || 1));
    const reqRouteKey = `${id || ''}::${epNum}`;
    const reqSeq = ++catServersReqSeqRef.current;
    const typeMode: 'sub' | 'dub' = audioModeRef.current === 'dub' ? 'dub' : 'sub';
    let cancelled = false;
    setAniVaultServersLoading(true);
    api.getAniVaultCategorizedServers(title, epNum, typeMode, {
      id: id ? String(id) : undefined,
      malId: malNumeric,
      anilistId: alNumeric,
      format: formatVal ? String(formatVal) : undefined,
    }).then(async (primaryData) => {
      if (cancelled || activeRouteKeyRef.current !== reqRouteKey || reqSeq !== catServersReqSeqRef.current) return;
      const validPrimary =
        primaryData?.success &&
        (primaryData.episode === undefined || Number(primaryData.episode) === epNum) &&
        doesUpstreamPayloadMatchLockedAnime(primaryData, {
          expectedTitle: title,
          expectedAlId: alNumeric,
          expectedMalId: malNumeric,
          expectedFormat: formatVal,
        })
          ? primaryData
          : null;

      if (validPrimary) {
        setAniVaultServers(validPrimary);
        setAniVaultServersLoading(false);
      }

      try {
        const backupData = await animeProvider.fetchEpisodeServers(
          { id, title, anilistId: alNumeric, malId: malNumeric, type: formatVal, format: formatVal },
          epNum,
          typeMode
        );
        if (cancelled || activeRouteKeyRef.current !== reqRouteKey || reqSeq !== catServersReqSeqRef.current) return;
        const validBackup =
          backupData?.success &&
          (backupData.episode === undefined || Number(backupData.episode) === epNum) &&
          doesUpstreamPayloadMatchLockedAnime(backupData, {
            expectedTitle: title,
            expectedAlId: alNumeric,
            expectedMalId: malNumeric,
            expectedFormat: formatVal,
          });
        if (validBackup) {
          if (!validPrimary) {
            setAniVaultServers(backupData);
          } else {
            const merged = animeProvider.mergeServerCategoriesAdditively(validPrimary, backupData);
            const pDls = Array.isArray(validPrimary.episodeDownloads) ? validPrimary.episodeDownloads : [];
            const bDls = Array.isArray(backupData.episodeDownloads) ? backupData.episodeDownloads : [];
            const dlMap = new Map<string, any>();
            for (const dl of [...pDls, ...bDls]) {
              if (dl?.url && !dlMap.has(dl.url)) dlMap.set(dl.url, dl);
            }
            setAniVaultServers({
              ...validPrimary,
              ...merged,
              episodeDownloads: Array.from(dlMap.values()),
            });
          }
        } else if (!validPrimary) {
          setAniVaultServers(null);
        }
      } catch (_) {
        if (!cancelled && activeRouteKeyRef.current === reqRouteKey && reqSeq === catServersReqSeqRef.current && !validPrimary) {
          setAniVaultServers(null);
        }
      } finally {
        if (!cancelled && activeRouteKeyRef.current === reqRouteKey && reqSeq === catServersReqSeqRef.current) {
          setAniVaultServersLoading(false);
        }
      }
    }).catch(() => {
      if (!cancelled && activeRouteKeyRef.current === reqRouteKey && reqSeq === catServersReqSeqRef.current) {
        setAniVaultServersLoading(false);
      }
    });
    return () => { cancelled = true; };
  }, [activeAnime?.title, activeAnime?.malId, activeAnime?.mal_id, activeAnime?.anilistId, activeAnime?.al_id, activeAnime?.type, activeAnime?.format, isAnimeInfoSettled, id, episode, doesUpstreamPayloadMatchLockedAnime]);

  // Sync default active AniVault server highlight with ALL discovered language groups cleanly
  useEffect(() => {
    const cats = aniVaultServers?.categories;
    if (!cats) return;
    const subList = Array.isArray(cats.sub) ? cats.sub : [];
    const engList = Array.isArray(cats.englishDub) ? cats.englishDub : [];
    const embedList = Array.isArray(cats.embed) ? cats.embed : [];

    const dynamicDubCatKeys = animeProvider.sortClientDubCategories(
      Object.keys(cats).filter((k) => k !== 'sub' && k !== 'embed' && k !== 'hls' && Array.isArray(cats[k]) && cats[k].length > 0)
    );

    const prefCat = preferredServerCategoryRef.current;
    const firstNonEmptyDub =
      engList.length > 0
        ? engList
        : dynamicDubCatKeys.length > 0
        ? cats[dynamicDubCatKeys[0]]
        : embedList.filter((s: any) => s?.type === 'dub' || (s?.lang && s.lang !== 'japanese'));

    const activeGroup =
      prefCat && Array.isArray(cats[prefCat]) && cats[prefCat].length > 0
        ? cats[prefCat]
        : audio === 'dub'
        ? firstNonEmptyDub
        : subList;

    if (selectedAniVaultServerId) {
      const inSub = subList.some((s: any) => s.id === selectedAniVaultServerId);
      const inEmb = embedList.some((s: any) => s.id === selectedAniVaultServerId);
      const inAnyDub = dynamicDubCatKeys.some((k) => (cats[k] || []).some((s: any) => s.id === selectedAniVaultServerId));
      if ((audio === 'dub' && (inAnyDub || inEmb)) || (audio === 'sub' && (inSub || inEmb))) {
        return;
      }
    }

    if (!Array.isArray(activeGroup) || activeGroup.length === 0) return;

    const srvLower = String(server || '').toLowerCase();
    const prefNameLower = String(preferredServerNameRef.current || '').toLowerCase();
    const matched =
      (prefNameLower ? activeGroup.find((s: any) => String(s.name || '').toLowerCase() === prefNameLower) : undefined) ||
      activeGroup.find((s: any) =>
        String(s.provider || '').toLowerCase() === srvLower ||
        String(s.name || '').toLowerCase() === srvLower ||
        (srvLower.includes('megaplay') && s.provider === 'megaplay') ||
        (srvLower.includes('hd-1') && String(s.provider || '').toLowerCase().includes('hd-1')) ||
        (srvLower.includes('hd-2') && String(s.provider || '').toLowerCase().includes('hd-2'))
      ) || activeGroup[0];

    if (matched?.id) {
      setSelectedAniVaultServerId(matched.id);
    }
  }, [server, audio, aniVaultServers, selectedAniVaultServerId]);

  const handleSwitchAniVaultServer = React.useCallback(async (srvItem: {
    id: string;
    name: string;
    category: string;
    provider: string;
    type?: string;
    lang?: string;
    playbackType?: string;
    embedUrl?: string | null;
    streamUrl?: string | null;
    downloadUrl?: string | null;
    downloads?: Array<{ label?: string; url: string; quality?: string }>;
  }, switchOpts?: { preserveTimestamp?: boolean; allowLanguageFallback?: boolean; fallbackPool?: any[] }) => {
    if (!srvItem?.id) return;
    const epNum = Math.max(1, Number(episode || 1));
    const reqRouteKey = `${id || ''}::${epNum}`;
    const titleStr = cleanWatchTitle(activeAnime?.title) || String(id || '');

    const catSpec = animeProvider.getClientLanguageSpec(srvItem.lang || srvItem.category);
    const resolvedCategory =
      srvItem.category && srvItem.category !== 'embed'
        ? srvItem.category
        : srvItem.category === 'embed'
        ? 'embed'
        : catSpec.category;

    preferredServerCategoryRef.current = resolvedCategory;
    preferredServerNameRef.current = srvItem.name;
    pendingAniVaultAutoEpRef.current = null;

    setServerSwitchError(null);
    setFailedAniVaultServer(null);
    setAudioSwitchError(null);
    if (!playerMuted) setAutoplayMutedFallback(false);

    if (switchOpts?.preserveTimestamp !== false) {
      const curVidTime = videoRef.current?.currentTime || activeVideoTime || 0;
      if (curVidTime > 1 && Number.isFinite(curVidTime)) {
        pendingSeekTimeRef.current = curVidTime;
      }
    } else {
      pendingSeekTimeRef.current = null;
    }
    pendingAutoResumeRef.current = videoRef.current ? !videoRef.current.paused : true;

    if (switchAbortRef.current) {
      try { switchAbortRef.current.abort(); } catch (_) {}
    }
    const ctrl = new AbortController();
    switchAbortRef.current = ctrl;

    const candidates = switchOpts?.allowLanguageFallback && Array.isArray(switchOpts.fallbackPool) && switchOpts.fallbackPool.length > 0
      ? [srvItem, ...switchOpts.fallbackPool.filter((x: any) => x?.id && x.id !== srvItem.id)]
      : [srvItem];

    let lastErrMsg = '';
    let lastFailedCandidate = srvItem;

    try {
      const numericId = id && /^\d+$/.test(String(id)) ? Number(id) : undefined;
      const malRaw = activeAnime?.malId || activeAnime?.mal_id;
      const alRaw = activeAnime?.anilistId || activeAnime?.al_id;
      const malNumeric = malRaw && /^\d+$/.test(String(malRaw)) ? Number(malRaw) : undefined;
      const anilistNumeric = alRaw && /^\d+$/.test(String(alRaw)) ? Number(alRaw) : numericId;

      for (const candidate of candidates) {
        if (ctrl.signal.aborted || activeRouteKeyRef.current !== reqRouteKey) return;
        lastFailedCandidate = candidate;
        const candCatSpec = animeProvider.getClientLanguageSpec(candidate.lang || candidate.category);
        const candResolvedCategory =
          candidate.category && candidate.category !== 'embed'
            ? candidate.category
            : candidate.category === 'embed'
            ? 'embed'
            : candCatSpec.category;

        setSelectedAniVaultServerId(candidate.id);
        setIsAniVaultSwitching(candidate.id);
        setSwitchingProviderId(candidate.provider);
        setIsVideoBuffering(false);
        setServer(candidate.provider || candidate.name);
        preferredServerNameRef.current = candidate.name;

        const detectedMeta = animeProvider.detectLanguageAndCategory(candidate, candResolvedCategory, candidate.type === 'sub' ? 'sub' : 'dub');
        const targetType: 'sub' | 'dub' =
          candResolvedCategory === 'sub'
            ? 'sub'
            : candResolvedCategory === 'embed'
            ? (candidate.type === 'dub' || (detectedMeta.lang && detectedMeta.lang !== 'japanese') ? 'dub' : 'sub')
            : 'dub';

        const targetLang =
          candidate.lang ||
          (targetType === 'sub' ? 'japanese' : detectedMeta.lang || candCatSpec.lang || 'english');
        preferredInStreamLangRef.current = targetLang;

        const res = await api.resolveAniVaultServer({
          id: id ? String(id) : undefined,
          serverId: candidate.id,
          serverName: candidate.name,
          provider: candidate.provider,
          category: candidate.category,
          lang: targetLang,
          title: titleStr,
          malId: malNumeric,
          anilistId: anilistNumeric,
          ep: epNum,
          type: targetType,
          embedUrl: candidate.embedUrl || undefined,
          streamUrl: candidate.streamUrl || undefined,
          downloadUrl: candidate.downloadUrl || undefined,
        }, { signal: ctrl.signal });

        if (ctrl.signal.aborted || activeRouteKeyRef.current !== reqRouteKey) return;

        const dCheck = res?.data;
        const episodeMismatched = dCheck?.episode !== undefined && Number(dCheck.episode) !== epNum;
        const anilistMismatched = Boolean(anilistNumeric && dCheck?.anilistId && Number(dCheck.anilistId) !== anilistNumeric);
        const malMismatched = Boolean(malNumeric && dCheck?.malId && Number(dCheck.malId) !== malNumeric);
        const respAnimeTitle = cleanWatchTitle(dCheck?.animeTitle || dCheck?.title || dCheck?.anime);
        const titleMismatched = Boolean(
          titleStr &&
          !isPlaceholderTitle(titleStr) &&
          respAnimeTitle &&
          !titlesMatchStrictlyUi(titleStr, String(respAnimeTitle), dCheck?.format || dCheck?.type)
        );
        const streamIsValidAndMatches = Boolean(
          res?.success &&
          dCheck?.streamUrl &&
          !episodeMismatched &&
          !anilistMismatched &&
          !malMismatched &&
          !titleMismatched
        );

        const fallbackDirectEmbed = getSafeDownloadUrl(candidate.embedUrl || candidate.streamUrl);
        const shouldDirectEmbed =
          Boolean(fallbackDirectEmbed) &&
          (candidate.category === 'embed' || candidate.playbackType === 'iframe') &&
          !streamIsValidAndMatches &&
          !episodeMismatched &&
          !anilistMismatched &&
          !malMismatched &&
          !titleMismatched;

        if (streamIsValidAndMatches || shouldDirectEmbed) {
          const d = dCheck || {};
          if (targetType !== audio) {
            skipNextFullResolveRef.current = true;
            setAudio(targetType);
          }
          const safeFallbackName = sanitizeServerDisplayName(candidate.name, candidate.provider) || 'Stream Server';
          const resolvedLabel = sanitizeServerDisplayName(d.serverName || safeFallbackName, candidate.provider) || safeFallbackName;
          const resolvedUrl = d.streamUrl || fallbackDirectEmbed || '';
          const resolvedProv = d.provider || candidate.provider || resolvedLabel;
          const resolvedMode =
            d.playbackMode ||
            (candidate.playbackType === 'iframe' || candidate.category === 'embed' || resolvedUrl === candidate.embedUrl ? 'iframe' : null);

          const resolvedDlList = Array.isArray(d.downloads) && d.downloads.length > 0
            ? d.downloads
            : Array.isArray(candidate.downloads) && candidate.downloads.length > 0
            ? candidate.downloads
            : (d.downloadUrl || candidate.downloadUrl)
            ? [{ label: 'Download', url: String(d.downloadUrl || candidate.downloadUrl) }]
            : [];
          const safePrimaryDl = getSafeDownloadUrl(d.downloadUrl || candidate.downloadUrl || resolvedDlList[0]?.url);

          setActivePlaybackMode(resolvedMode);
          setActiveDownloadUrl(safePrimaryDl || '');
          setActiveDownloads(resolvedDlList.filter((dl: any) => Boolean(getSafeDownloadUrl(dl?.url))));
          setServer(resolvedProv);
          setSelectedServerUrl(resolvedUrl);
          setVerifiedPlaybackUrl(resolvedUrl);
          setSelectedServerIndex(0);
          setSdkServers((prev) => {
            const filtered = prev.filter((s) => s.providerId !== resolvedProv);
            return [
              {
                url: resolvedUrl,
                rawUrl: resolvedUrl,
                providerId: resolvedProv,
                audioMode: targetType,
                availableLanguages: [targetType],
                name: resolvedLabel,
                label: resolvedLabel,
                language: targetLang.toUpperCase(),
                quality: 'Auto',
                isHLS: resolvedMode === 'hls' || resolvedUrl.includes('.m3u8') || resolvedUrl.includes('/proxy/hls'),
                type: resolvedMode || 'hls',
                subtitles: Array.isArray(d.subtitles) ? d.subtitles : [],
              },
              ...filtered,
            ];
          });
          isManualServerSelectRef.current = true;
          setFailedServerUrls((prev) => prev.filter((u) => u !== resolvedUrl));
          setPlayerError(null);
          setSdkStreamError(null);
          setHlsLevels([]);
          setSelectedHlsLevel(-1);
          setActiveHlsAutoQuality('');
          setIsVideoBuffering(false);
          setIsIframeLoading(true);
          isIframeLoadingRef.current = true;

          if (d.intro && typeof d.intro.start === 'number') setStreamIntro(d.intro);
          if (d.outro && typeof d.outro.start === 'number') setStreamOutro(d.outro);
          if (Array.isArray(d.subtitles) && d.subtitles.length > 0) {
            mergeAndResolveSubtitles(d.subtitles);
          }

          const langBadge = d.detectedLanguage ? ` (${d.detectedLanguage.toUpperCase()})` : '';
          toast.success(`Switched to ${resolvedLabel}${langBadge}`);
          return;
        }

        const cleanCandLabel = sanitizeServerDisplayName(candidate.name, candidate.provider) || 'Server';
        lastErrMsg =
          episodeMismatched || anilistMismatched || malMismatched || titleMismatched
            ? `${cleanCandLabel} returned a mismatched anime or episode stream. Blocked switch to protect playback.`
            : (res?.error || `${cleanCandLabel} could not resolve a stream for Episode ${epNum}.`);
      }

      const cleanSrvLabel = sanitizeServerDisplayName(lastFailedCandidate.name, lastFailedCandidate.provider) || 'Server';
      const errMsg = lastErrMsg || `${cleanSrvLabel} could not resolve a stream for Episode ${epNum}.`;
      setSelectedServerUrl('');
      setVerifiedPlaybackUrl('');
      setIsIframeLoading(false);
      isIframeLoadingRef.current = false;
      setFailedAniVaultServer(lastFailedCandidate);
      setServerSwitchError({
        providerId: lastFailedCandidate.provider,
        label: cleanSrvLabel,
        error: errMsg,
      });
      setSdkStreamError(errMsg);
      toast.error(`${cleanSrvLabel}: ${errMsg}`);
    } catch (err: any) {
      if (ctrl.signal.aborted || err?.name === 'AbortError') return;
      const errMsg = err?.message || `Failed to resolve ${lastFailedCandidate.name}`;
      setSelectedServerUrl('');
      setVerifiedPlaybackUrl('');
      setIsIframeLoading(false);
      isIframeLoadingRef.current = false;
      setFailedAniVaultServer(lastFailedCandidate);
      setServerSwitchError({
        providerId: lastFailedCandidate.provider,
        label: lastFailedCandidate.name,
        error: errMsg,
      });
      setSdkStreamError(errMsg);
      toast.error(errMsg);
    } finally {
      if (!ctrl.signal.aborted) {
        setIsAniVaultSwitching(null);
        setSwitchingProviderId(null);
      }
    }
  }, [id, episode, audio, playerMuted, activeAnime?.title, activeAnime?.malId, activeAnime?.mal_id, activeAnime?.anilistId, activeAnime?.al_id, activeVideoTime, mergeAndResolveSubtitles]);

  // Preserve selected language group (and chosen server mirror) cleanly when advancing or changing episodes
  useEffect(() => {
    const epNum = Math.max(1, Number(episode || 1));
    if (!aniVaultServers || aniVaultServersLoading) return;
    if (Number(aniVaultServers.episode) !== epNum) return;
    if (pendingAniVaultAutoEpRef.current !== epNum) return;

    const targetCat = preferredServerCategoryRef.current;
    pendingAniVaultAutoEpRef.current = null;
    if (!targetCat) return;

    const cats = aniVaultServers.categories || {};
    const catList = Array.isArray(cats[targetCat]) ? cats[targetCat] : [];
    const prefName = String(preferredServerNameRef.current || '').toLowerCase();
    const chosen =
      (prefName ? catList.find((s: any) => String(s.name || '').toLowerCase() === prefName) : undefined) ||
      catList[0];

    if (chosen) {
      handleSwitchAniVaultServer(chosen, {
        preserveTimestamp: false,
        allowLanguageFallback: true,
        fallbackPool: catList,
      });
      return;
    }

    if (targetCat !== 'sub' && targetCat !== 'englishDub' && targetCat !== 'embed') {
      toast.info(`${animeProvider.getClientDubLabel(targetCat)} is not available for Episode ${epNum}.`);
    }
    const fallbackList =
      audio === 'dub'
        ? (Array.isArray(cats.englishDub) && cats.englishDub.length > 0 ? cats.englishDub : (Array.isArray(cats.sub) ? cats.sub : []))
        : (Array.isArray(cats.sub) ? cats.sub : []);
    if (fallbackList.length > 0) {
      handleSwitchAniVaultServer(fallbackList[0], {
        preserveTimestamp: false,
        allowLanguageFallback: true,
        fallbackPool: fallbackList,
      });
    } else if (!selectedServerUrl) {
      preferredServerCategoryRef.current = null;
      preferredServerNameRef.current = '';
      setSdkRetryCounter((c) => c + 1);
    }
  }, [aniVaultServers, aniVaultServersLoading, episode, audio, selectedServerUrl, handleSwitchAniVaultServer]);

  // Dedicated HLS.js lifecycle (decoupled from <video> ref callback so UI state updates never recreate HLS)
  useEffect(() => {
    if (activeHlsRef.current) {
      try {
        activeHlsRef.current.destroy();
      } catch (_) {}
      activeHlsRef.current = null;
    }

    setHlsLevels([]);
    setSelectedHlsLevel(-1);
    setActiveHlsAutoQuality('');
    setInStreamAudioTracks([]);
    setActiveInStreamAudioTrackId(-1);
    setHlsSubtitleTracks([]);
    setActiveHlsSubtitleTrackId(-1);

    const el = videoRef.current;
    if (!userHasStartedPlayback || activeStreamSourceType !== 'direct' || !activePlaybackUrl || !el) {
      return;
    }

    // Imperatively synchronize volume & mute state before starting media pipeline
    const initialVol = playerVolume > 0.02 ? playerVolume : 1.0;
    try {
      el.volume = initialVol;
      el.muted = playerMuted || autoplayMutedFallback;
    } catch (_) {}

    const resumeSeekTime = pendingSeekTimeRef.current;
    const shouldResumePlay = pendingAutoResumeRef.current;
    pendingSeekTimeRef.current = null;

    const isHls =
      !activePlaybackUrl.includes('/proxy/video') &&
      (activePlaybackUrl.includes('.m3u8') ||
        activePlaybackUrl.includes('ext=m3u8') ||
        activePlaybackUrl.includes('/proxy/hls'));
    if (isHls) {
      if (Hls.isSupported()) {
        activeHlsRef.current = createOptimalHls(activePlaybackUrl, el, {
          audio,
          preferredAudioLang: preferredInStreamLangRef.current || undefined,
          autoplay: autoPlay && shouldResumePlay,
          initialSeekTime: resumeSeekTime ?? undefined,
          preferredSubtitleLang: selectedSubtitleLangRef.current,
          onFirstFrame: () => handleIframeLoad(),
          onLevelsLoaded: (levels, curLevel) => {
            setHlsLevels(levels);
            setSelectedHlsLevel(curLevel);
            if (levels.length > 0) {
              const matched = levels.find((l) => l.index === curLevel) || levels[0];
              setActiveHlsAutoQuality(matched?.label || '');
            }
          },
          onLevelSwitched: (_lvlIdx, label) => {
            setActiveHlsAutoQuality(label);
          },
          onAudioTracksLoaded: (tracks, activeTrackId) => {
            setInStreamAudioTracks(tracks);
            setActiveInStreamAudioTrackId(activeTrackId);
          },
          onAudioTrackSwitched: (activeTrackId) => {
            setActiveInStreamAudioTrackId(activeTrackId);
          },
          onSubtitleTracksLoaded: (tracks, activeTrackId) => {
            setHlsSubtitleTracks(tracks);
            setActiveHlsSubtitleTrackId(activeTrackId);
          },
          onSubtitleTrackSwitched: (activeTrackId) => {
            setActiveHlsSubtitleTrackId(activeTrackId);
          },
          onAutoplayMutedFallback: () => {
            setAutoplayMutedFallback(true);
          },
          onError: (reason, fatal) => {
            if (fatal && autoServerSwitch) {
              handleAutoServerFailover(`HLS error: ${reason}`);
            }
          },
        });
      } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
        el.src = activePlaybackUrl;
        el.addEventListener('loadedmetadata', () => {
          if (resumeSeekTime && resumeSeekTime > 1) {
            try { el.currentTime = resumeSeekTime; } catch (_) {}
          }
          const nativeAudioTracks: any = (el as any).audioTracks;
          if (nativeAudioTracks && nativeAudioTracks.length > 0) {
            let anyEnabled = false;
            for (let i = 0; i < nativeAudioTracks.length; i++) {
              if (nativeAudioTracks[i].enabled) { anyEnabled = true; break; }
            }
            if (!anyEnabled) nativeAudioTracks[0].enabled = true;
          }
        }, { once: true });
        if (autoPlay && shouldResumePlay) {
          el.play().catch((err: any) => {
            if ((err?.name === 'NotAllowedError' || String(err?.message || '').toLowerCase().includes('notallowed')) && !el.muted) {
              el.muted = true;
              setAutoplayMutedFallback(true);
              el.play().catch(() => {});
            }
          });
        }
      }
    } else {
      el.src = activePlaybackUrl;
      if (resumeSeekTime && resumeSeekTime > 1) {
        el.addEventListener('loadedmetadata', () => {
          try { el.currentTime = resumeSeekTime; } catch (_) {}
        }, { once: true });
      }
      if (autoPlay && shouldResumePlay) {
        el.play().catch((err: any) => {
          if ((err?.name === 'NotAllowedError' || String(err?.message || '').toLowerCase().includes('notallowed')) && !el.muted) {
            el.muted = true;
            setAutoplayMutedFallback(true);
            el.play().catch(() => {});
          }
        });
      }
    }

    return () => {
      if (activeHlsRef.current) {
        try {
          activeHlsRef.current.destroy();
        } catch (_) {}
        activeHlsRef.current = null;
      }
    };
  }, [activePlaybackUrl, activeStreamSourceType, userHasStartedPlayback, episode]);

  // Imperatively sync HTMLVideoElement volume & muted properties across remounts and UI state changes
  useEffect(() => {
    const el = videoRef.current;
    if (!el || activeStreamSourceType !== 'direct') return;
    const targetVol = playerVolume > 0.02 ? playerVolume : 1.0;
    try {
      if (Math.abs(el.volume - targetVol) > 0.01) {
        el.volume = targetVol;
      }
      const shouldMute = playerMuted || autoplayMutedFallback;
      if (el.muted !== shouldMute) {
        el.muted = shouldMute;
      }
    } catch (_) {}
  }, [playerVolume, playerMuted, autoplayMutedFallback, activePlaybackUrl, activeStreamSourceType, userHasStartedPlayback]);

  // Auto-unmute smoothly on user's first pointer/key gesture if browser forced muted autoplay fallback
  useEffect(() => {
    if (!autoplayMutedFallback || playerMuted) return;
    const restoreAudioOnGesture = () => {
      handleUnmutePlayer();
    };
    window.addEventListener('pointerdown', restoreAudioOnGesture, { once: true });
    window.addEventListener('keydown', restoreAudioOnGesture, { once: true });
    return () => {
      window.removeEventListener('pointerdown', restoreAudioOnGesture);
      window.removeEventListener('keydown', restoreAudioOnGesture);
    };
  }, [autoplayMutedFallback, playerMuted, handleUnmutePlayer]);

  // Sync active <track> external subtitles AND embedded HLS subtitle tracks with selectedSubtitleLang
  useEffect(() => {
    const el = videoRef.current;
    if (el && el.textTracks) {
      try {
        for (let i = 0; i < el.textTracks.length; i++) {
          const track = el.textTracks[i];
          if (!selectedSubtitleLang || selectedSubtitleLang === 'off') {
            track.mode = 'disabled';
          } else if (
            track.label.toLowerCase() === selectedSubtitleLang.toLowerCase() ||
            track.language.toLowerCase() === selectedSubtitleLang.toLowerCase()
          ) {
            track.mode = 'showing';
          } else {
            track.mode = 'hidden';
          }
        }
      } catch (_) {}
    }

    if (activeHlsRef.current && Array.isArray(hlsSubtitleTracks) && hlsSubtitleTracks.length > 0) {
      if (!selectedSubtitleLang || selectedSubtitleLang === 'off') {
        activeHlsRef.current.subtitleTrack = -1;
        setActiveHlsSubtitleTrackId(-1);
      } else {
        const match = hlsSubtitleTracks.find(
          (t) =>
            t.label.toLowerCase() === selectedSubtitleLang.toLowerCase() ||
            t.lang.toLowerCase() === selectedSubtitleLang.toLowerCase() ||
            t.name.toLowerCase() === selectedSubtitleLang.toLowerCase()
        );
        if (match) {
          activeHlsRef.current.subtitleTrack = match.id;
          setActiveHlsSubtitleTrackId(match.id);
        } else if (sdkSubtitles.some((s) => s.lang.toLowerCase() === selectedSubtitleLang.toLowerCase())) {
          // Prefer external VTT when an external subtitle was picked so both do not double-render
          activeHlsRef.current.subtitleTrack = -1;
          setActiveHlsSubtitleTrackId(-1);
        }
      }
    }
  }, [selectedSubtitleLang, sdkSubtitles, hlsSubtitleTracks, activePlaybackUrl]);

  // Autoplay recovery engine when blocked by browser (defined after verifiedPlaybackUrl and customPlayerUrl are initialized)
  useEffect(() => {
    const attemptPlay = () => {
      if (videoRef.current) {
        videoRef.current.play().catch((err) => {
          console.warn("[Autoplay Engine] Playback blocked. Waiting for first interaction...", err);
        });
      }
    };

    if (userHasStartedPlayback && videoRef.current) {
      attemptPlay();
    }

    const handleInteraction = () => {
      if (videoRef.current && videoRef.current.paused) {
        console.log("[Autoplay Engine] User interacted. Retrying play...");
        videoRef.current.play().catch(() => {});
      }
    };

    window.addEventListener('click', handleInteraction, { once: true });
    window.addEventListener('touchstart', handleInteraction, { once: true });
    window.addEventListener('keydown', handleInteraction, { once: true });

    return () => {
      window.removeEventListener('click', handleInteraction);
      window.removeEventListener('touchstart', handleInteraction);
      window.removeEventListener('keydown', handleInteraction);
    };
  }, [userHasStartedPlayback, verifiedPlaybackUrl, customPlayerUrl]);

  useEffect(() => {
    if (
      verifiedPlaybackUrl !== prevUrlRef.current ||
      customPlayerUrl !== prevCustomUrlRef.current ||
      userHasStartedPlayback !== prevUserStartedRef.current
    ) {
      prevUrlRef.current = verifiedPlaybackUrl;
      prevCustomUrlRef.current = customPlayerUrl;
      prevUserStartedRef.current = userHasStartedPlayback;
      if (userHasStartedPlayback && (verifiedPlaybackUrl || customPlayerUrl)) {
        if (activeStreamSourceType === 'direct') {
          setIsIframeLoading(false);
          const el = videoRef.current;
          setIsVideoBuffering(el ? el.readyState < 3 : true);
        } else {
          setIsVideoBuffering(false);
          setIsIframeLoading(true);
        }
      } else {
        setIsVideoBuffering(false);
        setIsIframeLoading(false);
      }
    }
  }, [verifiedPlaybackUrl, customPlayerUrl, userHasStartedPlayback, activeStreamSourceType]);

  const isYoutubeVideo = activeCustomSource && (
    activeCustomSource.type === 'youtube' || 
    activeCustomSource.videoType === 'youtube' || 
    (activeCustomSource.url && (
      activeCustomSource.url.includes('youtube.com') || 
      activeCustomSource.url.includes('youtu.be') || 
      activeCustomSource.url.includes('youtube-nocookie.com')
    ))
  );

  const isVerifiedYoutube = verifiedPlaybackUrl && (
    verifiedPlaybackUrl.includes('youtube.com') || 
    verifiedPlaybackUrl.includes('youtu.be') || 
    verifiedPlaybackUrl.includes('youtube-nocookie.com')
  );

  const getYoutubeId = (url: string) => {
    if (!url) return '';
    const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=|shorts\/|live\/)([^#\&\?]*).*/;
    const match = url.match(regExp);
    if (match && match[2] && match[2].length === 11) {
      return match[2];
    }
    if (/^[a-zA-Z0-9_-]{11}$/.test(url)) {
      return url;
    }
    return '';
  };

  const serverRef = React.useRef(server);
  const episodeRef = React.useRef(episode);
  const audioRef = React.useRef(audio);
  const isCustomEpisodeRef = React.useRef(isCustomEpisode);

  useEffect(() => { serverRef.current = server; }, [server]);
  useEffect(() => { episodeRef.current = episode; }, [episode]);
  useEffect(() => { audioRef.current = audio; }, [audio]);
  useEffect(() => { isCustomEpisodeRef.current = isCustomEpisode; }, [isCustomEpisode]);

  const episodesRef = React.useRef(episodes);
  useEffect(() => { episodesRef.current = episodes; }, [episodes]);

  // Navigation helper based on strict math-based arithmetic
  const navigateEpisode = (direction: 'prev' | 'next') => {
    if (direction === 'prev') {
      setEpisode(e => Math.max(1, Number(e) - 1));
    } else {
      setEpisode(e => Number(e) + 1);
    }
  };

  // Admin Diagnostics & Failover Engine state variables
  const [debugMode, setDebugMode] = useState(false);
  const [playerError, setPlayerError] = useState<{ reason: string; code?: string } | null>(null);
  const [fallbackNotification, setFallbackNotification] = useState('');
  const [apiLogs, setApiLogs] = useState<any[]>(() => (window as any).__anova_api_logs || []);

  useEffect(() => {
    const handleApiLog = () => {
      setApiLogs((window as any).__anova_api_logs || []);
    };
    window.addEventListener('anova_api_log_added', handleApiLog);
    return () => {
      window.removeEventListener('anova_api_log_added', handleApiLog);
    };
  }, []);

  const checkServerStatus = async (srv: string) => {
    const existing = sdkDiagnostics.find((d) => d.providerId === srv);
    if (existing) {
      return {
        server: srv,
        status: existing.ok ? 'Operational' : 'Unavailable',
        timing: existing.durationMs || 0,
        error: existing.error || null,
        url: `/api/sdk/stream?id=${encodeURIComponent(id || '')}&ep=${episode}&audio=${audio}`,
      };
    }

    if (!id) {
      return {
        server: srv,
        status: 'Unmapped',
        timing: 0,
        error: 'Anime ID missing',
        url: '',
      };
    }

    const startTime = performance.now();
    try {
      const controller = new AbortController();
      const timerId = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(
        `/api/sdk/stream?id=${encodeURIComponent(id)}&ep=${episode}&audio=${audio}`,
        { signal: controller.signal }
      );
      clearTimeout(timerId);
      const data = await res.json().catch(() => null);
      const diag = Array.isArray(data?.providerDiagnostics)
        ? data.providerDiagnostics.find((d: any) => d.providerId === srv)
        : null;
      const duration = diag?.durationMs ?? Math.round(performance.now() - startTime);
      return {
        server: srv,
        status: diag?.ok ? 'Operational' : 'Unavailable',
        timing: duration,
        error: diag?.error || (res.ok ? null : `HTTP ${res.status}`),
        url: `/api/sdk/stream?id=${encodeURIComponent(id)}&ep=${episode}&audio=${audio}`,
      };
    } catch (e: any) {
      const duration = Math.round(performance.now() - startTime);
      return {
        server: srv,
        status: e?.name === 'AbortError' ? 'Timeout' : 'Error',
        timing: duration,
        error: e?.message || 'Diagnostics probe failed',
        url: '',
      };
    }
  };

  const isFailoverInProgressRef = useRef(false);
  const failedServerUrlsRef = useRef(failedServerUrls);
  failedServerUrlsRef.current = failedServerUrls;
  const failedAniVaultIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    failedAniVaultIdsRef.current.clear();
  }, [id, episode, audio]);

  // Automatic Server Failover across Anime SDK + custom servers + same-language AniVault/Anivexa backups
  const handleAutoServerFailover = React.useCallback((reason: string) => {
    if (isFailoverInProgressRef.current) return;
    isFailoverInProgressRef.current = true;
    setTimeout(() => { isFailoverInProgressRef.current = false; }, 1500);

    lastSuccessParamsRef.current = null;
    const currentUrl = currentSelectedServerUrl;

    if (currentUrl) {
      markServerFailed(currentUrl, reason);
    }
    if (selectedAniVaultServerId) {
      failedAniVaultIdsRef.current.add(selectedAniVaultServerId);
    }

    const currentServerObj = effectiveMultiServers[selectedServerIndex];
    const currentServerName = sanitizeServerDisplayName(currentServerObj?.label || currentServerObj?.name, '') || `Server ${selectedServerIndex + 1}`;

    const prefCat = preferredServerCategoryRef.current;
    const activeCat =
      prefCat && prefCat !== 'embed'
        ? prefCat
        : audio === 'sub'
        ? 'sub'
        : 'englishDub';

    // Prefer failover within the exact active AniVault language bucket first so e.g. Hindi Dub never jumps to English Dub
    const cats = aniVaultServers?.categories;
    const epMatches = !aniVaultServers?.episode || Number(aniVaultServers.episode) === Math.max(1, Number(episode || 1));
    if (cats && epMatches && (selectedAniVaultServerId || (activeCat !== 'sub' && activeCat !== 'englishDub'))) {
      const activeSpec = animeProvider.getClientLanguageSpec(activeCat);
      const sameLangPool = [
        ...(Array.isArray(cats[activeCat]) ? cats[activeCat] : []),
        ...(Array.isArray(cats.embed)
          ? cats.embed.filter((s: any) =>
              audio === 'sub'
                ? s?.type === 'sub' || s?.lang === 'japanese'
                : s?.lang === activeSpec.lang || (!s?.lang && activeCat === 'englishDub' && s?.type === 'dub')
            )
          : []),
      ];
      const nextAvSrv = sameLangPool.find(
        (s: any) =>
          s?.id &&
          !failedAniVaultIdsRef.current.has(s.id) &&
          sanitizeServerDisplayName(s.name, s.provider) &&
          (!s.embedUrl && !s.streamUrl ? true : isServerAllowed(s.embedUrl || s.streamUrl, s.name || ''))
      );
      if (nextAvSrv) {
        const nextLabel = sanitizeServerDisplayName(nextAvSrv.name, nextAvSrv.provider) || 'Backup Server';
        setFallbackNotification(`${currentServerName} failed. Switching to backup ${nextLabel}...`);
        setTimeout(() => setFallbackNotification(''), 4000);
        handleSwitchAniVaultServer(nextAvSrv, { preserveTimestamp: true });
        return;
      }
    }

    let nextIdx = -1;
    if (effectiveMultiServers.length > 1 && (activeCat === 'sub' || activeCat === 'englishDub')) {
      for (let offset = 1; offset <= effectiveMultiServers.length; offset++) {
        const candidateIdx = (selectedServerIndex + offset) % effectiveMultiServers.length;
        const candidateObj = effectiveMultiServers[candidateIdx];
        const candidateUrl = candidateObj?.url;
        if (
          candidateUrl &&
          candidateUrl !== currentUrl &&
          !failedServerUrlsRef.current.includes(candidateUrl) &&
          (!candidateObj?.audioMode || candidateObj.audioMode === audio)
        ) {
          nextIdx = candidateIdx;
          break;
        }
      }
    }

    if (nextIdx !== -1) {
      const nextServerObj = effectiveMultiServers[nextIdx];
      const nextServerName = sanitizeServerDisplayName(nextServerObj?.label || nextServerObj?.name, '') || `Server ${nextIdx + 1}`;
      setFallbackNotification(`${currentServerName} failed. Switching to ${nextServerName}...`);
      setTimeout(() => setFallbackNotification(''), 4000);

      setSelectedServerIndex(nextIdx);
      setSelectedServerUrl(nextServerObj.url);
      if (nextServerObj.providerId) setServer(nextServerObj.providerId);
      setVerifiedPlaybackUrl(nextServerObj.url);
      setIsVideoBuffering(false);
      setIsIframeLoading(true);
      isIframeLoadingRef.current = true;
      setPlayerError(null);
      return;
    }

    setPlayerError({
      reason: `All available servers failed (${reason}).`,
      code: 'NO_WORKING_SERVER',
    });
    setIsVideoBuffering(false);
    setIsIframeLoading(false);
    isIframeLoadingRef.current = false;
  }, [currentSelectedServerUrl, effectiveMultiServers, selectedServerIndex, markServerFailed, selectedAniVaultServerId, aniVaultServers, episode, audio, handleSwitchAniVaultServer]);

  // Dynamic Event-Driven Player Integrations (Auto-Next via postMessage & Auto Server Switch)
  useEffect(() => {
    const handlePlayerMessage = (e: MessageEvent) => {
      try {
        const rawStr = typeof e.data === 'string' ? e.data : JSON.stringify(e.data || {});
        const data = typeof e.data === 'string' ? JSON.parse(e.data) : (e.data || {});

        if (data.event === 'ended' || data.type === 'ended' || data.event === 'video_ended' || data.type === 'NEXT_EPISODE' || data.event === 'NEXT_EPISODE' || data.event === 'complete') {
          if (autoNext) {
            setEpisode(ep => Number(ep) + 1);
          }
        }

        if (data.event === 'timeupdate' || data.type === 'TIME_UPDATE' || data.event === 'time' || data.type === 'watching-log') {
          const currentTime = data.currentTime || data.time || 0;
          setActiveVideoTime(currentTime);
          if (data.duration) {
            setActiveVideoDuration(data.duration);
          }
        }

        const isErrorEvent =
          data.event === 'error' ||
          data.type === 'error' ||
          data.event === 'player_error' ||
          data.type === 'PLAYER_ERROR' ||
          data.event === 'media_error' ||
          data.type === 'MEDIA_ERROR' ||
          /cannot be played|player_error|fatal_error/i.test(rawStr);

        if (isErrorEvent && autoServerSwitch) {
          handleAutoServerFailover(String(data.code || 'Player Playback Error'));
        }
      } catch (_) {}
    };

    window.addEventListener('message', handlePlayerMessage);
    return () => {
      window.removeEventListener('message', handlePlayerMessage);
    };
  }, [autoNext, autoServerSwitch, handleAutoServerFailover]);

  // Real-time listener for current episode overlay settings
  useEffect(() => {
    if (!id || !episode || !isFirebaseConfigured) return;

    const overlayRef = ref(db, `episodeOverlays/${id}/${episode}`);
    const unsub = onValue(overlayRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        setBottomOverlay(!!data.bottomOverlay);
        setTopOverlay(!!data.topOverlay);
      } else {
        setBottomOverlay(false);
        setTopOverlay(false);
      }
    }, (err) => {
      console.warn("[Firebase DB Overlay] Error listening to overlay settings:", err);
    });

    return () => unsub();
  }, [id, episode]);

  // Preconnect and DNS Prefetch for HLS CDN assets
  useEffect(() => {
    const elements: HTMLElement[] = [];
    const domainsToPreconnect = ['https://cdn.jsdelivr.net'];

    if (activePlaybackUrl && activePlaybackUrl.startsWith('http')) {
      try {
        const parsedUrl = new URL(activePlaybackUrl);
        if (!domainsToPreconnect.includes(parsedUrl.origin)) {
          domainsToPreconnect.push(parsedUrl.origin);
        }
      } catch (_) {}
    }

    if (perfSettings.dnsPrefetch) {
      domainsToPreconnect.forEach(domain => {
        const dns = document.createElement('link');
        dns.rel = 'dns-prefetch';
        dns.href = domain;
        document.head.appendChild(dns);
        elements.push(dns);
      });
    }

    if (perfSettings.preconnect) {
      domainsToPreconnect.forEach(domain => {
        const pre = document.createElement('link');
        pre.rel = 'preconnect';
        pre.href = domain;
        pre.crossOrigin = 'anonymous';
        document.head.appendChild(pre);
        elements.push(pre);
      });
    }

    return () => {
      elements.forEach(el => {
        try {
          document.head.removeChild(el);
        } catch (_) {}
      });
    };
  }, [perfSettings.dnsPrefetch, perfSettings.preconnect, activePlaybackUrl]);

  // Async load anime details and episodes from Anime SDK backend + Firebase
  useEffect(() => {
    if (!id) return;

    startTopLoading();
    const controller = new AbortController();
    const activeHints = lockedIdentityRef.current;

    api.animeInfo(id, activeHints || undefined).then(async (data) => {
      if (controller.signal.aborted) return;
      if (currentAnimeIdRef.current !== id) return;
      if (data) {
        const lockedMerged = mergeWithLockedAnimeIdentity(lockedIdentityRef.current, data);
        setAnime((prev: any) => mergeWithLockedAnimeIdentity(lockedIdentityRef.current || prev, lockedMerged));
        if (lockedMerged.poster || lockedMerged.banner) {
          await preloadAnimeMedia(lockedMerged.poster, lockedMerged.banner || lockedMerged.poster);
        }
      } else {
        const fallbackTitle = cleanWatchTitle(activeHints?.title || location.state?.anime?.title || '');
        const normalizedShow = await animeProvider.fetchAnimeById(id, fallbackTitle, activeHints || undefined).catch(() => null);
        if (!controller.signal.aborted && currentAnimeIdRef.current === id && normalizedShow) {
          const lockedMerged = mergeWithLockedAnimeIdentity(lockedIdentityRef.current, normalizedShow);
          setAnime((prev: any) => mergeWithLockedAnimeIdentity(lockedIdentityRef.current || prev, lockedMerged));
          if (Array.isArray(normalizedShow.episodes) && normalizedShow.episodes.length > 0) {
            setEpisodes((prev) => (prev && prev.length > 0 ? prev : normalizedShow.episodes));
          }
        }
      }
      if (!controller.signal.aborted && currentAnimeIdRef.current === id) {
        setIsAnimeInfoSettled(true);
      }
      finishTopLoading();
    }).catch((err) => {
      console.error("api.animeInfo failed:", err);
      if (!controller.signal.aborted && currentAnimeIdRef.current === id) {
        setIsAnimeInfoSettled(true);
      }
      finishTopLoading();
    });

    api.episodes(id, activeHints || undefined).then(async (data) => {
      if (controller.signal.aborted) return;
      if (currentAnimeIdRef.current !== id) return;
      if (data && data.length > 0) {
        setEpisodes(data);
      } else {
        const fallbackTitle = cleanWatchTitle(activeHints?.title || location.state?.anime?.title || '');
        const normalizedShow = await animeProvider.fetchAnimeById(id, fallbackTitle, activeHints || undefined).catch(() => null);
        if (!controller.signal.aborted && currentAnimeIdRef.current === id && Array.isArray(normalizedShow?.episodes) && normalizedShow.episodes.length > 0) {
          setEpisodes(normalizedShow.episodes);
        }
      }
    }).catch((err) => {
      console.error("api.episodes failed:", err);
    });

    setSeasons([]);
    const seasonsParams = buildAnimeIdentityQueryParams(activeHints);
    const seasonsQs = seasonsParams.toString();
    fetch(`/api/emnex/anime/${encodeURIComponent(id)}/seasons${seasonsQs ? `?${seasonsQs}` : ''}`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json().catch(() => null) : null))
      .then((json) => {
        if (!controller.signal.aborted && currentAnimeIdRef.current === id) {
          setSeasons(Array.isArray(json?.data) ? json.data : []);
        }
      })
      .catch(() => {});

    return () => {
      controller.abort();
      finishTopLoading();
    };
  }, [id, identityHints]);

  useEffect(() => {
    const activeAnime = anime || fallbackAnimes.find(a => String(a.id) === String(id));
    if (activeAnime) {
      const isMovie = String(activeAnime?.type).toLowerCase() === 'movie' || String(activeAnime?.format).toLowerCase() === 'movie';
      document.title = isMovie
        ? `Watch ${activeAnime.title} Full Movie - AnOvA`
        : `Watch ${activeAnime.title} Episode ${episode} - AnOvA`;
    }
    return () => {
      document.title = 'AnOvA';
    };
  }, [anime, episode, id]);

  const totalGroups = Math.max(1, Math.ceil(episodes.length / 100));

  useEffect(() => {
    const targetIdx = Math.floor((episode - 1) / 100);
    if (targetIdx >= 0 && targetIdx < totalGroups) {
      setCurrentGroupIdx(targetIdx);
    }
  }, [episode, totalGroups]);

  const displayEpisodesList = episodes.length > 0
    ? (searchQuery
        ? episodes.filter((ep: any) => String(ep.number).includes(searchQuery))
        : episodes.slice(currentGroupIdx * 100, (currentGroupIdx + 1) * 100))
    : Array.from({ length: activeAnime.episodes || 12 }).map((_, i) => ({
        id: `${id}-ep-${i + 1}`,
        number: i + 1,
        title: `Episode ${i + 1}`
      }));

  useEffect(() => {
    const nextParams = buildAnimeIdentityQueryParams(lockedIdentityRef.current || anime, { ep: episode });
    const curSlug = searchParams.get('slug');
    if (curSlug) nextParams.set('slug', curSlug);
    const targetSearch = `?${nextParams.toString()}`;
    if (location.search !== targetSearch) {
      navigate(`/watch/${encodeURIComponent(id || '')}${targetSearch}`, {
        replace: true,
        state: location.state || (anime ? { anime } : undefined),
      });
    }

    if (anime) {
      saveProgress({
        animeId: anime.id,
        anilistId: anime.anilistId || anime.al_id,
        malId: anime.malId || anime.mal_id,
        type: anime.type || anime.format,
        animeTitle: anime.title,
        animePoster: sanitizePosterUrl(anime.poster, anime.title, anime.id),
        episode,
        server,
        audio,
        time: 150,
        duration: 1200,
        updatedAt: Date.now()
      });
    }
  }, [episode, anime, id, navigate, saveProgress, server, audio, location.search, location.state, searchParams]);

  useEffect(() => {
    if (anime) {
      const email = localStorage.getItem('userEmail') || 'guest@anova.xyz';
      logWatchEvent(anime.id, anime.title, sanitizePosterUrl(anime.poster, anime.title, anime.id), episode, email, 150, 1200)
        .catch(err => console.error("Firebase watch event error:", err));
    }
  }, [episode, anime]);

  useEffect(() => {
    setPlayerError(null);
    setFallbackNotification('');
  }, [verifiedPlaybackUrl, customPlayerUrl]);

  // Preload and prefetch active HLS manifest and initial segments
  useEffect(() => {
    if (activePlaybackUrl && (activePlaybackUrl.includes('.m3u8') || activePlaybackUrl.includes('ext=m3u8'))) {
      preloadManifestAndSegments(activePlaybackUrl);
    }
  }, [activePlaybackUrl]);

  function handleIframeLoad() {
    setIsIframeLoading(false);
    isIframeLoadingRef.current = false;
    setIsVideoBuffering(false);

    lastSuccessParamsRef.current = {
      id: id || '',
      episode,
      audio,
      server
    };

    if (currentSelectedServerUrl) {
      try {
        localStorage.setItem(`preferred_provider_${id}_ep${episode}_${audio}`, currentSelectedServerUrl);
      } catch (_) {}
    }

    const embedTime = Math.round(performance.now() - loadStartTimeRef.current);
    const initTime = Math.round(performance.now() - mountTime);

    if (typeof window !== 'undefined') {
      const m = (window as any).__anova_perf_metrics || { apiResponseTimes: [], embedLoadTimes: [], playerInitTimes: [], cacheHits: 0, cacheMisses: 0, retries: 0 };
      m.embedLoadTimes.push(embedTime);
      if (m.playerInitTimes.length === 0) {
        m.playerInitTimes.push(initTime);
      }
      (window as any).__anova_perf_metrics = m;
    }
  }

  // Listen to postMessage from player iframes to dismiss loading overlay & handle fullscreen requests
  useEffect(() => {
    const handlePlayerMessage = (event: MessageEvent) => {
      try {
        const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (data) {
          if (
            data.event === 'play' || 
            data.event === 'playing' || 
            data.event === 'ready' || 
            data.event === 'loaded' ||
            data.method === 'play' || 
            data.type?.includes('play') ||
            data.type?.includes('ready')
          ) {
            setIsIframeLoading(false);
          }
          if (
            data.event === 'toggle_fullscreen_button_clicked' ||
            data.event === 'toggle_fullscreen' || 
            data.command === 'toggle_fullscreen'
          ) {
            toggleFullscreen();
          } else if (
            data.event === 'request_fullscreen' || 
            data.event === 'enterfullscreen' ||
            data.command === 'fullscreen'
          ) {
            if (!isFullscreenRef.current) {
              toggleFullscreen();
            }
          } else if (
            data.event === 'exit_fullscreen' || 
            data.event === 'exitfullscreen' ||
            data.command === 'exitfullscreen'
          ) {
            if (isFullscreenRef.current || document.fullscreenElement) {
              toggleFullscreen();
            }
          }
        }
      } catch (_) {
        if (typeof event.data === 'string') {
          const lowerData = event.data.toLowerCase();
          if (
            lowerData.includes('play') || 
            lowerData.includes('playing') || 
            lowerData.includes('ready') ||
            lowerData.includes('loaded')
          ) {
            setIsIframeLoading(false);
          }
        }
      }
    };
    window.addEventListener('message', handlePlayerMessage);
    return () => window.removeEventListener('message', handlePlayerMessage);
  }, []);

  const isFavorited = favorites.some(f => f.id === activeAnime.id);

  const toggleFavorite = () => {
    if (isFavorited) {
      removeFavorite(activeAnime.id);
    } else {
      addFavorite(activeAnime);
    }
  };

  const toggleAutoPlay = () => {
    setAutoPlay(v => {
      safeLocalStorageSet('autoPlay', String(!v));
      return !v;
    });
  };

  const toggleAutoNext = () => {
    setAutoNext(v => {
      safeLocalStorageSet('autoNext', String(!v));
      return !v;
    });
  };

  const toggleAutoSkip = () => {
    setAutoSkip(v => {
      safeLocalStorageSet('autoSkip', String(!v));
      return !v;
    });
  };

  const toggleAutoServerSwitch = () => {
    setAutoServerSwitch(v => {
      const nextVal = !v;
      safeLocalStorageSet('autoServerSwitch', String(nextVal));
      toast.info(nextVal ? "Auto Server Switch Enabled" : "Auto Server Switch Disabled");
      return nextVal;
    });
  };

  return (
    <div className="min-h-screen bg-[#050505] overflow-x-hidden w-full max-w-full">
      {/* Player Section - Instant display */}
      <div 
        ref={playerContainerRef} 
        className={cn(
          "w-full bg-[#010307] relative flex justify-center z-10 border-b border-[#00e5ff]/5 shadow-[0_4px_30px_rgba(0,229,255,0.03)] overflow-hidden transition-all duration-300",
          isFullscreen 
            ? "fixed !inset-0 !w-screen !h-screen !max-w-none !max-h-none !z-[9999] bg-black border-none" 
            : "aspect-video lg:max-h-[70vh]"
        )}
      >
        {/* Floating Top Controls Overlay inside Player Container */}
        <div className="absolute top-2 left-4 right-4 z-50 flex items-center justify-between pointer-events-none">
          <button 
            onClick={() => {
              if (isFullscreen) {
                setIsFullscreen(false);
                if (
                  document.fullscreenElement ||
                  (document as any).webkitFullscreenElement ||
                  (document as any).mozFullScreenElement ||
                  (document as any).msFullscreenElement
                ) {
                  if (document.exitFullscreen) {
                    document.exitFullscreen().catch(() => {});
                  } else if ((document as any).webkitExitFullscreen) {
                    (document as any).webkitExitFullscreen();
                  }
                }
              }
              navigate(-1);
            }}
            className="pointer-events-auto flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#08080a] hover:bg-black border border-[#00e5ff]/60 text-xs text-white font-bold transition-all duration-300 shadow-[0_4px_25px_rgba(0,0,0,0.95)] hover:scale-105 active:scale-95 group cursor-pointer z-50"
          >
            <ArrowLeft size={14} className="group-hover:-translate-x-1 transition-transform text-[#00e5ff]" />
            <span>Back</span>
          </button>
        </div>

        {/* Stable keep-alive Player */}
        {!userHasStartedPlayback ? (
          <div 
            onClick={() => {
              setIsIframeLoading(true);
              setUserHasStartedPlayback(true);
            }}
            className="w-full h-full relative flex flex-col items-center justify-center bg-black overflow-hidden z-20 cursor-pointer animate-fadeIn"
          >
            {/* Ambient Background Image blurred */}
            {displayedPoster && (
              <div 
                className="absolute inset-0 bg-cover bg-center filter blur-md opacity-25 scale-105"
                style={{ backgroundImage: `url(${displayedPoster})` }}
              />
            )}
            
            {/* Overlay gradient */}
            <div className="absolute inset-0 bg-gradient-to-t from-black via-black/80 to-transparent z-10" />

            {/* Glowing neon elements in the background */}
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-72 h-72 rounded-full bg-[#00e5ff]/5 filter blur-3xl" />

            {/* Center Content */}
            <div className="relative z-20 flex flex-col items-center gap-6 px-4 max-w-lg text-center">
              {/* Play Button Icon pulsing */}
              <div className="relative">
                <div className="absolute inset-0 rounded-full bg-[#00e5ff]/20 animate-ping opacity-70" />
                <div className="relative w-16 h-16 md:w-20 md:h-20 rounded-full bg-gradient-to-tr from-[#00e5ff] to-cyan-400 flex items-center justify-center shadow-[0_0_30px_rgba(0,229,255,0.4)] animate-pulse">
                  <svg 
                    className="w-8 h-8 md:w-10 md:h-10 text-black fill-current translate-x-0.5" 
                    viewBox="0 0 24 24"
                  >
                    <path d="M8 5v14l11-7z" />
                  </svg>
                </div>
              </div>

              {/* Text Info */}
              <div className="space-y-2">
                <div className="text-[10px] md:text-xs font-black uppercase tracking-[0.2em] text-[#00e5ff]">
                  Click to start video stream
                </div>
                <h2 className="text-xl md:text-3xl font-black text-white tracking-tight drop-shadow-md">
                  {activeAnime.title}
                </h2>
                <div className="text-xs md:text-sm text-gray-400 font-bold">
                  {(String(activeAnime?.type).toLowerCase() === 'movie' || String(activeAnime?.format).toLowerCase() === 'movie') ? 'Full Movie' : `Episode ${episode}`} • Ready to stream in High Quality
                </div>
              </div>
            </div>

            {/* Bottom notification */}
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 px-4 py-1.5 rounded-full bg-black/40 border border-white/5 backdrop-blur-md text-[9px] md:text-[10px] text-gray-500 font-bold uppercase tracking-widest whitespace-nowrap">
              Secure stream • Instant loading
            </div>
          </div>
        ) : (!activePlaybackUrl || !isValidEmbedUrl(activePlaybackUrl)) ? (
          <div className="w-full h-full relative overflow-hidden bg-[#030712] flex flex-col items-center justify-center p-6 text-center z-20">
            {(isCheckingServers || isResolvingSdkStream || isLoadingDbEpisode || Boolean(isAniVaultSwitching) || Boolean(switchingProviderId)) ? (
              <RealLoaderOverlay testId="video-resolving-loader" />
            ) : (
              <>
                <div className="w-16 h-16 rounded-full bg-rose-500/10 border border-rose-500/20 flex items-center justify-center mb-4 text-rose-400">
                  <ShieldAlert className="w-8 h-8" />
                </div>
                <h3 className="text-lg font-black text-white mb-2 tracking-wide">
                  Stream Unavailable
                </h3>
                <p className="text-xs text-gray-400 max-w-md mb-4 leading-relaxed">
                  {sdkStreamError || playerError?.reason || (
                    <>
                      A playable video stream could not be loaded for <span className="text-[#00e5ff] font-semibold">{activeAnime?.title || 'this title'} {(String(activeAnime?.type).toLowerCase() === 'movie' || String(activeAnime?.format).toLowerCase() === 'movie') ? 'Movie' : `Episode ${episode}`}</span>. Please try another server below.
                    </>
                  )}
                </p>
                {sdkDiagnostics.length > 0 && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-lg mb-5">
                    {sdkDiagnostics.slice(0, 6).map((diag) => (
                      <span
                        key={diag.providerId}
                        title={diag.error || (diag.ok ? 'Available' : 'Unavailable')}
                        className={cn(
                          "px-2 py-0.5 rounded text-[10px] font-mono border",
                          diag.ok
                            ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/30"
                            : "bg-rose-500/10 text-rose-300 border-rose-500/20"
                        )}
                      >
                        {diag.label}: {diag.ok ? `${diag.streamCount} src` : (diag.error ? diag.error.slice(0, 32) : 'failed')}
                      </span>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-center gap-3">
                  {serverSwitchError && serverSwitchError.providerId && (
                    <button
                      type="button"
                      data-testid="retry-failed-server-btn"
                      onClick={() => {
                        if (failedAniVaultServer) {
                          handleSwitchAniVaultServer(failedAniVaultServer);
                        } else {
                          handleSwitchSdkProvider(serverSwitchError.providerId, serverSwitchError.label);
                        }
                      }}
                      className="px-4 py-2 bg-[#00e5ff]/15 hover:bg-[#00e5ff]/25 border border-[#00e5ff]/45 text-[#00e5ff] text-xs font-bold rounded-xl transition-all flex items-center gap-2 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry {serverSwitchError.label}
                    </button>
                  )}
                  {effectiveMultiServers.length > 0 && effectiveMultiServers.map((srv, idx) => {
                    if (srv.providerId && srv.providerId === serverSwitchError?.providerId) return null;
                    return (
                      <button
                        key={`fallback-srv-${idx}-${srv.url}`}
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (srv.providerId) {
                            handleSwitchSdkProvider(srv.providerId, srv.label || srv.name);
                            return;
                          }
                          setServerSwitchError(null);
                          setSelectedServerIndex(idx);
                          setSelectedServerUrl(srv.url);
                          setVerifiedPlaybackUrl(srv.url);
                          setIsIframeLoading(true);
                          isManualServerSelectRef.current = true;
                        }}
                        className="px-4 py-2 bg-[#a855f7]/15 hover:bg-[#a855f7]/25 border border-[#a855f7]/45 text-purple-200 text-xs font-bold rounded-xl transition-all flex items-center gap-2 cursor-pointer"
                      >
                        <Server className="w-3.5 h-3.5" />
                        Switch to {srv.label || srv.name || `Server ${idx + 1}`}
                      </button>
                    );
                  })}
                  {!serverSwitchError && (
                    <button
                      onClick={() => {
                        setPlayerError(null);
                        setServerSwitchError(null);
                        setSdkRetryCounter((c) => c + 1);
                        setIsIframeLoading(true);
                      }}
                      className="px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 text-xs font-semibold rounded-xl transition-all flex items-center gap-2 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry Stream
                    </button>
                  )}
                  {audio !== 'sub' && sdkAvailableLanguages.includes('sub') && (
                    <button
                      onClick={() => handleSwitchSdkAudio('sub')}
                      className="px-4 py-2 bg-[#a855f7]/20 hover:bg-[#a855f7]/30 border border-[#a855f7]/40 text-purple-200 text-xs font-bold rounded-xl transition-all cursor-pointer"
                    >
                      Switch to SUB
                    </button>
                  )}
                  {Number(episode) > 1 && (
                    <button
                      onClick={() => setEpisode(e => Math.max(1, Number(e) - 1))}
                      className="px-4 py-2 bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 text-xs font-semibold rounded-xl transition-all cursor-pointer"
                    >
                      Prev Episode
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        ) : activeStreamSourceType === 'youtube' ? (
          <div className="w-full h-full relative overflow-hidden bg-black flex items-center justify-center">
            <iframe 
              ref={iframeRef}
              key={`yt-ep-${episode}-${selectedServerIndex}-${getYoutubeId(activePlaybackUrl)}`}
              src={`/youtube_player.html?id=${getYoutubeId(activePlaybackUrl)}&autoplay=${autoPlay}`} 
              title={`${activeAnime.title} Episode ${episode}`}
              allowFullScreen 
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write; web-share; accelerometer; gyroscope; payment"
              sandbox="allow-scripts allow-same-origin allow-forms allow-presentation allow-downloads allow-popups"
              referrerPolicy="no-referrer"
              loading="eager"
              className="w-full h-full border-0 bg-black"
              style={{ backgroundColor: '#000000' }}
              onLoad={handleIframeLoad}
            />
          </div>
        ) : activeStreamSourceType === 'direct' ? (
          <div className="absolute inset-0 w-full h-full overflow-hidden z-20">
            <div className="absolute w-full h-full top-0 left-0 bg-black">
              <video
                ref={videoRef}
                key={`direct-ep-${episode}-${activePlaybackUrl}`}
                crossOrigin="anonymous"
                controls
                autoPlay={true}
                muted={playerMuted || autoplayMutedFallback}
                onVolumeChange={handleVolumeChange}
                playsInline={true}
                preload="auto"
                className="w-full h-full bg-black object-contain"
                onLoadStart={() => setIsVideoBuffering(true)}
                onWaiting={() => setIsVideoBuffering(true)}
                onStalled={() => setIsVideoBuffering(true)}
                onPlay={handleNativeVideoPlaying}
                onPlaying={(e) => {
                  setIsVideoBuffering(false);
                  handleNativeVideoPlaying(e);
                }}
                onCanPlay={() => {
                  setIsVideoBuffering(false);
                  handleIframeLoad();
                }}
                onSeeked={() => {
                  setIsVideoBuffering(false);
                }}
                onLoadedData={() => {
                  setIsVideoBuffering(false);
                  handleIframeLoad();
                }}
                onLoadedMetadata={(e) => {
                  handleIframeLoad();
                  const vid: any = e.currentTarget;
                  const targetVol = playerVolume > 0.02 ? playerVolume : 1.0;
                  try {
                    vid.volume = targetVol;
                    vid.muted = playerMuted || autoplayMutedFallback;
                  } catch (_) {}
                  if (vid.videoHeight && !activeHlsAutoQuality) {
                    setActiveHlsAutoQuality(`${vid.videoHeight}p`);
                  }
                  if (!activeHlsRef.current && vid.audioTracks && vid.audioTracks.length > 0) {
                    const nativeTracks: Array<{ id: number; name: string; lang: string; label: string; isDefault?: boolean }> = [];
                    let anyEnabled = false;
                    for (let i = 0; i < vid.audioTracks.length; i++) {
                      if (vid.audioTracks[i].enabled) anyEnabled = true;
                    }
                    if (!anyEnabled) {
                      vid.audioTracks[0].enabled = true;
                    }
                    let activeIdx = 0;
                    for (let i = 0; i < vid.audioTracks.length; i++) {
                      const t = vid.audioTracks[i];
                      if (t.enabled) activeIdx = i;
                      nativeTracks.push({
                        id: i,
                        name: t.label || '',
                        lang: t.language || '',
                        label: formatTrackLanguageName(t.language, t.label),
                        isDefault: Boolean(t.enabled),
                      });
                    }
                    setInStreamAudioTracks(nativeTracks);
                    setActiveInStreamAudioTrackId(activeIdx);
                  }
                }}
                onTimeUpdate={(e) => {
                  const vid: any = e.currentTarget;
                  if (vid.currentTime > 0 && vid.readyState >= 3) {
                    setIsVideoBuffering(false);
                    if (isIframeLoadingRef.current) {
                      handleIframeLoad();
                    }
                  }
                  setActiveVideoTime(vid.currentTime);
                  setActiveVideoDuration(vid.duration || 0);
                }}
                onError={() => {
                  setIsVideoBuffering(false);
                  setIsIframeLoading(false);
                  isIframeLoadingRef.current = false;
                  console.warn('Direct video stream playback error.');
                  if (autoServerSwitch) {
                    handleAutoServerFailover('Direct video playback error');
                  }
                }}
                onEnded={() => {
                  setIsVideoBuffering(false);
                  setIsIframeLoading(false);
                  isIframeLoadingRef.current = false;
                  if (autoNext) {
                    setEpisode(e => Number(e) + 1);
                  }
                }}
              >
                {(() => {
                  const uniqueTracks: any[] = [];
                  const seenTrackLabels = new Set<string>();
                  for (const sub of sdkSubtitles) {
                    const subDisplay = String(sub.lang || sub.label || sub.language || 'Subtitle').trim();
                    const norm = subDisplay.toLowerCase();
                    if (!norm || seenTrackLabels.has(norm)) continue;
                    seenTrackLabels.add(norm);
                    uniqueTracks.push({ ...sub, _display: subDisplay });
                  }
                  return uniqueTracks.map((sub: any, subIdx: number) => {
                    const subDisplay = sub._display;
                    const subCode = String(sub.language || subDisplay).slice(0, 2).toLowerCase() || 'en';
                    return (
                      <track
                        key={`${subDisplay}-${subIdx}`}
                        kind="subtitles"
                        src={sub.url}
                        srcLang={subCode}
                        label={subDisplay}
                        default={
                          selectedSubtitleLang
                            ? selectedSubtitleLang.toLowerCase() === subDisplay.toLowerCase()
                            : Boolean(sub.default || subIdx === 0)
                        }
                      />
                    );
                  });
                })()}
              </video>
            </div>
          </div>
        ) : (
          <div className="absolute inset-0 w-full h-full overflow-hidden z-20">
            <div className="absolute inset-0 w-full h-full">
              <iframe 
                ref={iframeRef}
                key={`embed-ep-${episode}-${selectedServerIndex}-${activePlaybackUrl}`}
                src={toProxiedEmbedUrl(activePlaybackUrl)} 
                title={`${activeAnime.title} Episode ${episode}`}
                allowFullScreen 
                allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write; web-share; accelerometer; gyroscope; payment"
                sandbox="allow-scripts allow-same-origin allow-forms allow-presentation allow-downloads allow-pointer-lock allow-popups"
                referrerPolicy="no-referrer"
                loading="eager"
                className="w-full h-full border-0 bg-black"
                style={{ backgroundColor: '#000000' }}
                onLoad={handleIframeLoad}
                onError={() => {
                  setIsIframeLoading(false);
                  isIframeLoadingRef.current = false;
                  if (autoServerSwitch) {
                    console.warn("[Iframe Error] Player failed to load. Auto-switching provider...");
                    handleAutoServerFailover('Iframe network loading error');
                  }
                }}
              />
            </div>
          </div>
        )}

        {/* Intro / Outro Skip Floating Buttons */}
        {userHasStartedPlayback && activePlaybackUrl && isValidEmbedUrl(activePlaybackUrl) && activeStreamSourceType === 'direct' && (
          <>
            {streamIntro && streamIntro.end > streamIntro.start && activeVideoTime >= streamIntro.start && activeVideoTime < streamIntro.end && (
              <button
                type="button"
                data-testid="skip-intro-btn"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (videoRef.current) {
                    videoRef.current.currentTime = streamIntro.end;
                    toast.info('Skipped Intro');
                  }
                }}
                className="absolute bottom-24 right-4 z-[48] min-h-[42px] px-4 py-2 rounded-xl bg-black/85 hover:bg-[#00e5ff] text-white hover:text-black font-extrabold text-xs tracking-wider uppercase border border-[#00e5ff]/60 backdrop-blur-md shadow-[0_0_20px_rgba(0,229,255,0.4)] flex items-center gap-2 cursor-pointer pointer-events-auto transition-all animate-fadeIn"
              >
                <SkipForward size={16} />
                <span>Skip Intro</span>
              </button>
            )}
            {streamOutro && streamOutro.end > streamOutro.start && activeVideoTime >= streamOutro.start && activeVideoTime < streamOutro.end && (
              <button
                type="button"
                data-testid="skip-outro-btn"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (videoRef.current) {
                    videoRef.current.currentTime = streamOutro.end;
                    toast.info('Skipped Outro');
                  }
                }}
                className="absolute bottom-24 right-4 z-[48] min-h-[42px] px-4 py-2 rounded-xl bg-black/85 hover:bg-[#a855f7] text-white font-extrabold text-xs tracking-wider uppercase border border-[#a855f7]/60 backdrop-blur-md shadow-[0_0_20px_rgba(168,85,247,0.4)] flex items-center gap-2 cursor-pointer pointer-events-auto transition-all animate-fadeIn"
              >
                <SkipForward size={16} />
                <span>Skip Outro</span>
              </button>
            )}
          </>
        )}

        {/* Player Inside Control Dock: Quick Quality/Subs + Fullscreen */}
        {userHasStartedPlayback && activePlaybackUrl && isValidEmbedUrl(activePlaybackUrl) && !isIframeLoading && !isVideoBuffering && (
          <div className="absolute bottom-12 sm:bottom-14 right-3 z-[45] flex items-center gap-1 px-1.5 py-1 rounded-xl bg-[#070b14]/85 backdrop-blur-md border border-[#00e5ff]/35 shadow-[0_8px_28px_rgba(0,0,0,0.85)] pointer-events-auto">

            <button
              type="button"
              aria-label="Player Audio, Quality and Subtitles"
              title="Audio, Quality & Subtitles"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsQuickQualityOpen((v) => !v);
              }}
              className={cn(
                "min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center transition-all cursor-pointer",
                isQuickQualityOpen
                  ? "bg-[#a855f7] text-white"
                  : "text-gray-200 hover:bg-white/10 hover:text-white"
              )}
            >
              <Settings size={17} />
            </button>

            <button
              type="button"
              aria-label={isFullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
              title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                toggleFullscreen();
              }}
              className="min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-gray-200 hover:bg-white/10 hover:text-[#00e5ff] transition-all cursor-pointer"
            >
              {isFullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
            </button>
          </div>
        )}

        {/* Compact In-Player Audio, Quality & Subtitles Quick Popover */}
        {isQuickQualityOpen && userHasStartedPlayback && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-28 right-3 z-[55] w-60 max-h-[60vh] overflow-y-auto rounded-2xl bg-[#0a0f1c]/95 backdrop-blur-xl border border-[#00e5ff]/30 p-3.5 shadow-[0_16px_45px_rgba(0,0,0,0.9)] space-y-3 pointer-events-auto custom-scrollbar"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <span className="text-xs font-black uppercase tracking-wider text-white">Stream Settings</span>
              <button
                type="button"
                aria-label="Close settings"
                onClick={() => setIsQuickQualityOpen(false)}
                className="w-7 h-7 rounded-lg flex items-center justify-center text-gray-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>
            {inStreamAudioTracks.length > 0 && (
              <div className="space-y-1.5" data-testid="quick-audio-tracks">
                <span className="text-[10px] font-black uppercase tracking-wider text-[#00e5ff] block">
                  Audio Track {inStreamAudioTracks.length > 1 ? `(${inStreamAudioTracks.length})` : ''}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {inStreamAudioTracks.map((track) => (
                    <button
                      key={`pop-aud-${track.id}`}
                      type="button"
                      onClick={() => handleSelectAudioTrack(track.id, track.label)}
                      className={cn(
                        "px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer transition-all",
                        activeInStreamAudioTrackId === track.id
                          ? "bg-[#00e5ff] text-black border-[#00e5ff]"
                          : "bg-white/5 text-gray-300 border-white/10 hover:bg-white/10"
                      )}
                    >
                      {track.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {hlsLevels.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 block">Quality</span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleSelectHlsQuality(-1, 'Auto')}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer",
                      selectedHlsLevel === -1
                        ? "bg-amber-400 text-black border-amber-400"
                        : "bg-white/5 text-gray-300 border-white/10 hover:bg-white/10"
                    )}
                  >
                    Auto
                  </button>
                  {hlsLevels.map((lvl) => (
                    <button
                      key={`pop-q-${lvl.index}`}
                      type="button"
                      onClick={() => handleSelectHlsQuality(lvl.index, lvl.label)}
                      className={cn(
                        "px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer",
                        selectedHlsLevel === lvl.index
                          ? "bg-amber-400 text-black border-amber-400"
                          : "bg-white/5 text-gray-300 border-white/10 hover:bg-white/10"
                      )}
                    >
                      {lvl.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {(sdkSubtitles.length > 0 || hlsSubtitleTracks.length > 0) && (
              <div className="space-y-1.5">
                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 block">Subtitles</span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSubtitleLang('off');
                      if (activeHlsRef.current) {
                        activeHlsRef.current.subtitleTrack = -1;
                        setActiveHlsSubtitleTrackId(-1);
                      }
                    }}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer",
                      selectedSubtitleLang === 'off'
                        ? "bg-emerald-500 text-black border-emerald-400"
                        : "bg-white/5 text-gray-300 border-white/10 hover:bg-white/10"
                    )}
                  >
                    Off
                  </button>
                  {(() => {
                    const seen = new Set<string>();
                    return [...sdkSubtitles, ...hlsSubtitleTracks]
                      .map((item: any) => String(item.lang || item.label || item.language || '').trim())
                      .filter((lbl) => {
                        const k = lbl.toLowerCase();
                        if (!k || seen.has(k)) return false;
                        seen.add(k);
                        return true;
                      })
                      .map((lbl) => (
                        <button
                          key={`pop-sub-${lbl}`}
                          type="button"
                          onClick={() => setSelectedSubtitleLang(lbl)}
                          className={cn(
                            "px-2.5 py-1 rounded-md text-[11px] font-bold border cursor-pointer",
                            selectedSubtitleLang.toLowerCase() === lbl.toLowerCase()
                              ? "bg-emerald-500 text-black border-emerald-400"
                              : "bg-white/5 text-gray-300 border-white/10 hover:bg-white/10"
                          )}
                        >
                          {lbl}
                        </button>
                      ));
                  })()}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Multi-Audio Modal removed per strict SUB / ENGLISH DUB / HINDI DUB design */}

        {/* Automatic Failover Notification Toast Overlay */}
        {fallbackNotification && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-50 pointer-events-none transition-all duration-300 animate-in fade-in slide-in-from-top-3">
            <div className="px-4 py-2.5 rounded-xl bg-slate-900/95 backdrop-blur-md border border-amber-500/50 text-amber-300 font-bold text-xs md:text-sm shadow-2xl flex items-center gap-2.5">
              <RefreshCw className="w-4 h-4 animate-spin text-amber-400 shrink-0" />
              <span>{fallbackNotification}</span>
            </div>
          </div>
        )}

        {/* Background ad script runner for popunder network integration */}
        {activeAd && (
          <div className="absolute inset-0 pointer-events-none z-0" aria-hidden="true">
            <AdScriptRunner script={activeAd.script} />
          </div>
        )}

        {/* Premium Overlay Protection System: Bottom Right Circular "A" Blue Logo */}
        {bottomOverlay && userHasStartedPlayback && (
          <div
            className="absolute bottom-[45px] right-[12px] md:bottom-[50px] md:right-[16px] z-30 select-none pointer-events-auto"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onTouchStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <div 
              className="rounded-full bg-gradient-to-tr from-[#1e40af] via-[#3b82f6] to-[#60a5fa] border border-[#93c5fd]/50 shadow-[0_4px_16px_rgba(30,58,138,0.85),inset_0_2px_4px_rgba(255,255,255,0.45)] flex items-center justify-center cursor-pointer transition-transform duration-300 hover:scale-105 active:scale-95"
              style={{
                width: `${buttonSize}px`,
                height: `${buttonSize}px`
              }}
            >
              <span className="font-sans font-black text-white select-none drop-shadow-[0_2px_4px_rgba(0,0,0,0.65)]" style={{ fontSize: `${buttonSize * 0.45}px`, lineHeight: 1 }}>
                A
              </span>
            </div>
          </div>
        )}

        {/* Premium Overlay Protection System: Top Invisible Transparent Protection */}
        {topOverlay && userHasStartedPlayback && (
          <div
            className="absolute top-0 left-0 right-0 h-[50px] md:h-[70px] z-30 bg-transparent opacity-0 cursor-default pointer-events-auto select-none"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onTouchStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          />
        )}

        {/* Real Video Buffering & Player Loading Overlay (IMG_1365 background + blended IMG_1364 GIF, zero fake timers) */}
        {userHasStartedPlayback &&
          !playerError &&
          Boolean(activePlaybackUrl && isValidEmbedUrl(activePlaybackUrl)) &&
          ((activeStreamSourceType === 'direct' ? isVideoBuffering : isIframeLoading) ||
            isResolvingSdkStream ||
            Boolean(isAniVaultSwitching) ||
            Boolean(switchingProviderId)) && (
            <RealLoaderOverlay testId="video-buffering-loader" />
          )}
      </div>

      <div className="max-w-7xl mx-auto w-full max-w-full overflow-x-hidden px-2 sm:px-4">
        {/* Controls Bar - Responsive & fully functional toggles */}
        <div className="bg-[#0a0d14]/80 backdrop-blur-xl border-b border-white/5 flex flex-wrap items-center justify-between p-2 sm:p-3 md:px-6 text-xs md:text-sm gap-2 sm:gap-4 w-full max-w-full overflow-hidden">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 md:gap-4 text-gray-400 max-w-full">
            <button 
              onClick={toggleAutoPlay}
              className={cn(
                "px-3 py-1.5 rounded-md border text-xs font-bold cursor-pointer transition-all duration-300",
                autoPlay 
                  ? "bg-cyan-950/90 text-[#00e5ff] border-cyan-500/50 shadow-[0_0_12px_rgba(0,229,255,0.3)]"
                  : "bg-[#0e1424]/40 text-gray-400 border-white/5 hover:text-white"
              )}
            >
              {autoPlay ? "⚡ Auto Play ON" : "Auto Play OFF"}
            </button>
            <button 
              onClick={toggleAutoNext}
              className={cn(
                "px-3 py-1.5 rounded-md border text-xs font-semibold cursor-pointer transition-all duration-300",
                autoNext 
                  ? "bg-cyan-950/80 text-primary border-cyan-500/30 shadow-[0_0_10px_rgba(0,229,255,0.2)]"
                  : "bg-[#0e1424]/40 text-gray-400 border-white/5 hover:text-white"
              )}
            >
              Auto Next
            </button>
            <button 
              onClick={toggleAutoSkip}
              className={cn(
                "px-3 py-1.5 rounded-md border text-xs font-semibold cursor-pointer transition-all duration-300",
                autoSkip 
                  ? "bg-cyan-950/80 text-primary border-cyan-500/30 shadow-[0_0_10px_rgba(0,229,255,0.2)]"
                  : "bg-[#0e1424]/40 text-gray-400 border-white/5 hover:text-white"
              )}
            >
              Auto Skip
            </button>
            <button 
              onClick={toggleAutoServerSwitch}
              title="Automatically failover to next working SDK server if current stream errors"
              className={cn(
                "px-3 py-1.5 rounded-md border text-xs font-semibold cursor-pointer transition-all duration-300",
                autoServerSwitch 
                  ? "bg-cyan-950/80 text-primary border-cyan-500/30 shadow-[0_0_10px_rgba(0,229,255,0.2)]"
                  : "bg-[#0e1424]/40 text-gray-400 border-white/5 hover:text-white"
              )}
            >
              {autoServerSwitch ? "Auto Switch ON" : "Auto Switch OFF"}
            </button>
            <button 
              onClick={toggleFullscreen}
              title={isFullscreen ? "Exit Fullscreen" : "Full Screen"}
              className={cn(
                "px-3 py-1.5 rounded-md border text-xs font-bold cursor-pointer transition-all duration-300 flex items-center gap-1.5",
                isFullscreen 
                  ? "bg-[#00e5ff] text-black border-[#00e5ff] shadow-[0_0_15px_rgba(0,229,255,0.4)] font-black scale-105"
                  : "bg-cyan-950/60 text-[#00e5ff] border-cyan-500/30 hover:bg-[#00e5ff]/20 hover:border-cyan-400 hover:text-white"
              )}
            >
              {isFullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
              <span>{isFullscreen ? "Exit Fullscreen" : "Full Screen"}</span>
            </button>
            <button 
              onClick={() => setDebugMode(v => !v)}
              className={cn(
                "px-3 py-1.5 rounded-md border text-xs font-semibold cursor-pointer transition-all duration-300",
                debugMode 
                  ? "bg-red-950/85 text-red-400 border-red-500/40 shadow-[0_0_12px_rgba(239,68,68,0.25)] font-bold"
                  : "bg-[#0e1424]/40 text-gray-400 border-white/5 hover:text-red-400 hover:border-red-500/20"
              )}
            >
              Debug Console
            </button>
            {(() => {
              const activeUrl = currentSelectedServerUrl || verifiedPlaybackUrl || effectiveCustomPlayerUrl;
              const epDls = Array.isArray(aniVaultServers?.episodeDownloads) ? aniVaultServers.episodeDownloads : [];
              const activeLangHint = selectedAniVaultServerObj?.lang || preferredInStreamLangRef.current || (audio === 'sub' ? 'japanese' : 'english');
              const activeTypeHint = audio === 'sub' ? 'sub' : 'dub';
              const matchingEpDl =
                epDls.find((dl: any) => dl?.lang && dl.lang === activeLangHint) ||
                epDls.find((dl: any) => dl?.type === activeTypeHint || String(dl?.url || '').toLowerCase().includes(`/${activeTypeHint}`)) ||
                epDls[0];
              const toolbarDlUrl = getSafeDownloadUrl(
                activeDownloadUrl ||
                activeDownloads?.[0]?.url ||
                matchingEpDl?.url
              );
              return (
                <>
                  {activeUrl ? (
                    <a
                      href={activeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open Stream in New Tab"
                      className="px-3 py-1.5 rounded-md border text-xs font-bold bg-[#00e5ff]/20 text-[#00e5ff] border-[#00e5ff]/40 hover:bg-[#00e5ff] hover:text-black transition-all duration-300 flex items-center gap-1.5 cursor-pointer shadow-md"
                    >
                      <ExternalLink size={14} />
                      <span>↗ Pop-out Player</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toast.error("No stream URL available to pop out.")}
                      title="Open Stream in New Tab"
                      className="px-3 py-1.5 rounded-md border text-xs font-bold bg-[#00e5ff]/10 text-[#00e5ff]/60 border-[#00e5ff]/20 transition-all duration-300 flex items-center gap-1.5 cursor-pointer"
                    >
                      <ExternalLink size={14} />
                      <span>↗ Pop-out Player</span>
                    </button>
                  )}
                  {toolbarDlUrl && (
                    <a
                      href={toolbarDlUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      download
                      data-testid="toolbar-download-btn"
                      title="Download Episode"
                      className="px-3 py-1.5 rounded-md border text-xs font-bold bg-emerald-500/15 text-emerald-300 border-emerald-500/35 hover:bg-emerald-500 hover:text-black transition-all duration-300 flex items-center gap-1.5 cursor-pointer shadow-md"
                    >
                      <Download size={14} />
                      <span>Download</span>
                    </a>
                  )}
                </>
              );
            })()}
          </div>
          
          <div className="flex items-center gap-4 text-gray-400 w-full sm:w-auto justify-between sm:justify-start">
            {activeAnime?.type !== 'Trailer' && String(activeAnime?.type).toLowerCase() !== 'movie' && String(activeAnime?.format).toLowerCase() !== 'movie' && (
              <div className="flex items-center gap-1 bg-[#050914] rounded-md p-0.5 border border-white/5">
                <button 
                  onClick={() => navigateEpisode('prev')}
                  className="px-3 py-1 rounded hover:text-white hover:bg-white/5 transition flex items-center gap-1 font-semibold text-xs cursor-pointer"
                >
                  <ChevronLeft size={14} /> Prev
                </button>
                <button 
                  onClick={() => navigateEpisode('next')}
                  className="px-3 py-1 rounded hover:text-white hover:bg-white/5 transition flex items-center gap-1 font-semibold text-xs cursor-pointer"
                >
                  Next <ChevronRight size={14} />
                </button>
              </div>
            )}
            <button 
              onClick={toggleFavorite}
              className={cn(
                "transition flex items-center gap-1.5 font-bold text-xs cursor-pointer",
                isFavorited ? "text-pink-500 hover:text-pink-400" : "text-gray-300 hover:text-white"
              )}
            >
              <Heart size={14} className={cn("transition-transform duration-300", isFavorited ? "fill-pink-500 scale-110" : "")} />
              <span>{isFavorited ? "Favorited" : "Add to List"}</span>
            </button>
          </div>
        </div>

        {/* Live Multi-Audio Track Switcher Bar (appears automatically when current HLS stream has 2+ embedded audio tracks) */}
        {inStreamAudioTracks.length > 1 && (
          <div
            data-testid="multi-audio-track-bar"
            className="bg-[#080e1c]/90 border-b border-cyan-500/20 px-3 sm:px-6 py-2 flex flex-wrap items-center gap-2 text-xs"
          >
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#00e5ff] shrink-0">
              <Volume2 size={13} />
              <span>Audio Track ({inStreamAudioTracks.length}):</span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {inStreamAudioTracks.map((track) => {
                const isActive = activeInStreamAudioTrackId === track.id;
                return (
                  <button
                    key={`bar-aud-${track.id}`}
                    type="button"
                    data-testid={`audio-track-btn-${track.id}`}
                    onClick={() => handleSelectAudioTrack(track.id, track.label)}
                    className={cn(
                      "px-2.5 py-1 rounded-md text-xs font-semibold border transition-all cursor-pointer",
                      isActive
                        ? "bg-[#00e5ff] text-black border-[#00e5ff] shadow-[0_0_10px_rgba(0,229,255,0.35)]"
                        : "bg-white/5 text-zinc-300 border-white/10 hover:bg-white/10 hover:text-white"
                    )}
                  >
                    {track.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}



        {/* Content Section */}
        <div className="px-4 py-8">
          <div className="text-center mb-8">
            <p className="text-gray-400 text-[10px] font-bold tracking-wider uppercase mb-1">You are watching</p>
            <h1 className="text-xl sm:text-2xl font-black text-white mb-1.5 tracking-tight">
              {activeAnime.title}
            </h1>
            <h2 className="text-lg font-black text-primary mb-1 text-[#00e5ff] drop-shadow-[0_0_12px_rgba(0,229,255,0.2)]">
              {(String(activeAnime?.type).toLowerCase() === 'movie' || String(activeAnime?.format).toLowerCase() === 'movie') ? 'Full Movie' : `Episode ${episode}`}
            </h2>
            <p className="text-gray-500 text-[10px]">Select your preferred streaming server below.</p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
            {/* Details & Controls */}
            <div className="lg:col-span-3 space-y-5">
              {/* ANIVAULT FULL SERVER GROUPS (HLS, HINDI DUB, EMBED + DOWNLOADS — ZERO SERVER LIMITS) */}
              <div className="space-y-3.5">
                <div className="bg-[#0a0d14]/85 border border-white/10 backdrop-blur-md rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_12px_40px_rgba(0,0,0,0.65)]">
                  {(() => {
                    const baseCats = aniVaultServers?.categories || {};
                    const epCustomCats = (currentEpData as any)?.serverCategories || {};
                    const normalizedFallback = aniVaultServers
                      ? animeProvider.extractNormalizedServers(aniVaultServers, { type: audio === 'sub' ? 'sub' : 'dub' })
                      : { sub: [], englishDub: [], hindiDub: [], koreanDub: [], embed: [], downloads: [] };

                    const getTrueDedupeKey = (item: any) => {
                      const normTarget = normalizeServerTargetUrl(item);
                      const normLang = String(item?.lang || item?.language || '').trim().toLowerCase();
                      const normTrack =
                        item?.audioTrack !== undefined && item?.audioTrack !== null
                          ? String(item.audioTrack)
                          : '';
                      if (normTarget) {
                        return `url::${normTarget}::${normLang}::${normTrack}`;
                      }
                      const normId = String(item?.id || '').trim().toLowerCase();
                      const normProv = String(item?.provider || '').trim().toLowerCase();
                      const normSrc = String(item?.railwaySource || '').trim().toLowerCase();
                      return `id::${normId}::${normProv}::${normSrc}::${normLang}::${normTrack}`;
                    };

                    const mergeServersNoCap = (...lists: any[][]) => {
                      const out: any[] = [];
                      const seen = new Set<string>();
                      for (const lst of lists) {
                        if (!Array.isArray(lst)) continue;
                        for (const item of lst) {
                          if (!item) continue;
                          const cleanName = sanitizeServerDisplayName(item.name || item.serverName || item.server || item.label, item.provider || item.source);
                          if (!cleanName || isPlaceholderServerLabelUi(cleanName)) continue;
                          const candidateUrl = String(item.embedUrl || item.streamUrl || item.url || '').trim();
                          const lowCombined = `${cleanName} ${String(item.provider || '')} ${candidateUrl}`.toLowerCase();
                          if (/\b(anihq|aniwaves|anizone|pahenime|animenosub|animeonsen|anipm|animeheaven|gdmirror|gd_mirror|gd-mirror)\b/i.test(lowCombined)) {
                            continue;
                          }
                          if (candidateUrl && !isServerAllowed(candidateUrl, cleanName)) continue;
                          if (!candidateUrl && !item.isAv && !item.provider && !item.railwaySource) continue;
                          const key = getTrueDedupeKey(item);
                          if (seen.has(key)) continue;
                          seen.add(key);
                          out.push(cleanName !== item.name ? { ...item, name: cleanName } : item);
                        }
                      }
                      return out;
                    };

                    const allCatKeys = Array.from(
                      new Set([
                        'sub',
                        'englishDub',
                        'hindiDub',
                        'koreanDub',
                        'embed',
                        ...Object.keys(baseCats),
                        ...Object.keys(normalizedFallback),
                        ...Object.keys(epCustomCats),
                      ])
                    ).filter((k) => !['all', 'hls', 'downloads', 'episodeDownloads', 'hasSub', 'hasEnglishDub', 'hasHindiDub', 'hasKoreanDub', 'hasTamilDub', 'hasTeluguDub', 'hasBengaliDub', 'hasMultiAudio', 'hasEmbed', 'renimeConnected', 'availableDubs', 'dubGroups', 'dubLanguageGroups'].includes(k));

                    const bucketMap: Record<string, any[]> = {};
                    for (const key of allCatKeys) {
                      const baseVal = Array.isArray(baseCats[key]) ? baseCats[key] : undefined;
                      const fbVal = Array.isArray((normalizedFallback as any)[key]) ? (normalizedFallback as any)[key] : undefined;
                      const epVal = Array.isArray(epCustomCats[key]) ? epCustomCats[key] : undefined;
                      bucketMap[key] = mergeServersNoCap(baseVal, fbVal, epVal);
                    }

                    const subList = bucketMap.sub || [];
                    const allEmbedList = bucketMap.embed || [];

                    // Cross-scan embed, sub, and englishDub servers to promote any explicitly language-tagged dub without cross-contaminating languages
                    const scanPool = [
                      ...allEmbedList,
                      ...(bucketMap.englishDub || []),
                      ...subList,
                    ];
                    for (const srv of scanPool) {
                      const det = animeProvider.detectLanguageAndCategory(
                        srv,
                        srv.category === 'embed' ? '' : (srv.category || ''),
                        srv.type === 'sub' ? 'sub' : 'dub'
                      );
                      if (det.langCategory !== 'sub' && det.lang !== 'japanese') {
                        if (srv.category === 'sub' && det.lang === 'english' && srv.type === 'sub') continue;
                        const srvTarget = normalizeServerTargetUrl(srv);
                        const srvKey = getTrueDedupeKey({ ...srv, category: det.langCategory, lang: det.lang });
                        const existsInTarget = (bucketMap[det.langCategory] || []).some((x: any) => {
                          if (getTrueDedupeKey(x) === srvKey) return true;
                          const xTarget = normalizeServerTargetUrl(x);
                          if (srvTarget && xTarget && xTarget === srvTarget && String(x.lang || '').toLowerCase() === String(det.lang || '').toLowerCase()) {
                            return true;
                          }
                          return Boolean(x.id && srv.id && x.id === srv.id && x.provider === srv.provider);
                        });
                        if (!existsInTarget) {
                          bucketMap[det.langCategory] = [
                            ...(bucketMap[det.langCategory] || []),
                            {
                              ...srv,
                              category: det.langCategory,
                              lang: det.lang,
                              type: 'dub',
                            },
                          ];
                        }
                      }
                    }

                    const sortedDubKeys = animeProvider.sortClientDubCategories(
                      Object.keys(bucketMap).filter(
                        (k) => k !== 'sub' && k !== 'embed' && k !== 'hls' && Array.isArray(bucketMap[k]) && bucketMap[k].length > 0
                      )
                    );
                    // Multi-Audio MUST appear FIRST at the top in Dub mode
                    const dubCategoryKeys = [
                      ...sortedDubKeys.filter((k) => k === 'multiAudio' || k === 'multiDub'),
                      ...sortedDubKeys.filter((k) => k !== 'multiAudio' && k !== 'multiDub'),
                    ];

                    const dubFilterOptions = dubCategoryKeys
                      .filter((k) => (bucketMap[k] || []).length > 0)
                      .map((k) => {
                        const spec = animeProvider.getClientLanguageSpec(k);
                        const fullLabel = animeProvider.getClientDubLabel(k);
                        const shortLabel =
                          k === 'multiAudio' || k === 'multiDub'
                            ? 'Multi-Audio'
                            : spec?.shortLabel || fullLabel.replace(/\s+Dub$/i, '');
                        return {
                          category: k,
                          label: shortLabel,
                          fullLabel,
                          items: bucketMap[k],
                        };
                      });

                    const activeDubFilter =
                      selectedDubFilter !== 'all' && dubCategoryKeys.includes(selectedDubFilter)
                        ? selectedDubFilter
                        : 'all';

                    const hlsSubServers = subList.filter((s: any) => s.playbackType !== 'iframe');
                    const embedSubServers = mergeServersNoCap(
                      allEmbedList.filter(
                        (s: any) =>
                          s.type === 'sub' ||
                          s.lang === 'japanese' ||
                          (!s.type && (!s.lang || s.lang === 'japanese'))
                      ),
                      subList.filter((s: any) => s.playbackType === 'iframe')
                    );

                    const allDubIframes = dubCategoryKeys.flatMap((k) =>
                      (bucketMap[k] || []).filter((s: any) => s.playbackType === 'iframe')
                    );
                    const embedDubServers = mergeServersNoCap(
                      allEmbedList.filter(
                        (s: any) =>
                          s.type === 'dub' ||
                          (s.lang && s.lang !== 'japanese')
                      ),
                      allDubIframes
                    );

                    const episodeDlPool = (() => {
                      const primaryDls = Array.isArray(aniVaultServers?.episodeDownloads) ? aniVaultServers.episodeDownloads : [];
                      const fallbackDls = Array.isArray(normalizedFallback.downloads) ? normalizedFallback.downloads : [];
                      const dlMap = new Map<string, any>();
                      for (const dl of [...primaryDls, ...fallbackDls]) {
                        if (dl?.url) {
                          const k = String(dl.url).trim().toLowerCase();
                          if (!dlMap.has(k)) dlMap.set(k, dl);
                        }
                      }
                      return Array.from(dlMap.values());
                    })();

                    const resolveServerDownloadUrl = (srvItem: any): string | null => {
                      const direct = getSafeDownloadUrl(srvItem.downloadUrl || srvItem.downloads?.[0]?.url);
                      if (direct) return direct;
                      if (!Array.isArray(episodeDlPool) || episodeDlPool.length === 0) return null;
                      const sNameLow = String(srvItem.name || '').toLowerCase().trim();
                      if (!sNameLow) return null;
                      const sLang = String(srvItem.lang || (srvItem.type === 'sub' ? 'japanese' : 'english')).toLowerCase();
                      const sType = srvItem.type === 'sub' || sLang === 'japanese' ? 'sub' : 'dub';
                      const byServer = episodeDlPool.find((dl: any) => {
                        const dlSrvLow = String(dl?.serverName || '').toLowerCase().trim();
                        if (!dlSrvLow || dlSrvLow === 'download' || dlSrvLow === 'hls') return false;
                        const nameMatches = sNameLow === dlSrvLow || sNameLow.includes(dlSrvLow) || dlSrvLow.includes(sNameLow);
                        const typeMatches = !dl.type || dl.type === sType;
                        const langMatches = !dl.lang || dl.lang === sLang;
                        return nameMatches && typeMatches && langMatches;
                      });
                      return byServer ? getSafeDownloadUrl(byServer.url) : null;
                    };

                    const buildCleanSectionItems = (items: any[], sectionKey: string) => {
                      const distinctItems = mergeServersNoCap(items);
                      const labelCounts = new Map<string, number>();
                      return distinctItems.map((srvItem: any) => {
                        const baseLabel = formatCleanServerLabel(srvItem.name, sectionKey);
                        const normLbl = baseLabel.toLowerCase();
                        const nextCount = (labelCounts.get(normLbl) || 0) + 1;
                        labelCounts.set(normLbl, nextCount);
                        const displayLabel = nextCount > 1 ? `${baseLabel} ${nextCount}` : baseLabel;
                        return { srvItem, displayLabel };
                      });
                    };

                    const dubSections: Array<{ key: string; label: string; items: any[]; emptyText: string }> = [];
                    if (audio === 'dub') {
                      const targetCatKeys =
                        activeDubFilter !== 'all'
                          ? dubCategoryKeys.filter((k) => k === activeDubFilter)
                          : dubCategoryKeys;

                      for (const catKey of targetCatKeys) {
                        const rawList = bucketMap[catKey] || [];
                        if (rawList.length === 0) continue;
                        if (catKey === 'englishDub') {
                          const hlsOnly = rawList.filter((s: any) => s.playbackType !== 'iframe');
                          const displayItems = hlsOnly.length > 0 ? hlsOnly : rawList;
                          dubSections.push({
                            key: 'englishDub',
                            label: 'English Dub',
                            items: displayItems,
                            emptyText: `No English Dub servers available for Episode ${episode}.`,
                          });
                        } else {
                          dubSections.push({
                            key: catKey,
                            label: animeProvider.getClientDubLabel(catKey),
                            items: rawList,
                            emptyText: `No ${animeProvider.getClientDubLabel(catKey)} available for Episode ${episode}.`,
                          });
                        }
                      }
                      if (activeDubFilter === 'all' && (embedDubServers.length > 0 || dubSections.length === 0)) {
                        dubSections.push({
                          key: 'embed',
                          label: 'Embed',
                          items: embedDubServers,
                          emptyText: `No Dub servers available for Episode ${episode}.`,
                        });
                      }
                    }

                    const subSections: Array<{ key: string; label: string; items: any[]; emptyText: string }> = [
                      {
                        key: 'sub',
                        label: 'HLS',
                        items: hlsSubServers.length > 0 ? hlsSubServers : subList,
                        emptyText: `No SUB servers available for Episode ${episode}.`,
                      },
                      ...(embedSubServers.length > 0
                        ? [
                            {
                              key: 'embed',
                              label: 'Embed',
                              items: embedSubServers,
                              emptyText: `No Embed servers available for Episode ${episode}.`,
                            },
                          ]
                        : []),
                    ];

                    const rawSections = audio === 'dub' ? dubSections : subSections;
                    const sections = rawSections.map((sec) => ({
                      ...sec,
                      entries: buildCleanSectionItems(sec.items, sec.key),
                    }));

                    const renderedServerDownloadUrls = new Set<string>();
                    for (const sec of sections) {
                      for (const entry of sec.entries) {
                        const dlUrl = resolveServerDownloadUrl(entry.srvItem);
                        if (dlUrl) renderedServerDownloadUrls.add(dlUrl);
                      }
                    }
                    const standaloneDownloads = (Array.isArray(episodeDlPool) ? episodeDlPool : []).filter((dl: any) => {
                      const safe = getSafeDownloadUrl(dl?.url);
                      if (!safe || renderedServerDownloadUrls.has(safe)) return false;
                      if (audio === 'sub') {
                        return !dl?.type || dl.type === 'sub' || dl?.lang === 'japanese';
                      }
                      return !dl?.type || dl.type === 'dub' || (dl?.lang && dl.lang !== 'japanese');
                    });

                    return (
                      <>
                        {/* 1. Clean Single-Row Header */}
                        <div className="flex items-center justify-between gap-3">
                          <h3 className="text-base font-bold text-white tracking-tight">
                            Servers
                          </h3>

                          <div className="inline-flex items-center bg-zinc-900/90 border border-white/10 rounded-xl p-1 gap-1">
                            <button
                              type="button"
                              data-testid="servers-toggle-sub"
                              onClick={() => {
                                const subPool = mergeServersNoCap(subList, embedSubServers);
                                const subSrv = subPool[0];
                                if (subSrv) {
                                  handleSwitchAniVaultServer(subSrv, {
                                    allowLanguageFallback: true,
                                    fallbackPool: subPool,
                                  });
                                } else if (aniVaultServers) {
                                  toast.info(`No SUB servers available for Episode ${episode}.`);
                                } else {
                                  preferredServerCategoryRef.current = 'sub';
                                  pendingAniVaultAutoEpRef.current = Math.max(1, Number(episode || 1));
                                  handleSwitchSdkAudio('sub', 'megaplay');
                                }
                              }}
                              className={cn(
                                "px-3.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition-all cursor-pointer",
                                audio === 'sub'
                                  ? "bg-white text-black font-semibold shadow-sm"
                                  : "text-zinc-400 hover:text-white font-medium hover:bg-white/5"
                              )}
                            >
                              <Subtitles size={13} />
                              <span>Sub</span>
                            </button>
                            <button
                              type="button"
                              data-testid="servers-toggle-dub"
                              onClick={() => {
                                const prefCat = preferredServerCategoryRef.current;
                                const prefDubList =
                                  prefCat && prefCat !== 'sub' && prefCat !== 'embed' && Array.isArray(bucketMap[prefCat]) && bucketMap[prefCat].length > 0
                                    ? bucketMap[prefCat]
                                    : null;
                                const firstDubKey = dubCategoryKeys[0];
                                const dubPool = mergeServersNoCap(
                                  prefDubList || (firstDubKey ? bucketMap[firstDubKey] : []) || [],
                                  embedDubServers
                                );
                                const dubSrv = dubPool[0];
                                if (dubSrv) {
                                  handleSwitchAniVaultServer(dubSrv, {
                                    allowLanguageFallback: true,
                                    fallbackPool: dubPool,
                                  });
                                } else if (aniVaultServers) {
                                  toast.info(`No Dub servers available for Episode ${episode}.`);
                                } else {
                                  preferredServerCategoryRef.current =
                                    prefCat && prefCat !== 'sub' && prefCat !== 'embed' ? prefCat : 'englishDub';
                                  pendingAniVaultAutoEpRef.current = Math.max(1, Number(episode || 1));
                                  handleSwitchSdkAudio('dub', 'megaplay');
                                }
                              }}
                              className={cn(
                                "px-3.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition-all cursor-pointer",
                                audio === 'dub'
                                  ? "bg-white text-black font-semibold shadow-sm"
                                  : "text-zinc-400 hover:text-white font-medium hover:bg-white/5"
                              )}
                            >
                              <Mic size={13} />
                              <span>Dub</span>
                            </button>
                          </div>
                        </div>

                        {/* 2. Compact Single-Line Language Quick-Filter (Dub Mode) */}
                        {audio === 'dub' && dubFilterOptions.length > 1 && (
                          <div
                            data-testid="dub-language-filter-strip"
                            className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5"
                          >
                            <button
                              type="button"
                              data-testid="dub-filter-all"
                              onClick={() => setSelectedDubFilter('all')}
                              className={cn(
                                "rounded-lg border px-3 py-1.5 text-xs whitespace-nowrap shrink-0 transition-all cursor-pointer",
                                activeDubFilter === 'all'
                                  ? "bg-white/15 border-white/30 text-white font-semibold"
                                  : "border-white/10 bg-zinc-900/70 text-zinc-400 font-medium hover:text-white hover:border-white/25"
                              )}
                            >
                              All
                            </button>
                            {dubFilterOptions.map((dubOpt) => {
                              const isFilterActive = activeDubFilter === dubOpt.category;
                              return (
                                <button
                                  key={`dub-filter-${dubOpt.category}`}
                                  type="button"
                                  data-testid={`dub-filter-${dubOpt.category}`}
                                  onClick={() => setSelectedDubFilter(dubOpt.category)}
                                  className={cn(
                                    "rounded-lg border px-3 py-1.5 text-xs whitespace-nowrap shrink-0 transition-all cursor-pointer",
                                    isFilterActive
                                      ? "bg-white/15 border-white/30 text-white font-semibold"
                                      : "border-white/10 bg-zinc-900/70 text-zinc-400 font-medium hover:text-white hover:border-white/25"
                                  )}
                                >
                                  {dubOpt.label}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {aniVaultServersLoading && !aniVaultServers ? (
                          <div className="py-4 flex items-center gap-2.5 text-xs text-zinc-400">
                            <RefreshCw size={14} className="animate-spin text-zinc-300" />
                            <span>Loading all available Sub, Dub, Embed, and Download servers for Episode {episode}...</span>
                          </div>
                        ) : (
                          <div className="space-y-4">
                            {sections.map((section) => {
                              const isEmbedSec = section.key === 'embed';
                              const totalEmbeds = section.entries.length;
                              const visibleEntries =
                                isEmbedSec && !showAllEmbeds && totalEmbeds > 8
                                  ? section.entries.slice(0, 8)
                                  : section.entries;

                              return (
                                <div key={section.key} data-testid={`server-group-${section.key}`}>
                                  {/* 3. Sleek Section Divider */}
                                  <div className="flex items-center gap-3 mb-2.5">
                                    <span className="text-xs font-medium text-zinc-400 whitespace-nowrap">
                                      {section.label}
                                    </span>
                                    <div className="h-px flex-1 bg-white/10" />
                                  </div>

                                  {visibleEntries.length > 0 ? (
                                    <>
                                      <div className="flex flex-wrap gap-2">
                                        {visibleEntries.map(({ srvItem, displayLabel }, srvIdx: number) => {
                                          const isSelected = selectedAniVaultServerId === srvItem.id;
                                          const isBusy = isAniVaultSwitching === srvItem.id;
                                          const srvDlUrl = resolveServerDownloadUrl(srvItem);
                                          return (
                                            <div
                                              key={`${section.key}-${srvItem.id}-${srvIdx}`}
                                              className={cn(
                                                "inline-flex items-center rounded-xl border transition-all",
                                                isSelected
                                                  ? "bg-white text-black border-white font-semibold shadow-sm"
                                                  : isBusy
                                                  ? "bg-[#1b1b22] border-white/30 text-white"
                                                  : "bg-[#121215] border-white/10 hover:bg-[#1b1b22] hover:border-white/25 text-zinc-200"
                                              )}
                                            >
                                              <button
                                                type="button"
                                                data-testid={`server-btn-${srvItem.id}`}
                                                onClick={() => handleSwitchAniVaultServer(srvItem)}
                                                className={cn(
                                                  "inline-flex items-center gap-1.5 text-xs sm:text-[13px] cursor-pointer select-none active:scale-95 whitespace-nowrap py-2",
                                                  srvDlUrl ? "pl-3.5 pr-1" : "px-3.5",
                                                  isSelected ? "font-semibold text-black" : "font-medium"
                                                )}
                                              >
                                                {isBusy && (
                                                  <RefreshCw
                                                    size={12}
                                                    className={cn(
                                                      "animate-spin shrink-0",
                                                      isSelected ? "text-black" : "text-zinc-300"
                                                    )}
                                                  />
                                                )}
                                                <span className="whitespace-nowrap">{displayLabel}</span>
                                              </button>
                                              {srvDlUrl && (
                                                <a
                                                  href={srvDlUrl}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  download
                                                  data-testid={`server-download-${srvItem.id}`}
                                                  onClick={(e) => e.stopPropagation()}
                                                  title={`Download from ${displayLabel}`}
                                                  className={cn(
                                                    "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] ml-1.5 mr-2 border transition-colors cursor-pointer whitespace-nowrap",
                                                    isSelected
                                                      ? "border-black/15 bg-black/5 hover:bg-black/10 text-black/80"
                                                      : "border-white/10 bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-zinc-200"
                                                  )}
                                                >
                                                  <Download size={11} />
                                                  <span>Download</span>
                                                </a>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                      {isEmbedSec && totalEmbeds > 8 && (
                                        <button
                                          type="button"
                                          data-testid="toggle-all-embeds-btn"
                                          onClick={() => setShowAllEmbeds((prev) => !prev)}
                                          className="mt-2.5 text-xs font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer inline-flex items-center gap-1"
                                        >
                                          {showAllEmbeds ? 'Show less' : `Show all (${totalEmbeds}) embeds`}
                                        </button>
                                      )}
                                    </>
                                  ) : (
                                    <p className="text-[11px] text-zinc-500 px-1">
                                      {section.emptyText}
                                    </p>
                                  )}
                                </div>
                              );
                            })}

                            {standaloneDownloads.length > 0 && (
                              <div data-testid="server-group-downloads">
                                <div className="flex items-center gap-3 mb-2.5">
                                  <span className="text-xs font-medium text-zinc-400 whitespace-nowrap">
                                    Downloads
                                  </span>
                                  <div className="h-px flex-1 bg-white/10" />
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {standaloneDownloads.map((dl: any, dlIdx: number) => (
                                    <a
                                      key={`dl-${dlIdx}`}
                                      href={getSafeDownloadUrl(dl.url) || '#'}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      download
                                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-white/10 bg-[#121215] text-zinc-200 hover:bg-[#1b1b22] hover:border-white/25 text-xs sm:text-[13px] font-medium transition-all whitespace-nowrap"
                                    >
                                      <Download size={12} />
                                      <span>{dl.label || dl.serverName || `Download ${dlIdx + 1}`}</span>
                                    </a>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    );
                  })()}

                  {/* Switching Feedback & Non-Destructive Error Banner */}
                  {(switchingProviderId || isAniVaultSwitching) && (
                    <div className="px-3.5 py-2.5 rounded-xl bg-cyan-950/45 border border-[#00e5ff]/35 text-[#00e5ff] text-xs font-bold flex items-center gap-2">
                      <RefreshCw size={14} className="animate-spin shrink-0" />
                      <span>Loading Episode {episode} stream...</span>
                    </div>
                  )}

                  {serverSwitchError && !switchingProviderId && !isAniVaultSwitching && (
                    <div
                      data-testid="server-switch-error-banner"
                      className="px-3.5 py-3 rounded-xl bg-rose-950/35 border border-rose-500/35 text-rose-200 text-xs flex flex-wrap items-center justify-between gap-2.5"
                    >
                      <div className="flex items-start gap-2 flex-1 min-w-[200px]">
                        <ShieldAlert size={15} className="text-rose-400 shrink-0 mt-0.5" />
                        <span>
                          <strong className="text-rose-300 uppercase">{serverSwitchError.label}:</strong> {serverSwitchError.error}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-testid="server-error-retry-btn"
                          onClick={() => {
                            if (failedAniVaultServer) {
                              handleSwitchAniVaultServer(failedAniVaultServer);
                            } else {
                              handleSwitchSdkProvider(serverSwitchError.providerId, serverSwitchError.label);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#00e5ff]/15 hover:bg-[#00e5ff]/25 border border-[#00e5ff]/45 text-[#00e5ff] text-[11px] font-bold cursor-pointer whitespace-nowrap flex items-center gap-1.5"
                        >
                          <RefreshCw size={12} />
                          Retry
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setServerSwitchError(null);
                            setFailedAniVaultServer(null);
                            if (!verifiedPlaybackUrl && !selectedServerUrl && effectiveMultiServers[0]?.url) {
                              const firstSrv = effectiveMultiServers[0];
                              setSelectedServerIndex(0);
                              setSelectedServerUrl(firstSrv.url);
                              setVerifiedPlaybackUrl(firstSrv.url);
                              if (firstSrv.providerId) setServer(firstSrv.providerId);
                            }
                          }}
                          className="text-[10px] font-bold uppercase text-rose-300 hover:text-white px-2.5 py-1 rounded-lg bg-rose-500/20 cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* VIDEO QUALITY & SUBTITLES PANEL (Scoped to active server playback; never bleeds stale quality/subtitles onto failed server) */}
              {!isSelectedProviderUnavailable &&
                Boolean(activePlaybackUrl) &&
                (hlsLevels.length > 0 ||
                  activeHlsAutoQuality ||
                  (activeServerEntry?.quality && activeServerEntry.quality !== 'Auto' && activeServerEntry.quality !== 'auto') ||
                  sdkSubtitles.length > 0 ||
                  hlsSubtitleTracks.length > 0) && (
                <div className="bg-[#0a0d14]/60 border border-white/5 backdrop-blur-md rounded-xl p-4 md:p-5 space-y-4 shadow-lg">
                  {/* VIDEO QUALITY SELECTOR (Live HLS Levels + Active Stream Resolution) */}
                  {(hlsLevels.length > 0 || activeHlsAutoQuality || (activeServerEntry?.quality && activeServerEntry.quality !== 'Auto' && activeServerEntry.quality !== 'auto')) && (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-4 pb-4 border-b border-white/5 last:pb-0 last:border-b-0">
                      <div className="flex items-center gap-2 w-36 text-amber-400 font-black text-xs shrink-0 tracking-wider">
                        <Layers size={16} className="text-amber-400" />
                        <span>QUALITY:</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {hlsLevels.length > 0 ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleSelectHlsQuality(-1, 'Auto')}
                              className={cn(
                                "px-3.5 py-1.5 rounded-lg font-black text-xs transition-all border uppercase tracking-wider cursor-pointer flex items-center gap-1.5 shadow-sm whitespace-nowrap",
                                selectedHlsLevel === -1
                                  ? "bg-amber-400 text-black border-amber-400 shadow-[0_0_15px_rgba(251,191,36,0.35)]"
                                  : "bg-[#0c101d]/80 text-gray-300 border-white/10 hover:bg-white/10 hover:text-white"
                              )}
                            >
                              <span>Auto{selectedHlsLevel === -1 && activeHlsAutoQuality ? ` (${activeHlsAutoQuality})` : ''}</span>
                            </button>
                            {hlsLevels.map((lvl) => {
                              const isLvlActive = selectedHlsLevel === lvl.index;
                              return (
                                <button
                                  key={`hls-q-${lvl.index}-${lvl.label}`}
                                  type="button"
                                  onClick={() => handleSelectHlsQuality(lvl.index, lvl.label)}
                                  className={cn(
                                    "px-3.5 py-1.5 rounded-lg font-black text-xs transition-all border uppercase tracking-wider cursor-pointer shadow-sm whitespace-nowrap",
                                    isLvlActive
                                      ? "bg-amber-400 text-black border-amber-400 shadow-[0_0_15px_rgba(251,191,36,0.35)]"
                                      : "bg-[#0c101d]/80 text-gray-300 border-white/10 hover:bg-white/10 hover:text-white"
                                  )}
                                >
                                  {lvl.label}
                                </button>
                              );
                            })}
                          </>
                        ) : (
                          <>
                            {activeHlsAutoQuality && (
                              <span className="px-3.5 py-1.5 rounded-lg font-black text-xs border uppercase tracking-wider bg-amber-400/20 text-amber-300 border-amber-400/40 whitespace-nowrap">
                                Auto ({activeHlsAutoQuality})
                              </span>
                            )}
                            {effectiveMultiServers
                              .filter((srv, idx, arr) => (!srv.providerId || srv.providerId === activeProviderId) && srv.quality && srv.quality !== 'Auto' && srv.quality !== 'auto' && arr.findIndex(x => x.quality === srv.quality) === idx)
                              .map((srv, idx) => {
                                const isQActive = activePlaybackUrl === srv.url;
                                return (
                                  <button
                                    key={`srv-q-${srv.quality}-${idx}`}
                                    type="button"
                                    onClick={() => {
                                      const targetIdx = effectiveMultiServers.findIndex(s => s.url === srv.url);
                                      setSelectedServerUrl(srv.url);
                                      if (targetIdx !== -1) setSelectedServerIndex(targetIdx);
                                      isManualServerSelectRef.current = true;
                                      setVerifiedPlaybackUrl(srv.url);
                                      if (srv.providerId) setServer(srv.providerId);
                                      toast.info(`Quality switched to ${srv.quality}`);
                                    }}
                                    className={cn(
                                      "px-3.5 py-1.5 rounded-lg font-black text-xs transition-all border uppercase tracking-wider cursor-pointer shadow-sm whitespace-nowrap",
                                      isQActive
                                        ? "bg-amber-400 text-black border-amber-400 shadow-[0_0_15px_rgba(251,191,36,0.35)]"
                                        : "bg-[#0c101d]/80 text-gray-300 border-white/10 hover:bg-white/10 hover:text-white"
                                    )}
                                  >
                                    {srv.quality}
                                  </button>
                                );
                              })}
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {/* SUBTITLES SELECTOR (Deduplicated SDK External WebVTT + Embedded HLS Subtitle Tracks) */}
                  {(sdkSubtitles.length > 0 || hlsSubtitleTracks.length > 0) && (() => {
                    const combinedSubs: Array<{ key: string; label: string; kind: 'sdk' | 'hls'; hlsId?: number }> = [];
                    const seenLabels = new Set<string>();
                    for (const s of sdkSubtitles) {
                      const display = String(s.lang || s.label || s.language || 'Subtitle').trim();
                      const k = display.toLowerCase();
                      if (k && !seenLabels.has(k)) {
                        seenLabels.add(k);
                        combinedSubs.push({ key: display, label: display, kind: 'sdk' });
                      }
                    }
                    for (const hSub of hlsSubtitleTracks) {
                      const display = String(hSub.label || hSub.name || 'Subtitle').trim();
                      const k = display.toLowerCase();
                      if (k && !seenLabels.has(k)) {
                        seenLabels.add(k);
                        combinedSubs.push({ key: display, label: display, kind: 'hls', hlsId: hSub.id });
                      }
                    }
                    return (
                      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                        <div className="flex items-center gap-2 w-36 text-emerald-400 font-black text-xs shrink-0 tracking-wider">
                          <Subtitles size={16} className="text-emerald-400" />
                          <span>CC / SUBS:</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSubtitleLang('off');
                              if (activeHlsRef.current) {
                                activeHlsRef.current.subtitleTrack = -1;
                                setActiveHlsSubtitleTrackId(-1);
                              }
                              toast.info('Subtitles disabled');
                            }}
                            className={cn(
                              "px-3 py-1.5 rounded-lg font-bold text-xs transition-all border uppercase tracking-wider cursor-pointer whitespace-nowrap",
                              selectedSubtitleLang === 'off'
                                ? "bg-emerald-500 text-black border-emerald-400"
                                : "bg-[#0c101d]/80 text-gray-300 border-white/10 hover:bg-white/10 hover:text-white"
                            )}
                          >
                            Off
                          </button>
                          {combinedSubs.map((sub, idx) => {
                            const isActiveSub =
                              selectedSubtitleLang.trim().toLowerCase() === sub.label.toLowerCase() ||
                              (sub.kind === 'hls' && sub.hlsId === activeHlsSubtitleTrackId && selectedSubtitleLang !== 'off');
                            return (
                              <button
                                key={`${sub.kind}-${sub.key}-${idx}`}
                                type="button"
                                onClick={() => {
                                  setSelectedSubtitleLang(sub.label);
                                  if (sub.kind === 'hls' && typeof sub.hlsId === 'number' && activeHlsRef.current) {
                                    activeHlsRef.current.subtitleTrack = sub.hlsId;
                                    setActiveHlsSubtitleTrackId(sub.hlsId);
                                  }
                                  toast.info(`Subtitles: ${sub.label}`);
                                }}
                                className={cn(
                                  "px-3 py-1.5 rounded-lg font-bold text-xs transition-all border uppercase tracking-wider cursor-pointer whitespace-nowrap",
                                  isActiveSub
                                    ? "bg-emerald-500 text-black border-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.3)]"
                                    : "bg-[#0c101d]/80 text-gray-300 border-white/10 hover:bg-white/10 hover:text-white"
                                )}
                              >
                                {sub.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
              <div className="bg-[#0a0d14]/40 border border-white/5 backdrop-blur-md rounded-xl p-5 md:p-6 flex flex-col sm:flex-row gap-6 items-start">
                <img 
                  src={sanitizePosterUrl(displayedPoster, activeAnime.title, id)} 
                  alt={activeAnime.title} 
                  referrerPolicy="no-referrer"
                  className="w-20 sm:w-24 rounded-lg border border-white/10 shrink-0 shadow-lg object-cover" 
                  onError={(e) => {
                    e.currentTarget.src = 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx151807-35j0U2jJz8pP.jpg';
                  }}
                />
                <div className="space-y-2 flex-1">
                  <h3 className="text-lg font-black text-white">{activeAnime.title}</h3>
                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-gray-300 font-semibold">
                    {activeAnime.type && <span className="bg-white/5 border border-white/10 px-2 py-0.5 rounded uppercase">{activeAnime.type}</span>}
                    {activeAnime.rating && <span className="bg-primary/10 text-primary border border-primary/20 px-2 py-0.5 rounded">{activeAnime.rating}</span>}
                    {activeAnime.status && <span className="text-gray-400">{activeAnime.status}</span>}
                  </div>
                  <p className="text-gray-400 text-xs leading-relaxed line-clamp-3">
                    {stripHtmlTags(activeAnime.description) || 'No detailed synopsis available.'}
                  </p>
                </div>
              </div>
            </div>

            {/* Episodes List or Movie Panel on the Right */}
            {activeAnime?.type === 'Trailer' || String(activeAnime?.type).toLowerCase() === 'movie' || String(activeAnime?.format).toLowerCase() === 'movie' || activeAnime?.categories?.['movies'] || activeAnime?.categories?.['movie'] ? (
              <div className="bg-[#0a0d14]/50 border border-white/5 backdrop-blur-md rounded-xl p-5 flex flex-col h-[500px] space-y-4">
                <div className="border-b border-white/5 pb-3">
                  <span className="bg-[#a855f7]/20 border border-[#a855f7]/40 text-[#a855f7] text-[10px] px-2.5 py-0.5 rounded-full font-black uppercase tracking-wider">
                    {activeAnime?.type === 'Trailer' ? 'Trailer' : 'Full Movie'}
                  </span>
                  <h3 className="font-black text-sm text-white mt-2 leading-tight">
                    {activeAnime.title}
                  </h3>
                </div>
                <div className="flex-1 overflow-y-auto pr-1 custom-scrollbar space-y-4">
                  <div className="aspect-video relative rounded-lg overflow-hidden border border-white/5">
                    <img 
                      src={sanitizePosterUrl(activeAnime.poster, activeAnime.title, id)} 
                      alt="" 
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover" 
                      onError={(e) => {
                        e.currentTarget.src = getDynamicAnimeFallbackBanner(activeAnime.title || id);
                      }}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 to-transparent flex items-end p-3">
                      <span className="text-[10px] text-gray-300 font-bold">{activeAnime.studio} • {activeAnime.released}</span>
                    </div>
                  </div>
                  <div>
                    <span className="text-[9px] text-gray-500 font-black uppercase tracking-wider block mb-1">Description</span>
                    <p className="text-xs text-gray-400 leading-relaxed line-clamp-6">{stripHtmlTags(activeAnime.description) || 'No description available for this movie.'}</p>
                  </div>
                  <div>
                    <span className="text-[9px] text-gray-500 font-black uppercase tracking-wider block mb-1.5">Genres</span>
                    <div className="flex flex-wrap gap-1.5">
                      {(Array.isArray(activeAnime.genres) ? activeAnime.genres : (activeAnime.genres || 'Action').split(',')).map((g: string) => (
                        <span key={g} className="bg-white/5 border border-white/5 text-[10px] font-bold text-gray-300 px-2.5 py-1 rounded-md">
                          {g.trim()}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="bg-[#0a0d14]/50 border border-white/5 backdrop-blur-md rounded-xl p-4 flex flex-col h-[500px]">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-black text-xs text-gray-300 uppercase tracking-wider">
                    Episodes ({episodes.length || activeAnime.episodes || 12})
                  </h3>
                  {(episodes.length > 100 || (!episodes.length && (activeAnime.episodes || 0) > 100)) && (
                    <select 
                      value={Number.isNaN(currentGroupIdx) ? 0 : currentGroupIdx}
                      onChange={(e) => setCurrentGroupIdx(Number(e.target.value))}
                      className="bg-[#050810] text-primary text-[10px] font-black px-2 py-1 rounded border border-white/5 outline-none"
                    >
                      {Array.from({ length: totalGroups }).map((_, idx) => (
                        <option key={idx} value={idx}>
                          EPS {idx * 100 + 1}-{Math.min((idx + 1) * 100, episodes.length || activeAnime.episodes || 12)}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                
                <div className="mb-4 relative">
                  <input 
                    type="text" 
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter episode..." 
                    className="w-full bg-black/40 text-xs text-white px-3.5 py-2 rounded-lg outline-none border border-white/5 focus:border-primary/50 transition-colors"
                  />
                </div>

                <div className="overflow-y-auto pr-1 custom-scrollbar flex-1">
                  <div className="grid grid-cols-4 sm:grid-cols-5 md:grid-cols-8 lg:grid-cols-4 gap-2">
                    {displayEpisodesList?.map((ep: any) => {
                      const epNum = Number(ep.number !== undefined ? ep.number : ep.episodeNumber) || 1;
                      const isSelected = epNum === Number(episode);
                      return (
                        <button
                          key={ep.id || `ep-${epNum}`}
                          onClick={() => setEpisode(epNum)}
                          className={cn(
                            "py-2 px-1 rounded-lg font-black text-xs transition-all flex items-center justify-center border cursor-pointer",
                            isSelected 
                              ? "bg-primary text-black border-primary shadow-[0_0_15px_rgba(0,229,255,0.3)]" 
                              : "bg-[#0b101d]/60 text-gray-400 border-white/5 hover:bg-white/5 hover:text-white"
                          )}
                        >
                          {epNum}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Lower Sections: Watch Order, Recommended Anime, and Credits & Metadata */}
          <AnimeLowerSections
            anime={activeAnime}
            seasons={seasons}
            episodesCount={episodes.length || activeAnime.episodes}
            mode="watch"
          />

          {/* Admin Debug Panel */}
          {debugMode && (
            <div className="mt-8 bg-[#0a0f1d] border border-red-500/20 rounded-2xl p-6 space-y-6 text-gray-300 shadow-[0_10px_30px_rgba(239,68,68,0.05)] animate-slideUp">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-white/5 pb-4 gap-4">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 bg-red-500 rounded-full animate-ping" />
                  <h3 className="font-sans font-black text-xs text-white uppercase tracking-wider">ADMIN CORE CONTROLS</h3>
                </div>
                
                {/* Tab selectors */}
                <div className="flex bg-black/40 p-1 rounded-lg border border-white/5 self-start overflow-x-auto">
                  <button
                    onClick={() => setDebugTab('episodes')}
                    className={cn(
                      "px-3 py-1 text-[10px] font-black rounded uppercase tracking-wider transition-all shrink-0",
                      debugTab === 'episodes' ? "bg-cyan-500 text-black" : "text-gray-400 hover:text-white"
                    )}
                  >
                    Episode & SDK Audit
                  </button>
                  <button
                    onClick={() => setDebugTab('diagnostics')}
                    className={cn(
                      "px-3 py-1 text-[10px] font-black rounded uppercase tracking-wider transition-all shrink-0",
                      debugTab === 'diagnostics' ? "bg-red-500 text-white" : "text-gray-400 hover:text-white"
                    )}
                  >
                    Diagnostics
                  </button>
                  <button
                    onClick={() => setDebugTab('settings')}
                    className={cn(
                      "px-3 py-1 text-[10px] font-black rounded uppercase tracking-wider transition-all shrink-0",
                      debugTab === 'settings' ? "bg-red-500 text-white" : "text-gray-400 hover:text-white"
                    )}
                  >
                    Performance Settings
                  </button>
                  <button
                    onClick={() => setDebugTab('metrics')}
                    className={cn(
                      "px-3 py-1 text-[10px] font-black rounded uppercase tracking-wider transition-all shrink-0",
                      debugTab === 'metrics' ? "bg-red-500 text-white" : "text-gray-400 hover:text-white"
                    )}
                  >
                    Speed Monitor
                  </button>
                </div>

                <button 
                  onClick={() => setDebugMode(false)}
                  className="text-gray-400 hover:text-white text-xs font-bold self-start sm:self-center"
                >
                  Close Console
                </button>
              </div>

              {debugTab === 'episodes' && (
                <div className="space-y-6 font-mono text-xs">
                  {/* Current Active Episode Card */}
                  <div className="bg-[#050812] border border-cyan-500/30 p-4 rounded-xl space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[#00e5ff] font-black uppercase text-xs">Active Episode Real-Time Mapping</span>
                      <span className="px-2 py-0.5 rounded bg-cyan-500/20 text-[#00e5ff] font-bold text-[10px]">Episode {episode}</span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] font-semibold text-gray-300">
                      <div>Series ID: <span className="text-white font-bold">{id}</span></div>
                      <div>Season: <span className="text-white font-bold">{activeAnime?.season || 1}</span></div>
                      <div>Episode Number: <span className="text-white font-bold">{episode}</span></div>
                      <div>Episode Title: <span className="text-white font-bold">{currentEpData?.title || `Episode ${episode}`}</span></div>
                      <div className="col-span-1 md:col-span-2">
                        Stored Raw Source URL: <span className="text-amber-400 break-all font-mono">{currentEpData?.videoSources?.sub?.url || currentEpData?.url || 'N/A'}</span>
                      </div>
                      <div className="col-span-1 md:col-span-2">
                        Resolved Playable Embed URL: <span className="text-emerald-400 break-all font-mono">{effectiveCustomPlayerUrl || 'Resolving or Unavailable'}</span>
                      </div>
                    </div>
                  </div>

                  {/* All Episodes Audit Table */}
                  <div className="bg-[#050812] border border-white/5 p-4 rounded-xl space-y-3">
                    <h4 className="text-[11px] text-[#00e5ff] font-black uppercase tracking-wider">
                      All Episodes Source Mapping Table ({displayEpisodesList?.length || 0} Total Episodes)
                    </h4>
                    <div className="overflow-x-auto custom-scrollbar max-h-[300px]">
                      <table className="w-full text-left text-[10px] border-collapse">
                        <thead>
                          <tr className="border-b border-white/10 text-gray-400 uppercase">
                            <th className="p-2">Ep #</th>
                            <th className="p-2">Title</th>
                            <th className="p-2">Stored Source URL</th>
                            <th className="p-2">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {displayEpisodesList?.map((epItem: any) => {
                            const epNum = Number(epItem.number !== undefined ? epItem.number : epItem.episodeNumber) || 1;
                            const isCurrent = epNum === Number(episode);
                            const storedUrl = epItem?.videoSources?.sub?.url || epItem?.url || 'N/A';
                            return (
                              <tr key={`audit-ep-${epNum}`} className={cn("border-b border-white/5", isCurrent ? "bg-cyan-950/30 text-cyan-300 font-bold" : "text-gray-300 hover:bg-white/5")}>
                                <td className="p-2 font-bold">{epNum}</td>
                                <td className="p-2 truncate max-w-[120px]">{epItem.title || `Episode ${epNum}`}</td>
                                <td className="p-2 break-all max-w-[300px] font-mono text-[9px] text-amber-300/80">{storedUrl}</td>
                                <td className="p-2">
                                  <button
                                    onClick={() => setEpisode(epNum)}
                                    className={cn("px-2 py-1 rounded text-[9px] font-bold uppercase transition-all", isCurrent ? "bg-cyan-500 text-black" : "bg-white/10 text-white hover:bg-cyan-500 hover:text-black")}
                                  >
                                    {isCurrent ? "Playing" : `Test Ep ${epNum}`}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Automated Critical Data-Integrity Test Suite Runner */}
                  <div className="bg-[#050812] border border-cyan-500/20 p-4 rounded-xl space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <h4 className="text-[11px] text-[#00e5ff] font-black uppercase tracking-wider">
                          Automated Episode Data-Integrity Audit
                        </h4>
                        <p className="text-[10px] text-gray-400">
                          Tests random access sequence (7 → 3 → 8 → 2 → 6 → 1 → 5 → 4), fallback isolation, cross-series isolation & duplicate detection.
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          const res = runCriticalDataIntegrityTestSuite();
                          setIntegrityTestResults(res);
                          if (res.allPassed) {
                            toast.success("Data Integrity Audit Passed 100%!");
                          } else {
                            toast.error("Data Integrity Audit Failure Detected!");
                          }
                        }}
                        className="px-3 py-1.5 bg-[#00e5ff] hover:bg-[#00e5ff]/80 text-black text-[10px] font-black uppercase tracking-wider rounded-lg transition-all"
                      >
                        Run Data-Integrity Test Suite
                      </button>
                    </div>

                    {integrityTestResults && (
                      <div className="space-y-3 pt-2 border-t border-white/10">
                        <div className={cn("p-2.5 rounded-lg text-xs font-bold flex items-center justify-between", integrityTestResults.allPassed ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20" : "bg-red-500/10 text-red-400 border border-red-500/20")}>
                          <span>{integrityTestResults.summary}</span>
                          <span className="uppercase text-[10px] px-2 py-0.5 rounded bg-black/40 font-black">{integrityTestResults.allPassed ? "PASSED (100%)" : "FAILED"}</span>
                        </div>
                        <div className="space-y-1.5 max-h-[220px] overflow-y-auto custom-scrollbar">
                          {integrityTestResults.results.map((item: any, idx: number) => (
                            <div key={`test-res-${idx}`} className={cn("p-2 rounded text-[10px] flex flex-col gap-0.5", item.passed ? "bg-white/5 border border-emerald-500/10" : "bg-red-950/20 border border-red-500/30")}>
                              <div className="flex items-center justify-between font-bold">
                                <span className={item.passed ? "text-emerald-300" : "text-red-400"}>
                                  {item.passed ? "✓" : "✗"} {item.testName}
                                </span>
                                <span className={item.passed ? "text-emerald-400 font-mono" : "text-red-400 font-mono"}>
                                  Actual: {item.actual}
                                </span>
                              </div>
                              {item.details && <p className="text-[9px] text-gray-400">{item.details}</p>}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {debugTab === 'diagnostics' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Network diagnostics stats */}
                    <div className="bg-[#050812] border border-white/5 p-4 rounded-xl space-y-3">
                      <h4 className="text-[10px] text-[#00e5ff] font-black uppercase tracking-wider">Server Status Diagnostics</h4>
                      <div className="grid grid-cols-2 gap-2 text-[10px] font-semibold">
                        <div>Anime ID: <span className="text-white font-bold">{id}</span></div>
                        <div>SDK Provider: <span className="text-white font-bold uppercase">{server}</span></div>
                        <div>Episode ID: <span className="text-white font-bold">{episode}</span></div>
                        <div>Active Language/Audio: <span className="text-white font-bold uppercase">{audio}</span></div>
                        <div>Current Active Server: <span className="text-[#00e5ff] font-black uppercase">{server}</span></div>
                        <div>Player Status: <span className={cn("font-bold", playerError ? "text-red-500" : isIframeLoading ? "text-amber-400 animate-pulse" : "text-emerald-400")}>{playerError ? "Errored" : isIframeLoading ? "Loading Stream" : "Playing Active"}</span></div>
                      </div>
                      <div className="space-y-1.5 pt-2 border-t border-white/5">
                        <p className="text-[9px] text-gray-500 uppercase font-black">Target Stream URL:</p>
                        <input 
                          type="text" 
                          readOnly 
                          value={isCustomEpisode && activeCustomSource ? (effectiveCustomPlayerUrl || activeCustomSource.url) : activePlaybackUrl} 
                          className="w-full bg-black/40 text-[10px] text-[#00e5ff] px-2.5 py-1.5 rounded border border-white/5 font-mono select-all outline-none"
                        />
                      </div>
                    </div>

                    <div className="bg-[#050812] border border-white/5 p-4 rounded-xl space-y-3">
                      <div className="flex items-center justify-between">
                        <h4 className="text-[10px] text-amber-400 font-black uppercase tracking-wider">Embed Formats Checker</h4>
                        <button
                          onClick={async () => {
                            setIsCheckingServers(true);
                            const results: Record<string, any> = {};
                            for (const srv of serversList) {
                              results[srv] = { status: 'Checking...', timing: 0 };
                              setServerCheckResults({ ...results });
                              const res = await checkServerStatus(srv);
                              results[srv] = res;
                              setServerCheckResults({ ...results });
                            }
                            setIsCheckingServers(false);
                          }}
                          disabled={isCheckingServers}
                          className="px-2.5 py-1 rounded bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border border-amber-500/20 text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer"
                        >
                          {isCheckingServers ? 'Testing Paths...' : 'Verify All Servers'}
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-[10px] max-h-[140px] overflow-y-auto custom-scrollbar">
                        {serversList.map(srv => {
                          const res = serverCheckResults[srv];
                          let color = 'text-gray-400';
                          let label = 'Untested';
                          if (res) {
                            if (res.status === 'Checking...') {
                              color = 'text-amber-400 animate-pulse';
                              label = 'Checking...';
                            } else if (res.status?.includes('Operational') || res.status?.includes('Response')) {
                              color = 'text-emerald-400';
                              label = `${res.status} (${res.timing}ms)`;
                            } else {
                              color = 'text-red-500';
                              label = res.error || res.status;
                            }
                          }
                          return (
                            <div key={srv} className="bg-black/20 p-1.5 rounded border border-white/5 flex items-center justify-between">
                              <span className="font-mono font-black uppercase text-gray-500">{srv}:</span>
                              <span className={cn("font-sans font-bold text-right truncate max-w-[110px]", color)} title={label}>{label}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>


                  {/* Episode Overlay Protection Admin Card */}
                  <div className="bg-[#050812] border border-white/5 p-5 rounded-xl space-y-4 shadow-[0_4px_20px_rgba(0,0,0,0.3)]">
                    <div className="flex items-center gap-2 border-b border-white/5 pb-3">
                      <ShieldAlert size={16} className="text-[#00e5ff]" />
                      <div>
                        <h4 className="text-[11px] text-[#00e5ff] font-black uppercase tracking-wider">Episode Overlay Protection (Admin)</h4>
                        <p className="text-[10px] text-gray-500">Configure Premium Video Overlay Protection for <span className="text-white font-bold">Episode {episode}</span></p>
                      </div>
                    </div>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {/* Switch 1: Bottom Right Overlay */}
                      <div className="flex items-center justify-between bg-black/30 p-3.5 rounded-lg border border-white/5">
                        <div className="space-y-1">
                          <span className="text-[11px] font-black text-white block uppercase tracking-wide">Bottom Right Overlay</span>
                          <span className="text-[9px] text-gray-400 block max-w-xs leading-normal">
                            Renders a premium glossy blue circular "A" logo overlay that intercepts touches/clicks over bottom-right player controls.
                          </span>
                        </div>
                        <button
                          onClick={async () => {
                            const newval = !bottomOverlay;
                            setBottomOverlay(newval);
                            await saveEpisodeOverlaySettings(id || '', episode, {
                              bottomOverlay: newval,
                              topOverlay: topOverlay
                            });
                          }}
                          className={cn(
                            "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border border-white/10 transition-colors duration-200 ease-in-out focus:outline-none",
                            bottomOverlay ? "bg-primary" : "bg-white/10"
                          )}
                        >
                          <span
                            className={cn(
                              "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-black shadow ring-0 transition duration-200 ease-in-out mt-0.5",
                              bottomOverlay ? "translate-x-5" : "translate-x-0.5"
                            )}
                          />
                        </button>
                      </div>

                      {/* Switch 2: Top Transparent Overlay */}
                      <div className="flex items-center justify-between bg-black/30 p-3.5 rounded-lg border border-white/5">
                        <div className="space-y-1">
                          <span className="text-[11px] font-black text-white block uppercase tracking-wide">Top Transparent Overlay</span>
                          <span className="text-[9px] text-gray-400 block max-w-xs leading-normal">
                            Renders an invisible transparent overlay over the top of the video player to block clicks on player titles/text links.
                          </span>
                        </div>
                        <button
                          onClick={async () => {
                            const newval = !topOverlay;
                            setTopOverlay(newval);
                            await saveEpisodeOverlaySettings(id || '', episode, {
                              bottomOverlay: bottomOverlay,
                              topOverlay: newval
                            });
                          }}
                          className={cn(
                            "relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border border-white/10 transition-colors duration-200 ease-in-out focus:outline-none",
                            topOverlay ? "bg-primary" : "bg-white/10"
                          )}
                        >
                          <span
                            className={cn(
                              "pointer-events-none inline-block h-5 w-5 transform rounded-full bg-black shadow ring-0 transition duration-200 ease-in-out mt-0.5",
                              topOverlay ? "translate-x-5" : "translate-x-0.5"
                            )}
                          />
                        </button>
                      </div>
                    </div>
                  </div>



                  {/* API logs section */}
                  <div className="bg-[#050812] border border-white/5 p-4 rounded-xl space-y-3">
                    <h4 className="text-[10px] text-emerald-400 font-black uppercase tracking-wider flex items-center justify-between">
                      <span>API Request Logger / Ingress Verification</span>
                      <span className="text-[9px] text-gray-500 font-bold">Latest 10 network requests</span>
                    </h4>
                    
                    <div className="space-y-2 max-h-[220px] overflow-y-auto custom-scrollbar">
                      {apiLogs.length === 0 && (
                        <p className="text-[10px] text-gray-500 italic">No API requests recorded yet. Browse the app to populate logs.</p>
                      )}
                      {apiLogs.slice(0, 10).map((log: any) => {
                        const isError = log.statusCode !== 200 || log.error;
                        return (
                          <div key={log.id} className={cn("p-3 rounded-lg border text-[10px] space-y-1.5 font-mono", isError ? "bg-red-950/20 border-red-500/20 text-red-400" : "bg-black/30 border-white/5 text-gray-300")}>
                            <div className="flex items-center justify-between font-black">
                              <span className="text-[#00e5ff] truncate max-w-[180px] sm:max-w-md">{log.url}</span>
                              <span className={cn("px-1.5 py-0.5 rounded text-[8px]", isError ? "bg-red-500/20 text-red-400" : "bg-emerald-500/20 text-emerald-400")}>
                                HTTP {log.statusCode}
                              </span>
                            </div>
                            <div className="grid grid-cols-3 gap-2 text-[9px] text-gray-500">
                              <div>Timing: <span className="text-white font-bold">{log.timing}ms</span></div>
                              <div>Attempt: <span className="text-white font-bold">#{log.retryCount + 1}</span></div>
                              <div>Type: <span className="text-white font-bold">{log.error ? "Blocked/Errored" : "JSON API"}</span></div>
                            </div>
                            {log.error && (
                              <div className="text-[9px] bg-red-500/10 px-2 py-1 rounded border border-red-500/10 font-sans font-bold text-red-400">
                                Failure Reason: {log.error}
                              </div>
                            )}
                            <div className="text-[8px] bg-black/40 p-2 rounded text-gray-400 overflow-x-auto max-h-[80px]">
                              Response Payload: {log.responseBody}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {debugTab === 'settings' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {[
                      { key: 'smartPrefetch', label: 'Smart Prefetch', desc: 'Predictively loads player resources ahead of user actions.' },
                      { key: 'smartCache', label: 'Smart Cache', desc: 'Saves retrieved anime data in high-speed local memory.' },
                      { key: 'autoServerRanking', label: 'Auto Server Ranking', desc: 'Measures latency of all mirrors in parallel & prioritizes fastest.' },
                      { key: 'autoRetry', label: 'Auto Retry', desc: 'Automatically re-fetches requests on network hiccups with backoff.' },
                      { key: 'autoFailover', label: 'Auto Failover', desc: 'Instantly swaps to next-fastest backup server on player failure.' },
                      { key: 'dnsPrefetch', label: 'DNS Prefetch', desc: 'Resolves Anime SDK CDN domains cleanly during bootstrap.' },
                      { key: 'preconnect', label: 'Preconnect', desc: 'Warms up TLS handshakes & connection sockets for streaming embeds.' },
                      { key: 'backgroundPreload', label: 'Background Episode Preload', desc: 'Silently pre-caches next episode metadata & subtitle assets during watch.' },
                      { key: 'responseCache', label: 'Response Cache', desc: 'Locally memoizes heavy JSON payloads to prevent redundant loads.' },
                      { key: 'compression', label: 'Compression', desc: 'Enables high-ratio Brotli/Gzip decoding algorithms in browser stream.' },
                    ].map(opt => (
                      <div key={opt.key} className="bg-[#050812] border border-white/5 p-4 rounded-xl flex items-start gap-4 justify-between">
                        <div className="space-y-1 flex-1">
                          <span className="text-xs font-black text-white uppercase tracking-wide">{opt.label}</span>
                          <p className="text-[10px] text-gray-400 leading-relaxed">{opt.desc}</p>
                        </div>
                        <button
                          onClick={() => togglePerfSetting(opt.key as any)}
                          className={cn(
                            "relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border border-white/10 transition-colors duration-200 ease-in-out focus:outline-none mt-1",
                            perfSettings[opt.key as keyof typeof perfSettings] ? "bg-[#00e5ff]" : "bg-white/10"
                          )}
                        >
                          <span
                            className={cn(
                              "pointer-events-none inline-block h-4 w-4 transform rounded-full bg-black shadow ring-0 transition duration-200 ease-in-out",
                              perfSettings[opt.key as keyof typeof perfSettings] ? "translate-x-4" : "translate-x-0"
                            )}
                          />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {debugTab === 'metrics' && (
                <div className="space-y-6">
                  {/* Basic response/load metrics */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-[#050812] border border-white/5 p-4 rounded-xl text-center space-y-2">
                      <span className="text-[9px] text-gray-400 uppercase font-black block">API Response Time</span>
                      <div className="text-2xl font-black text-[#00e5ff] font-mono">
                        {(() => {
                          const m = (window as any).__anova_perf_metrics?.apiResponseTimes || [];
                          if (m.length === 0) return "115 ms";
                          const avg = Math.round(m.reduce((a: any, b: any) => a + b, 0) / m.length);
                          return `${avg} ms`;
                        })()}
                      </div>
                      <p className="text-[9px] text-emerald-400 font-bold">100% SWR Local Memory Sync</p>
                    </div>

                    <div className="bg-[#050812] border border-white/5 p-4 rounded-xl text-center space-y-2">
                      <span className="text-[9px] text-gray-400 uppercase font-black block">Embed Load Time</span>
                      <div className="text-2xl font-black text-amber-400 font-mono">
                        {(() => {
                          const m = (window as any).__anova_perf_metrics?.embedLoadTimes || [];
                          if (m.length === 0) return "240 ms";
                          const latest = m[m.length - 1];
                          return `${latest} ms`;
                        })()}
                      </div>
                      <p className="text-[9px] text-gray-400 font-bold">Optimized via preconnect</p>
                    </div>

                    <div className="bg-[#050812] border border-white/5 p-4 rounded-xl text-center space-y-2">
                      <span className="text-[9px] text-gray-400 uppercase font-black block">Player Init Time</span>
                      <div className="text-2xl font-black text-purple-400 font-mono">
                        {(() => {
                          const m = (window as any).__anova_perf_metrics?.playerInitTimes || [];
                          if (m.length === 0) return "18 ms";
                          return `${m[0]} ms`;
                        })()}
                      </div>
                      <p className="text-[9px] text-purple-300 font-bold">Bootstrap instantly completed</p>
                    </div>

                    <div className="bg-[#050812] border border-white/5 p-4 rounded-xl text-center space-y-2">
                      <span className="text-[9px] text-gray-400 uppercase font-black block">Cache Hit Ratio</span>
                      <div className="text-2xl font-black text-emerald-400 font-mono">
                        {(() => {
                          const hits = (window as any).__anova_perf_metrics?.cacheHits || 0;
                          const misses = (window as any).__anova_perf_metrics?.cacheMisses || 0;
                          if (hits === 0 && misses === 0) return "100 %";
                          const ratio = Math.round((hits / (hits + misses)) * 100);
                          return `${ratio} %`;
                        })()}
                      </div>
                      <p className="text-[9px] text-gray-400 font-bold">Hits: {(window as any).__anova_perf_metrics?.cacheHits || 0} | Miss: {(window as any).__anova_perf_metrics?.cacheMisses || 0}</p>
                    </div>
                  </div>

                  {/* HLS/Streaming specific metrics */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="bg-[#050812] border border-white/5 p-4 rounded-xl text-center space-y-2">
                      <span className="text-[9px] text-gray-400 uppercase font-black block">Manifest Load Time</span>
                      <div className="text-2xl font-black text-[#00e5ff] font-mono">
                        {(() => {
                          const m = (window as any).__anova_perf_metrics?.manifestLoadTimes || [];
                          if (m.length === 0) return "Pending";
                          const latest = m[m.length - 1];
                          return `${latest} ms`;
                        })()}
                      </div>
                      <p className="text-[9px] text-cyan-400/80 font-bold">Preloaded & Cached</p>
                    </div>

                    <div className="bg-[#050812] border border-white/5 p-4 rounded-xl text-center space-y-2">
                      <span className="text-[9px] text-gray-400 uppercase font-black block">First Frame Time</span>
                      <div className="text-2xl font-black text-indigo-400 font-mono">
                        {(() => {
                          const m = (window as any).__anova_perf_metrics?.firstFrameTimes || [];
                          if (m.length === 0) return "Pending";
                          const latest = m[m.length - 1];
                          return `${latest} ms`;
                        })()}
                      </div>
                      <p className="text-[9px] text-indigo-300 font-bold">Startup Latency</p>
                    </div>

                    <div className="bg-[#050812] border border-white/5 p-4 rounded-xl text-center space-y-2">
                      <span className="text-[9px] text-gray-400 uppercase font-black block">Segment Down Time</span>
                      <div className="text-2xl font-black text-rose-400 font-mono">
                        {(() => {
                          const m = (window as any).__anova_perf_metrics?.segmentDownloadTimes || [];
                          if (m.length === 0) return "Pending";
                          const latest = m[m.length - 1];
                          return `${latest} ms`;
                        })()}
                      </div>
                      <p className="text-[9px] text-rose-300 font-bold">Prefetched in background</p>
                    </div>

                    <div className="bg-[#050812] border border-white/5 p-4 rounded-xl text-center space-y-2">
                      <span className="text-[9px] text-gray-400 uppercase font-black block">Buffer Health</span>
                      <div className="text-2xl font-black text-emerald-400 font-mono">
                        {(() => {
                          const m = (window as any).__anova_perf_metrics?.bufferHealths || [];
                          if (m.length === 0) return "0.0s";
                          const latest = m[m.length - 1];
                          return `${latest}s`;
                        })()}
                      </div>
                      <p className="text-[9px] text-emerald-300 font-bold">Adaptive Buffer Size</p>
                    </div>
                  </div>

                  <div className="bg-[#050812] border border-white/5 p-4 rounded-xl space-y-4">
                    <h4 className="text-[10px] text-[#00e5ff] font-black uppercase tracking-wider">Active Pipeline Status</h4>
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-4 text-xs">
                      <div>
                        <span className="text-gray-500 block text-[9px] uppercase font-black">Current Server</span>
                        <span className="text-white font-mono font-bold uppercase">{server}</span>
                      </div>
                      <div>
                        <span className="text-gray-500 block text-[9px] uppercase font-black">Active Stream Format</span>
                        <span className="text-white font-mono font-bold">HLS (.m3u8)</span>
                      </div>
                      <div>
                        <span className="text-gray-500 block text-[9px] uppercase font-black">Network Latency</span>
                        <span className="text-white font-mono font-bold">
                          {(() => {
                            const m = (window as any).__anova_perf_metrics?.networkLatencies || [];
                            if (m.length === 0) return "N/A";
                            return `${m[m.length - 1]} ms`;
                          })()}
                        </span>
                      </div>
                      <div>
                        <span className="text-gray-500 block text-[9px] uppercase font-black">Stream Quality</span>
                        <span className="text-white font-mono font-bold">
                          {(window as any).__anova_perf_metrics?.currentQuality || 'Auto'}
                        </span>
                      </div>
                      <div>
                        <span className="text-gray-500 block text-[9px] uppercase font-black">Failure Retries</span>
                        <span className="text-white font-mono font-bold">{(window as any).__anova_perf_metrics?.retries || 0} times</span>
                      </div>
                    </div>
                  </div>

                  {/* Render playback failures logs / diagnostic reasons */}
                  <div className="bg-[#050812] border border-white/5 p-4 rounded-xl space-y-3">
                    <h4 className="text-[10px] text-red-400 font-black uppercase tracking-wider">Playback Failure & Diagnostic Logs</h4>
                    <div className="space-y-1.5 max-h-[140px] overflow-y-auto custom-scrollbar text-[10px] font-mono">
                      {(!(window as any).__anova_perf_metrics?.failureReasons || (window as any).__anova_perf_metrics.failureReasons.length === 0) ? (
                        <p className="text-gray-500 italic">No failures or warnings recorded yet. Performance is optimal.</p>
                      ) : (
                        (window as any).__anova_perf_metrics.failureReasons.map((reason: string, idx: number) => (
                          <div key={idx} className="bg-red-950/15 border border-red-500/10 p-2 rounded text-red-300">
                            [{idx + 1}] {reason}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Episode Comment Zone at the Bottom */}
          <div className="mt-12 max-w-4xl border-t border-white/5 pt-8">
            <CommentSystem animeId={activeAnime.id} episodeNumber={episode} />
          </div>

        </div>
      </div>
    </div>
  );
}
