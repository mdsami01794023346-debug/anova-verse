import { useCallback, useEffect, useState } from 'react';

const WATCHLIST_KEY = 'anova_movies_watchlist_v1';
const REMINDERS_KEY = 'anova_movies_reminders_v1';

function readStringArray(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function useMoviePreferences() {
  const [watchlist, setWatchlist] = useState<string[]>(() => readStringArray(WATCHLIST_KEY));
  const [reminders, setReminders] = useState<string[]>(() => readStringArray(REMINDERS_KEY));

  useEffect(() => {
    const sync = () => {
      setWatchlist(readStringArray(WATCHLIST_KEY));
      setReminders(readStringArray(REMINDERS_KEY));
    };
    window.addEventListener('anova-movies-prefs-changed', sync);
    return () => window.removeEventListener('anova-movies-prefs-changed', sync);
  }, []);

  const toggleWatchlist = useCallback((movieId: string) => {
    const current = readStringArray(WATCHLIST_KEY);
    const next = current.includes(movieId)
      ? current.filter((id) => id !== movieId)
      : [movieId, ...current];
    try {
      localStorage.setItem(WATCHLIST_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    setWatchlist(next);
    window.dispatchEvent(new Event('anova-movies-prefs-changed'));
    return !current.includes(movieId);
  }, []);

  const toggleReminder = useCallback((movieId: string) => {
    const current = readStringArray(REMINDERS_KEY);
    const next = current.includes(movieId)
      ? current.filter((id) => id !== movieId)
      : [movieId, ...current];
    try {
      localStorage.setItem(REMINDERS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    setReminders(next);
    window.dispatchEvent(new Event('anova-movies-prefs-changed'));
    return !current.includes(movieId);
  }, []);

  return {
    watchlist,
    reminders,
    isInWatchlist: (id: string) => watchlist.includes(id),
    isReminded: (id: string) => reminders.includes(id),
    toggleWatchlist,
    toggleReminder,
  };
}
