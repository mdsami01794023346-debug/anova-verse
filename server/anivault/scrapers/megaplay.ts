import axios from 'axios';
import { resolveMegaPlayPlayer } from './anikoto.ts';

export interface MegaPlayStream {
  embedUrl: string;
  m3u8: string | null;
  referer?: string;
  subtitles: { lang: string; url: string; default?: boolean }[];
  serverName: string;
  type: 'hls' | 'iframe';
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

interface MpCacheEntry<T> {
  value: T;
  expiresAt: number;
}

const availCache = new Map<string, MpCacheEntry<boolean>>();
const streamCache = new Map<string, MpCacheEntry<MegaPlayStream | null>>();
const availInFlight = new Map<string, Promise<boolean>>();
const streamInFlight = new Map<string, Promise<MegaPlayStream | null>>();

function getMpCache<T>(map: Map<string, MpCacheEntry<T>>, key: string): T | undefined {
  const hit = map.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expiresAt) {
    map.delete(key);
    return undefined;
  }
  return hit.value;
}

function setMpCache<T>(map: Map<string, MpCacheEntry<T>>, key: string, value: T, ttlSec: number): void {
  if (map.size > 1000) {
    const first = map.keys().next().value;
    if (first) map.delete(first);
  }
  map.set(key, { value, expiresAt: Date.now() + ttlSec * 1000 });
}

function buildMegaPlayCandidates(
  malId: number | null | undefined,
  anilistId: number | null | undefined,
  episode: number,
  language: 'sub' | 'dub' | 'raw'
): string[] {
  const urls: string[] = [];
  if (malId && Number.isInteger(Number(malId)) && Number(malId) > 0) {
    urls.push(`https://megaplay.buzz/stream/mal/${Number(malId)}/${episode}/${encodeURIComponent(language)}`);
  }
  if (anilistId && Number.isInteger(Number(anilistId)) && Number(anilistId) > 0) {
    urls.push(`https://megaplay.buzz/stream/ani/${Number(anilistId)}/${episode}/${encodeURIComponent(language)}`);
  }
  return urls;
}

/**
 * Fast (~150-300ms) check to verify whether MegaPlay has a real player file for this episode & audio language.
 */
export async function checkMegaPlayAvailability(
  malId: number | null | undefined,
  anilistId: number | null | undefined,
  episode: number,
  language: 'sub' | 'dub' | 'raw'
): Promise<boolean> {
  if (!Number.isInteger(episode) || episode < 1) return false;
  const candidates = buildMegaPlayCandidates(malId, anilistId, episode, language);
  if (candidates.length === 0) return false;

  const key = `mp:avail:${malId || ''}:${anilistId || ''}:${episode}:${language}`;
  const cached = getMpCache(availCache, key);
  if (cached !== undefined) return cached;

  const existing = availInFlight.get(key);
  if (existing) return existing;

  const promise = (async () => {
    for (const playerUrl of candidates) {
      try {
        const res = await axios.get<string>(playerUrl, {
          headers: {
            'User-Agent': UA,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            Referer: 'https://megaplay.buzz/',
          },
          timeout: 4500,
          maxRedirects: 5,
          validateStatus: (s) => s >= 200 && s < 400,
        });
        const html = typeof res.data === 'string' ? res.data : '';
        if (/<title>File\s+\d+/i.test(html)) {
          setMpCache(availCache, key, true, 300);
          return true;
        }
      } catch {
        // try next candidate
      }
    }
    setMpCache(availCache, key, false, 180);
    return false;
  })().finally(() => {
    availInFlight.delete(key);
  });

  availInFlight.set(key, promise);
  return promise;
}

/** Fetch the direct MAL/AniList player endpoint and resolve its player page. */
export async function getMegaPlayStream(
  malId: number | null | undefined,
  anilistId: number | null | undefined,
  episode: number,
  language: 'sub' | 'dub' | 'raw'
): Promise<MegaPlayStream | null> {
  if (!Number.isInteger(episode) || episode < 1) return null;
  const candidates = buildMegaPlayCandidates(malId, anilistId, episode, language);
  if (candidates.length === 0) return null;

  const key = `mp:stream:${malId || ''}:${anilistId || ''}:${episode}:${language}`;
  const cached = getMpCache(streamCache, key);
  if (cached !== undefined) return cached;

  const existing = streamInFlight.get(key);
  if (existing) return existing;

  const promise = (async (): Promise<MegaPlayStream | null> => {
    for (const playerUrl of candidates) {
      try {
        const response = await axios.get<string>(playerUrl, {
          headers: {
            'User-Agent': UA,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            Referer: 'https://megaplay.buzz/',
          },
          timeout: 8000,
          maxRedirects: 5,
        });
        const finalUrl = (response.request as any)?.res?.responseUrl || playerUrl;
        const html = typeof response.data === 'string' ? response.data : '';
        if (!html || !/<title>File\s+\d+/i.test(html)) continue;

        // The shared extractor fetches the player itself and decrypts the returned
        // sources.enc payload, including any required playback URL token.
        const stream = await resolveMegaPlayPlayer(finalUrl);
        if (stream && (stream.m3u8 || stream.embedUrl)) {
          const result: MegaPlayStream = { ...stream, embedUrl: stream.embedUrl || finalUrl };
          setMpCache(streamCache, key, result, 240);
          setMpCache(availCache, `mp:avail:${malId || ''}:${anilistId || ''}:${episode}:${language}`, true, 300);
          return result;
        }
      } catch (error: any) {
        console.error('[megaplay] direct player resolution failed', {
          playerUrl,
          status: error?.response?.status,
          message: error?.message || String(error),
        });
      }
    }
    setMpCache(streamCache, key, null, 90);
    return null;
  })().finally(() => {
    streamInFlight.delete(key);
  });

  streamInFlight.set(key, promise);
  return promise;
}

