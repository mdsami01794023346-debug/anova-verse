import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Bell, Check, Menu, Search, X } from 'lucide-react';
import { MOCK_MOVIE_NOTIFICATIONS } from '../data/mockMovies';
import type { MovieNotification } from '../types';

interface MovieHeaderProps {
  onOpenSearch: () => void;
}

export const MovieHeader: React.FC<MovieHeaderProps> = ({ onOpenSearch }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<MovieNotification[]>(MOCK_MOVIE_NOTIFICATIONS);
  const notifRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
    setNotifOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!notifOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [notifOpen]);

  const unreadCount = notifications.filter((n) => n.unread).length;

  const markAllRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
  };

  const handleOpenNotification = (item: MovieNotification) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === item.id ? { ...n, unread: false } : n))
    );
    setNotifOpen(false);
    navigate(`/movies/${item.targetMovieId}`);
  };

  const navItems = [
    { label: 'Home', to: '/movies' },
    { label: 'Series', to: '/movies/search?type=series' },
    { label: 'Dubbed', to: '/movies/search?audio=dub' },
    { label: 'Browse', to: '/movies/search' },
  ];

  return (
    <header
      className={`fixed top-0 inset-x-0 z-50 transition-colors duration-200 ${
        scrolled
          ? 'bg-[#040711]/90 backdrop-blur-xl border-b border-white/[0.08]'
          : 'bg-gradient-to-b from-[#040711]/90 via-[#040711]/55 to-transparent'
      }`}
    >
      <div className="max-w-[1440px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4 lg:gap-8">
        {/* Zone 1: Brand Wordmark */}
        <Link
          to="/movies"
          className="font-movie-display text-lg sm:text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded-md"
        >
          AnOvA <span className="text-sky-400 font-semibold">Movies &amp; Series</span>
        </Link>

        {/* Zone 2: Clean Single-Line Nav Links + Transparent Anime / Movies Switch */}
        <div className="hidden lg:flex items-center gap-7 min-w-0">
          <div
            role="navigation"
            aria-label="Platform mode switch"
            className="inline-flex items-center p-1 rounded-lg bg-white/[0.06] backdrop-blur-md border border-white/10 shrink-0"
          >
            <Link
              to="/home"
              className="px-3 py-1.5 rounded-md text-xs font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Anime
            </Link>
            <Link
              to="/movies"
              aria-current="page"
              className="px-3 py-1.5 rounded-md text-xs font-semibold bg-sky-500/20 text-sky-300 border border-sky-400/35 whitespace-nowrap shrink-0"
            >
              Movies &amp; Series
            </Link>
          </div>

          <nav className="flex items-center gap-6" aria-label="Movie navigation">
            {navItems.map((item) => {
              const isActive =
                item.to === '/movies'
                  ? location.pathname === '/movies'
                  : location.pathname + location.search === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                    isActive
                      ? 'text-white border-sky-400'
                      : 'text-slate-300 border-transparent hover:text-white hover:border-white/30'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Zone 3: Search, Notifications & Menu */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Search movies and TV series"
            className="min-h-[40px] px-3 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 hover:text-white text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <Search size={15} className="text-sky-400" />
            <span className="hidden sm:inline">Search</span>
          </button>

          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              aria-label="Movie notifications"
              aria-expanded={notifOpen}
              className="min-w-[40px] min-h-[40px] p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 hover:text-white inline-flex items-center justify-center relative transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            >
              <Bell size={16} />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-sky-500 text-[10px] font-bold text-slate-950 flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl bg-[#091022]/95 backdrop-blur-2xl border border-white/15 shadow-2xl overflow-hidden z-50">
                <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
                  <span className="text-sm font-semibold text-white">Cinema Updates</span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllRead}
                      className="text-xs font-medium text-sky-400 hover:text-sky-300 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Check size={13} />
                      Mark all read
                    </button>
                  )}
                </div>
                <div className="divide-y divide-white/[0.06] max-h-80 overflow-y-auto">
                  {notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => handleOpenNotification(n)}
                      className={`w-full text-left px-4 py-3 hover:bg-white/[0.05] transition-colors cursor-pointer ${
                        n.unread ? 'bg-sky-500/[0.05]' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white truncate">
                          {n.title}
                        </span>
                        <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                          {n.timeAgo}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                        {n.message}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={menuOpen}
            className="lg:hidden min-w-[44px] min-h-[44px] p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 inline-flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            {menuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {menuOpen && (
        <div className="lg:hidden bg-[#060b18]/98 backdrop-blur-2xl border-b border-white/10 px-4 py-4 space-y-4">
          <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-white/[0.05] border border-white/10">
            <Link
              to="/home"
              className="min-h-[44px] rounded-md text-xs font-medium text-slate-300 flex items-center justify-center hover:text-white"
            >
              Anime
            </Link>
            <Link
              to="/movies"
              className="min-h-[44px] rounded-md text-xs font-semibold bg-sky-500/20 text-sky-300 border border-sky-400/35 flex items-center justify-center"
            >
              Movies &amp; Series
            </Link>
          </div>

          <nav className="grid grid-cols-2 gap-2" aria-label="Mobile movie links">
            {navItems.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="min-h-[44px] px-3 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] text-sm font-medium text-slate-200 flex items-center"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
};
