import { isPlaceholderTitle, titlesMatchAny } from './animeMatch';

export interface CanonicalAnimePayload {
  id: string;
  anilistId?: number;
  malId?: number;
  title: string;
  romajiTitle?: string;
  japaneseTitle?: string;
  poster?: string;
  banner?: string;
  type?: string;
  format?: string;
  season?: string;
  releaseYear?: number;
  year?: number;
  totalEpisodes?: number;
  episodes?: {
    sub?: number | null;
    dub?: number | null;
    eps?: number | null;
  };
  subCount?: number;
  dubCount?: number;
  description?: string;
  genres?: string[];
  rating?: number | string;
  status?: string;
  duration?: string;
  dubAvailable?: boolean;
  provider?: string;
  renimeProvider?: string;
}

function toPositiveInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.trunc(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = parseInt(trimmed, 10);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }
  return undefined;
}

export function buildCanonicalAnimePayload(input: any, fallbackId?: string): CanonicalAnimePayload {
  const rawId = String(
    input?.id ||
      input?.slug ||
      input?.animeId ||
      fallbackId ||
      ''
  ).trim();

  const anilistId = toPositiveInt(input?.anilistId ?? input?.al_id ?? input?.alId);
  const malId = toPositiveInt(input?.malId ?? input?.mal_id);

  const rawTitle = String(
    input?.title ||
      input?.animeTitle ||
      input?.name ||
      input?.romajiTitle ||
      input?.japanese_title ||
      ''
  ).trim();

  const title = !isPlaceholderTitle(rawTitle) ? rawTitle : '';

  const romajiTitle =
    typeof input?.romajiTitle === 'string' && !isPlaceholderTitle(input.romajiTitle)
      ? input.romajiTitle.trim()
      : typeof input?.jname === 'string' && !isPlaceholderTitle(input.jname)
        ? input.jname.trim()
        : undefined;

  const japaneseTitle =
    typeof input?.japaneseTitle === 'string' && !isPlaceholderTitle(input.japaneseTitle)
      ? input.japaneseTitle.trim()
      : typeof input?.japanese_title === 'string' && !isPlaceholderTitle(input.japanese_title)
        ? input.japanese_title.trim()
        : undefined;

  const poster =
    typeof input?.poster === 'string' && input.poster.trim()
      ? input.poster.trim()
      : typeof input?.image === 'string' && input.image.trim()
        ? input.image.trim()
        : undefined;

  const banner =
    typeof input?.banner === 'string' && input.banner.trim()
      ? input.banner.trim()
      : typeof input?.cover === 'string' && input.cover.trim()
        ? input.cover.trim()
        : undefined;

  const type = String(input?.type || input?.format || '').trim() || undefined;
  const releaseYear = toPositiveInt(input?.releaseYear ?? input?.year);
  const totalEpisodes = toPositiveInt(
    input?.totalEpisodes ?? input?.episodes?.eps ?? input?.episodes?.sub ?? input?.subCount
  );

  return {
    id: rawId || (anilistId ? String(anilistId) : malId ? String(malId) : ''),
    anilistId,
    malId,
    title,
    romajiTitle,
    japaneseTitle,
    poster,
    banner,
    type,
    format: type,
    season: typeof input?.season === 'string' ? input.season : undefined,
    releaseYear,
    year: releaseYear,
    totalEpisodes,
    episodes: input?.episodes,
    subCount: toPositiveInt(input?.subCount ?? input?.episodes?.sub),
    dubCount: toPositiveInt(input?.dubCount ?? input?.episodes?.dub),
    description: typeof input?.description === 'string' ? input.description : undefined,
    genres: Array.isArray(input?.genres) ? input.genres : undefined,
    rating: input?.rating,
    status: typeof input?.status === 'string' ? input.status : undefined,
    duration: typeof input?.duration === 'string' ? input.duration : undefined,
    dubAvailable: typeof input?.dubAvailable === 'boolean' ? input.dubAvailable : undefined,
    provider: typeof input?.provider === 'string' && input.provider.trim() ? input.provider.trim() : undefined,
    renimeProvider: typeof input?.renimeProvider === 'string' && input.renimeProvider.trim() ? input.renimeProvider.trim() : undefined,
  };
}

export function buildAnimeIdentityQueryParams(
  payload?: Partial<CanonicalAnimePayload> | null,
  extra?: Record<string, string | number | undefined | null>
): URLSearchParams {
  const params = new URLSearchParams();
  if (payload?.anilistId && payload.anilistId > 0) {
    params.set('alId', String(payload.anilistId));
  }
  if (payload?.malId && payload.malId > 0) {
    params.set('malId', String(payload.malId));
  }
  if (payload?.title && !isPlaceholderTitle(payload.title)) {
    params.set('title', payload.title);
  }
  if (payload?.type || payload?.format) {
    params.set('type', String(payload.type || payload.format));
  }
  if (payload?.provider === 'renime') {
    params.set('provider', 'renime');
    if (payload.renimeProvider) {
      params.set('renimeProvider', payload.renimeProvider);
    }
  }
  if (extra) {
    for (const [key, val] of Object.entries(extra)) {
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        params.set(key, String(val));
      }
    }
  }
  return params;
}

