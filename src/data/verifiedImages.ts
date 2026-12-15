export interface VerifiedImageRecord {
  poster: string;
  banner: string;
}

// Static Kitsu URL map intentionally emptied so live APIs and verified
// AniList/Jikan metadata lookups always provide accurate, non-404 artwork.
export const VERIFIED_ANIME_IMAGES: Record<string, VerifiedImageRecord> = {};

/**
 * Generate a dynamic, unique SVG poster for any anime using its actual title.
 * Ensures that no anime ever displays another anime's artwork as a fallback!
 */
export function getDynamicAnimeFallbackPoster(title: string = 'Anime'): string {
  const cleanTitle = (title || 'Anime')
    .replace(/^toonstream-/i, '')
    .replace(/^moviebox-/i, '')
    .replace(/^anikoto-/i, '')
    .trim()
    .slice(0, 32);
  const initials = cleanTitle.split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || 'A';
  let hash = 0;
  for (let i = 0; i < cleanTitle.length; i++) hash = (hash << 5) - hash + cleanTitle.charCodeAt(i);
  const hue1 = Math.abs(hash % 360);
  const hue2 = (hue1 + 65) % 360;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="hsl(${hue1}, 70%, 14%)" />
        <stop offset="60%" stop-color="#070b16" />
        <stop offset="100%" stop-color="hsl(${hue2}, 75%, 10%)" />
      </linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#bg)" />
    <circle cx="200" cy="230" r="75" fill="hsl(${hue1}, 70%, 25%)" opacity="0.35" />
    <text x="200" y="255" font-family="system-ui, -apple-system, sans-serif" font-size="56" font-weight="900" fill="#00d2ff" text-anchor="middle">${initials}</text>
    <text x="200" y="380" font-family="system-ui, -apple-system, sans-serif" font-size="18" font-weight="800" fill="#ffffff" text-anchor="middle">${cleanTitle}</text>
    <text x="200" y="415" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="#00d2ff" letter-spacing="3" text-anchor="middle">ANOVA ULTRA HD</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Generate a dynamic, unique SVG banner for any anime using its actual title.
 * Ensures that no anime ever displays another anime's artwork as a fallback!
 */
export function getDynamicAnimeFallbackBanner(title: string = 'Anime'): string {
  const cleanTitle = (title || 'Anime')
    .replace(/^toonstream-/i, '')
    .replace(/^moviebox-/i, '')
    .replace(/^anikoto-/i, '')
    .trim()
    .slice(0, 42);
  let hash = 0;
  for (let i = 0; i < cleanTitle.length; i++) hash = (hash << 5) - hash + cleanTitle.charCodeAt(i);
  const hue1 = Math.abs(hash % 360);
  const hue2 = (hue1 + 55) % 360;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <defs>
      <linearGradient id="bbg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="hsl(${hue1}, 65%, 12%)" />
        <stop offset="50%" stop-color="#060913" />
        <stop offset="100%" stop-color="hsl(${hue2}, 70%, 10%)" />
      </linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#bbg)" />
    <text x="640" y="350" font-family="system-ui, -apple-system, sans-serif" font-size="42" font-weight="900" fill="#ffffff" text-anchor="middle">${cleanTitle}</text>
    <text x="640" y="410" font-family="system-ui, -apple-system, sans-serif" font-size="15" font-weight="700" fill="#00d2ff" letter-spacing="4" text-anchor="middle">ANOVA 4K STREAMING</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// Legacy fallback constants maintained for backward compatibility
export const GUARANTEED_FALLBACK_POSTER = getDynamicAnimeFallbackPoster('Anime');
export const GUARANTEED_FALLBACK_BANNER = getDynamicAnimeFallbackBanner('Anime');

/**
 * Retrieve verified anime/cartoon high-res poster and banner if registered.
 */
export function getVerifiedAnimeImage(title?: string): VerifiedImageRecord | null {
  if (!title) return null;
  const raw = title.trim();
  if (!raw) return null;

  const lower = raw.toLowerCase();
  if (VERIFIED_ANIME_IMAGES[lower]) return VERIFIED_ANIME_IMAGES[lower];

  const clean = lower
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (VERIFIED_ANIME_IMAGES[clean]) return VERIFIED_ANIME_IMAGES[clean];

  const normKey = lower.replace(/[^a-z0-9]/g, '');
  if (!normKey || normKey.length < 3) return null;

  for (const [key, val] of Object.entries(VERIFIED_ANIME_IMAGES)) {
    const keyNorm = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normKey === keyNorm) {
      return val;
    }
  }

  return null;
}
