import axios from 'axios';

export interface ZokoAnimeServer {
  name: string;
  sourceId: string;
  type: 'sub' | 'dub';
}
export interface ZokoAnimeSubtitle {
  lang: string;
  label: string;
  default: boolean;
  src: string;
}
export interface ZokoAnimeStream {
  embedUrl: string;
  m3u8: string;
  subtitles: ZokoAnimeSubtitle[];
  downloadUrl: string | null;
  videoId: number | null;
  skip: { intro: unknown; outro: unknown } | null;
  playbackMode: 'hls';
  serverName: 'ZokoAnime';
}
const BASE_URL = 'https://zokoanime.video';
const OBFUSCATION_KEY = 'otaku-embed-v1';

export function getZokoAnimeServers(id: string, episode: number, idType: 'mal' | 'anilist' = 'mal'): ZokoAnimeServer[] {
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(episode) || episode < 1) return [];
  return (['sub', 'dub'] as const).map(type => ({
    name: 'ZokoAnime',
    sourceId: [idType, id, String(episode), type].join('::'),
    type,
  }));
}

function decodePlayerConfig(blob: string): any {
  const bytes = Buffer.from(blob, 'base64');
  const decoded = Buffer.alloc(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    decoded[i] = bytes[i] ^ OBFUSCATION_KEY.charCodeAt(i % OBFUSCATION_KEY.length);
  }
  return JSON.parse(decoded.toString('utf8'));
}

function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value, BASE_URL);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

interface ZokoCacheEntry {
  stream: ZokoAnimeStream | null;
  expiresAt: number;
}

const zokoCache = new Map<string, ZokoCacheEntry>();
const zokoInFlight = new Map<string, Promise<ZokoAnimeStream | null>>();

export async function getZokoAnimeStream(sourceId: string): Promise<ZokoAnimeStream | null> {
  const parts = sourceId.split('::');
  // Accept the legacy MAL-only ID while supporting explicit MAL/AniList IDs.
  const hasIdType = parts.length === 4 && (parts[0] === 'mal' || parts[0] === 'anilist');
  const idType = hasIdType ? parts[0] as 'mal' | 'anilist' : 'mal';
  const id = hasIdType ? parts[1] : parts[0];
  const episodeText = hasIdType ? parts[2] : parts[1];
  const type = hasIdType ? parts[3] : parts[2];
  const episode = Number(episodeText);
  if (parts.length !== (hasIdType ? 4 : 3) || !/^\d+$/.test(id || '') || !Number.isSafeInteger(episode) ||
      episode < 1 || (type !== 'sub' && type !== 'dub')) return null;

  // ZokoAnime's public route uses `ani` for AniList IDs (not `anilist`).
  const routeType = idType === 'anilist' ? 'ani' : 'mal';
  const embedUrl = 'https://zokoanime.video/stream/' + routeType + '/' + id + '/' + episode + '/' + type;

  const cached = zokoCache.get(embedUrl);
  if (cached && Date.now() < cached.expiresAt) {
    if (!cached.stream) {
      throw new Error('ZokoAnime player configuration was not found');
    }
    return cached.stream;
  }

  const existing = zokoInFlight.get(embedUrl);
  if (existing) {
    const res = await existing;
    if (!res) throw new Error('ZokoAnime player configuration was not found');
    return res;
  }

  const run = (async (): Promise<ZokoAnimeStream | null> => {
    const response = await axios.get(embedUrl, {
      timeout: 7500,
      responseType: 'text',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AniVaultScraper/1.0)' },
    });
    const match = String(response.data || '').match(/window\.__P\s*=\s*"([^"]+)"/);
    if (!match) {
      zokoCache.set(embedUrl, { stream: null, expiresAt: Date.now() + 180_000 });
      return null;
    }

    const config = decodePlayerConfig(match[1]);
    const m3u8 = safeHttpUrl(config.src);
    if (!m3u8 || !/\.m3u8(?:$|[?#])/i.test(new URL(m3u8).pathname + new URL(m3u8).search)) {
      zokoCache.set(embedUrl, { stream: null, expiresAt: Date.now() + 180_000 });
      return null;
    }
    const subtitles: ZokoAnimeSubtitle[] = Array.isArray(config.subtitles)
      ? config.subtitles.flatMap((track: any) => {
          const src = safeHttpUrl(track?.src);
          return src ? [{
            lang: String(track.lang || ''),
            label: String(track.label || track.lang || 'Unknown'),
            default: Boolean(track.default),
            src,
          }] : [];
        })
      : [];

    const stream: ZokoAnimeStream = {
      embedUrl, m3u8, subtitles,
      downloadUrl: safeHttpUrl(config.download_url),
      videoId: Number.isSafeInteger(config.video_id) ? config.video_id : null,
      skip: config.skip && typeof config.skip === 'object'
        ? { intro: config.skip.intro ?? null, outro: config.skip.outro ?? null }
        : null,
      playbackMode: 'hls',
      serverName: 'ZokoAnime',
    };
    if (zokoCache.size > 1000) {
      const first = zokoCache.keys().next().value;
      if (first) zokoCache.delete(first);
    }
    zokoCache.set(embedUrl, { stream, expiresAt: Date.now() + 300_000 });
    return stream;
  })().finally(() => {
    zokoInFlight.delete(embedUrl);
  });

  zokoInFlight.set(embedUrl, run);
  const res = await run;
  if (!res) {
    throw new Error('ZokoAnime player configuration was not found');
  }
  return res;
}