export function buildAnimeDetailRoute(
  animeOrId: any,
  explicitId?: string
): { to: string; state: { anime: CanonicalAnimePayload } } {
  const payload = buildCanonicalAnimePayload(
    typeof animeOrId === 'string' ? { id: animeOrId } : animeOrId,
    explicitId
  );
  const targetId = payload.id || explicitId || '';
  const params = buildAnimeIdentityQueryParams(payload);
  const qs = params.toString();
  return {
    to: `/anime/${encodeURIComponent(targetId)}${qs ? `?${qs}` : ''}`,
    state: { anime: payload },
  };
}

export function buildAnimeWatchRoute(
  animeOrId: any,
  options: { ep?: number | string; server?: string; audio?: string; id?: string } = {}
): { to: string; state: { anime: CanonicalAnimePayload } } {
  const payload = buildCanonicalAnimePayload(
    typeof animeOrId === 'string' ? { id: animeOrId } : animeOrId,
    options.id
  );
  const targetId = payload.id || options.id || '';
  const params = buildAnimeIdentityQueryParams(payload, {
    ep: options.ep,
    server: options.server,
    audio: options.audio,
  });
  const qs = params.toString();
  return {
    to: `/watch/${encodeURIComponent(targetId)}${qs ? `?${qs}` : ''}`,
    state: { anime: payload },
  };
}

export function readAnimeIdentityHints(
  locationState: any,
  searchParams: URLSearchParams,
  routeId?: string
): CanonicalAnimePayload | null {
  const stateAnime = locationState?.anime
    ? buildCanonicalAnimePayload(locationState.anime, routeId)
    : null;

  const urlAlId = toPositiveInt(searchParams.get('alId') || searchParams.get('anilistId'));
  const urlMalId = toPositiveInt(searchParams.get('malId'));
  const urlTitle = searchParams.get('title')?.trim() || '';
  const urlType = searchParams.get('type')?.trim() || searchParams.get('format')?.trim() || undefined;
  const urlProvider = searchParams.get('provider')?.trim() || undefined;
  const urlRenimeProvider = searchParams.get('renimeProvider')?.trim() || undefined;

  if (!stateAnime && !urlAlId && !urlMalId && !urlTitle && !urlProvider) {
    return null;
  }

  return buildCanonicalAnimePayload(
    {
      ...(stateAnime || {}),
      id: stateAnime?.id || routeId || '',
      anilistId: stateAnime?.anilistId || urlAlId,
      malId: stateAnime?.malId || urlMalId,
      title: stateAnime?.title || urlTitle,
      type: stateAnime?.type || urlType,
      provider: stateAnime?.provider || urlProvider,
      renimeProvider: stateAnime?.renimeProvider || urlRenimeProvider,
    },
    routeId
  );
}

export function candidateMatchesLockedIdentity(
  candidate: any,
  locked: CanonicalAnimePayload | null | undefined
): boolean {
  if (!locked) return true;
  if (!candidate) return false;

  const candAlId = toPositiveInt(candidate?.anilistId ?? candidate?.al_id);
  const candMalId = toPositiveInt(candidate?.malId ?? candidate?.mal_id);

  if (locked.anilistId && candAlId) {
    return locked.anilistId === candAlId;
  }
  if (locked.malId && candMalId) {
    return locked.malId === candMalId;
  }

  const candTitles = [
    candidate?.title,
    candidate?.animeTitle,
    candidate?.name,
    candidate?.romajiTitle,
    candidate?.jname,
    candidate?.japaneseTitle,
  ].filter((t): t is string => Boolean(t && !isPlaceholderTitle(t)));

  const lockedTitles = [
    locked.title,
    locked.romajiTitle,
    locked.japaneseTitle,
  ].filter((t): t is string => Boolean(t && !isPlaceholderTitle(t)));

  if (lockedTitles.length === 0 || candTitles.length === 0) {
    return true;
  }

  return candTitles.some((ct) =>
    titlesMatchAny(ct, lockedTitles, {
      formatA: candidate?.type || candidate?.format,
      formatB: locked.type || locked.format,
    })
  );
}

export function mergeWithLockedAnimeIdentity<T extends Record<string, any>>(
  locked: CanonicalAnimePayload | null,
  incoming: T | null | undefined
): T {
  if (!locked) return (incoming || {}) as T;
  if (!incoming) return locked as unknown as T;

  if (!candidateMatchesLockedIdentity(incoming, locked)) {
    return {
      ...incoming,
      id: locked.id || incoming.id,
      anilistId: locked.anilistId ?? incoming.anilistId,
      malId: locked.malId ?? incoming.malId,
      title: locked.title || incoming.title,
      romajiTitle: locked.romajiTitle || incoming.romajiTitle,
      japaneseTitle: locked.japaneseTitle || incoming.japaneseTitle,
      poster: locked.poster || incoming.poster,
      banner: locked.banner || incoming.banner,
      type: locked.type || incoming.type,
      format: locked.format || incoming.format,
    };
  }

  return {
    ...incoming,
    id: locked.id || incoming.id,
    anilistId: locked.anilistId || toPositiveInt(incoming.anilistId) || undefined,
    malId: locked.malId || toPositiveInt(incoming.malId) || undefined,
    title: locked.title || (!isPlaceholderTitle(incoming.title) ? incoming.title : ''),
    romajiTitle: locked.romajiTitle || incoming.romajiTitle,
    japaneseTitle: locked.japaneseTitle || incoming.japaneseTitle,
    poster: locked.poster || incoming.poster,
    banner: incoming.banner || incoming.banner || locked.poster,
    type: locked.type || incoming.type,
    format: locked.format || incoming.format,
  };
}
