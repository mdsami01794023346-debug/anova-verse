import { Anime } from '../types';

export interface HomeSectionCacheItem {
  id: string;
  title: string;
  link: string;
  items: Anime[];
  displayOrder?: number;
}

export interface HomeSnapshot {
  top10Anime: Anime[];
  justInCartoonsAnime: Anime[];
  mustWatchFilmsAnime: Anime[];
  dynamicSectionsList: HomeSectionCacheItem[];
  multiSourceSections: HomeSectionCacheItem[];
  allCatalogAnime: Anime[];
  updatedAt: number;
  multiSourceUpdatedAt: number;
}

const HOME_SNAPSHOT_STORAGE_KEY = 'anova_home_snapshot_v3';
const HOME_SCROLL_STORAGE_KEY = 'anova_home_scroll_y_v1';

let memoryHomeSnapshot: HomeSnapshot | null = null;
let memoryHomeScrollY = 0;

export function readHomeSnapshot(): HomeSnapshot | null {
  if (memoryHomeSnapshot) {
    return memoryHomeSnapshot;
  }
  if (typeof window === 'undefined' || typeof sessionStorage === 'undefined') {
    return null;
  }
  try {
    sessionStorage.removeItem('anova_home_snapshot_v1');
    sessionStorage.removeItem('anova_home_snapshot_v2');
    const raw = sessionStorage.getItem(HOME_SNAPSHOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      memoryHomeSnapshot = {
        top10Anime: Array.isArray(parsed.top10Anime) ? parsed.top10Anime : [],
        justInCartoonsAnime: Array.isArray(parsed.justInCartoonsAnime) ? parsed.justInCartoonsAnime : [],
        mustWatchFilmsAnime: Array.isArray(parsed.mustWatchFilmsAnime) ? parsed.mustWatchFilmsAnime : [],
        dynamicSectionsList: Array.isArray(parsed.dynamicSectionsList) ? parsed.dynamicSectionsList : [],
        multiSourceSections: Array.isArray(parsed.multiSourceSections) ? parsed.multiSourceSections : [],
        allCatalogAnime: Array.isArray(parsed.allCatalogAnime) ? parsed.allCatalogAnime : [],
        updatedAt: Number(parsed.updatedAt || 0),
        multiSourceUpdatedAt: Number(parsed.multiSourceUpdatedAt || 0),
      };
      return memoryHomeSnapshot;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

export function writeHomeSnapshot(partial: Partial<HomeSnapshot>): HomeSnapshot {
  const prev = readHomeSnapshot() || {
    top10Anime: [],
    justInCartoonsAnime: [],
    mustWatchFilmsAnime: [],
    dynamicSectionsList: [],
    multiSourceSections: [],
    allCatalogAnime: [],
    updatedAt: 0,
    multiSourceUpdatedAt: 0,
  };

  const next: HomeSnapshot = {
    top10Anime: partial.top10Anime ?? prev.top10Anime,
    justInCartoonsAnime: partial.justInCartoonsAnime ?? prev.justInCartoonsAnime,
    mustWatchFilmsAnime: partial.mustWatchFilmsAnime ?? prev.mustWatchFilmsAnime,
    dynamicSectionsList: partial.dynamicSectionsList ?? prev.dynamicSectionsList,
    multiSourceSections: partial.multiSourceSections ?? prev.multiSourceSections,
    allCatalogAnime: partial.allCatalogAnime ?? prev.allCatalogAnime,
    updatedAt: partial.updatedAt ?? prev.updatedAt,
    multiSourceUpdatedAt: partial.multiSourceUpdatedAt ?? prev.multiSourceUpdatedAt,
  };

  memoryHomeSnapshot = next;

  if (typeof window !== 'undefined' && typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.setItem(HOME_SNAPSHOT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // If full snapshot exceeds sessionStorage quota, try without allCatalogAnime
      try {
        sessionStorage.setItem(
          HOME_SNAPSHOT_STORAGE_KEY,
          JSON.stringify({ ...next, allCatalogAnime: [] })
        );
      } catch {
        // Memory snapshot remains intact
      }
    }
  }

  return next;
}

export function saveHomeScrollY(y: number): void {
  const cleanY = Number.isFinite(y) && y >= 0 ? Math.round(y) : 0;
  memoryHomeScrollY = cleanY;
  if (typeof window !== 'undefined' && typeof sessionStorage !== 'undefined') {
    try {
      sessionStorage.setItem(HOME_SCROLL_STORAGE_KEY, String(cleanY));
    } catch {
      // ignore
    }
  }
}

export function readHomeScrollY(): number {
  if (memoryHomeScrollY > 0) return memoryHomeScrollY;
  if (typeof window === 'undefined' || typeof sessionStorage === 'undefined') return 0;
  try {
    const raw = sessionStorage.getItem(HOME_SCROLL_STORAGE_KEY);
    const parsed = Number(raw || 0);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}
