// @ts-nocheck
import React, { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, X, Search, Home, Film, Tv, PlaySquare, User, LogIn, LogOut, Bell, ShieldAlert, Sparkles, Clapperboard, Loader2, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../lib/utils';
import { api } from '../lib/api';
import { LiveAnnouncementBanner } from './LiveAnnouncementBanner';
import { buildAnimeDetailRoute } from '../lib/animeNavigation';
import { isFirebaseAuthConfigured } from '../lib/firebase';
import {
  loginWithFirebaseEmail,
  logoutFirebaseAuth,
  registerWithFirebaseEmail,
  sendFirebasePasswordReset,
  useAuthSession,
} from '../lib/authSession';
import { trackUserLogin, trackUserLogout } from '../lib/firebaseSync';

export function Navigation() {
  const [isOpen, setIsOpen] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showSearchBar, setShowSearchBar] = useState(false);
  const [headerQuery, setHeaderQuery] = useState('');
  const [headerSuggestions, setHeaderSuggestions] = useState<any[]>([]);
  const [headerSearching, setHeaderSearching] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [authMode, setAuthMode] = useState<'signin' | 'signup' | 'reset'>('signin');
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const headerSearchRef = useRef<HTMLDivElement | null>(null);
  const headerSearchInputRef = useRef<HTMLInputElement | null>(null);
  const headerSearchSeqRef = useRef(0);

  const authSession = useAuthSession();

  const [legacyLoggedIn, setLegacyLoggedIn] = useState(() => {
    return localStorage.getItem('isLoggedIn') === 'true';
  });

  const [legacyEmail, setLegacyEmail] = useState(() => {
    return localStorage.getItem('userEmail') || '';
  });

  const [legacyRole, setLegacyRole] = useState(() => {
    return localStorage.getItem('userRole') || 'user';
  });

  const isLoggedIn = Boolean(authSession.user) || legacyLoggedIn;
  const userEmail = authSession.user ? (authSession.email || '') : legacyEmail;
  const userRole = authSession.user
    ? (authSession.serverAdmin.isSuperAdmin ||
       authSession.uid === 'FaEfALYpbKc8pjzBv1hdhiixHb22' ||
       userEmail.trim().toLowerCase() === 'mdido406@gmail.com' ||
       userEmail.trim().toLowerCase() === 'saimon018880@gmail.com'
        ? 'admin'
        : 'user')
    : legacyRole;

  const location = useLocation();
  const navigate = useNavigate();

  const notifications = [
    { id: 1, title: '4K Ultra HD Release', body: 'Dune: Part Two (4K Ultra HD) is now streaming in Dolby Atmos.', time: '2m ago' },
    { id: 2, title: 'Trending Series', body: 'Stranger Things Season 5 teaser & episodes updated.', time: '1h ago' },
    { id: 3, title: 'Watchlist Recommendation', body: 'Demon Slayer: Hashira Training Arc available in Dual Audio.', time: '1d ago' }
  ];

  const mainNavLinks = [
    { name: 'Home', path: '/home', icon: Home },
    { name: 'Networks', path: '/network/crunchyroll', icon: Clapperboard },
    { name: 'Movies', path: '/search?type=movie', icon: Film },
    { name: 'TV Series', path: '/search?type=tv', icon: Tv },
    { name: 'Anime', path: '/search?type=anime', icon: PlaySquare },
  ];

  const links = [
    { name: 'Home', path: '/home', icon: Home },
    { name: 'Search Catalog', path: '/search', icon: Search },
    { name: 'My Profile & Watchlist', path: '/profile', icon: User },
  ];

  const isAdmin = authSession.user
    ? Boolean(
        authSession.serverAdmin.isSuperAdmin ||
          authSession.uid === 'FaEfALYpbKc8pjzBv1hdhiixHb22' ||
          userEmail.trim().toLowerCase() === 'mdido406@gmail.com' ||
          userEmail.trim().toLowerCase() === 'saimon018880@gmail.com'
      )
    : legacyLoggedIn &&
      (legacyEmail.trim().toLowerCase() === 'mdido406@gmail.com' ||
        legacyEmail.trim().toLowerCase() === 'saimon018880@gmail.com' ||
        legacyRole === 'admin');

  useEffect(() => {
    const handleOpenLogin = () => {
      setAuthError(null);
      setAuthNotice(null);
      setAuthMode('signin');
      setShowLoginModal(true);
    };
    window.addEventListener('open-login-modal', handleOpenLogin);
    return () => window.removeEventListener('open-login-modal', handleOpenLogin);
  }, []);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);

    const emailLower = emailInput.trim().toLowerCase();
    if (!emailLower) return;

    if (isFirebaseAuthConfigured) {
      setAuthSubmitting(true);
      try {
        if (authMode === 'reset') {
          const resetRes = await sendFirebasePasswordReset(emailLower);
          if (!resetRes.ok) {
            setAuthError(resetRes.error || 'Failed to send password reset email.');
            return;
          }
          setAuthNotice('Password reset link sent to your email address.');
          setAuthMode('signin');
          return;
        }

        const res =
          authMode === 'signup'
            ? await registerWithFirebaseEmail(emailLower, passwordInput)
            : await loginWithFirebaseEmail(emailLower, passwordInput);

        if (!res.ok || !res.user) {
          setAuthError(res.error || 'Authentication failed.');
          return;
        }

        // Link Firebase Auth UID to existing RTDB user profile without storing tokens in localStorage
        await trackUserLogin(emailLower, res.user.uid);
        setShowLoginModal(false);
        setEmailInput('');
        setPasswordInput('');
      } finally {
        setAuthSubmitting(false);
      }
      return;
    }

    // Gradual migration fallback ONLY while VITE_FIREBASE_API_KEY is not yet configured.
    // Never grants server-side Super Admin or /api/vps/* access.
    try {
      localStorage.setItem('isLoggedIn', 'true');
      localStorage.setItem('userEmail', emailLower);
    } catch (err) {
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && (k.startsWith('swr_') || k.startsWith('resolved_ids_') || k.includes('home_section_data_') || k.includes('api_home_data'))) {
            localStorage.removeItem(k);
            i--;
          }
        }
        localStorage.setItem('isLoggedIn', 'true');
        localStorage.setItem('userEmail', emailLower);
      } catch (_) {}
    }

    const isSuperAdminEmail = emailLower === 'mdido406@gmail.com' || emailLower === 'saimon018880@gmail.com';
    let role = 'user';
    if (isSuperAdminEmail || (passwordInput === 'mdsaimon121' || passwordInput === 'mdsainon121')) {
      role = 'admin';
    }

    try {
      localStorage.setItem('userRole', role);
      if (isSuperAdminEmail || role === 'admin') {
        localStorage.setItem('anime_ai_admin', JSON.stringify({
          isAdmin: true,
          email: emailLower,
          role: 'super_admin',
          verifiedAt: Date.now()
        }));
        window.dispatchEvent(new Event('anime_ai_admin_changed'));
      }
    } catch (_) {}
    setLegacyLoggedIn(true);
    setLegacyEmail(emailLower);
    setLegacyRole(role);
    setShowLoginModal(false);
    setEmailInput('');
    setPasswordInput('');
  };

  const handleLogout = async () => {
    await logoutFirebaseAuth();
    await trackUserLogout();
    localStorage.removeItem('isLoggedIn');
    localStorage.removeItem('userEmail');
    localStorage.removeItem('userRole');
    localStorage.removeItem('anime_ai_admin');
    window.dispatchEvent(new Event('anime_ai_admin_changed'));
    setLegacyLoggedIn(false);
    setLegacyEmail('');
    setLegacyRole('user');
    setIsOpen(false);
    navigate('/home');
  };

  useEffect(() => {
    setShowNotifications(false);
    setShowSearchBar(false);
    setIsOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!showSearchBar) {
      headerSearchSeqRef.current += 1;
      setHeaderSuggestions([]);
      setHeaderSearching(false);
      return;
    }
    const timerFocus = setTimeout(() => {
      headerSearchInputRef.current?.focus();
    }, 30);

    const handleOutside = (ev: MouseEvent) => {
      if (headerSearchRef.current && !headerSearchRef.current.contains(ev.target as Node)) {
        setShowSearchBar(false);
      }
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setShowSearchBar(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      clearTimeout(timerFocus);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [showSearchBar]);

  useEffect(() => {
    const q = headerQuery.trim();
    if (!showSearchBar || q.length < 2) {
      headerSearchSeqRef.current += 1;
      setHeaderSuggestions([]);
      setHeaderSearching(false);
      return;
    }

    const seq = ++headerSearchSeqRef.current;
    const ctrl = new AbortController();
    setHeaderSearching(true);

    const timer = setTimeout(() => {
      api.suggestions(q, ctrl.signal)
        .then((items) => {
          if (ctrl.signal.aborted || seq !== headerSearchSeqRef.current) return;
          setHeaderSuggestions(Array.isArray(items) ? items : []);
          setHeaderSearching(false);
        })
        .catch(() => {
          if (ctrl.signal.aborted || seq !== headerSearchSeqRef.current) return;
          setHeaderSuggestions([]);
          setHeaderSearching(false);
        });
    }, 150);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [headerQuery, showSearchBar]);

  const handleHeaderSearchSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = headerQuery.trim();
    setShowSearchBar(false);
    if (q) {
      navigate(`/search?q=${encodeURIComponent(q)}`);
    } else {
      navigate('/search');
    }
  };

  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
      document.body.style.touchAction = 'none';
    } else {
      document.body.style.overflow = '';
      document.body.style.touchAction = '';
    }
    return () => {
      document.body.style.overflow = '';
      document.body.style.touchAction = '';
    };
  }, [isOpen]);

  if (location.pathname === '/landing' || location.pathname === '/watch-video') {
    return null;
  }

  return (
    <>
      {/* Moonlight Glass Navigation Bar */}
      <nav className="fixed top-0 left-0 w-full z-[70] bg-[#060a14]/90 backdrop-blur-xl border-b border-blue-500/20 shadow-[0_4px_30px_rgba(0,102,255,0.25)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between">
          
          {/* LEFT: AnOvA Brand Logo + Navigation Links */}
          <div className="flex items-center gap-10">
            <Link to="/home" className="flex items-center gap-3 group">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-indigo-600 via-blue-500 to-[#00d2ff] p-[1.5px] shadow-[0_0_20px_rgba(0,210,255,0.4)] group-hover:scale-105 group-hover:shadow-[0_0_25px_rgba(0,210,255,0.6)] transition-all duration-300">
                <div className="w-full h-full bg-[#060a14] rounded-[10px] flex items-center justify-center">
                  <span className="font-black text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-cyan-300 to-[#00d2ff] text-xl select-none leading-none">
                    A
                  </span>
                </div>
              </div>
              <span className="text-xl sm:text-2xl font-black tracking-tight text-white flex items-center">
                AnOvA<span className="text-[#00d2ff] animate-pulse">.</span>
              </span>
            </Link>

            {/* Desktop Nav Links */}
            <div className="hidden lg:flex items-center gap-8">
              {mainNavLinks.map(link => {
                const isActive =
                  location.pathname === link.path ||
                  (link.path.startsWith('/network') && location.pathname.startsWith('/network')) ||
                  (link.path.includes('?') && location.search.includes(link.path.split('?')[1]));
                return (
                  <Link
                    key={link.name}
                    to={link.path}
                    className={cn(
                      "text-xs font-medium tracking-wide transition-colors py-2 relative uppercase",
                      isActive
                        ? "text-white font-bold"
                        : "text-zinc-400 hover:text-white"
                    )}
                  >
                    {link.name}
                    {isActive && (
                      <motion.div
                        layoutId="activeNavIndicator"
                        className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-gradient-to-r from-[#0066ff] via-[#00d2ff] to-[#38bdf8] rounded-full shadow-[0_0_10px_#00d2ff]"
                      />
                    )}
                  </Link>
                );
              })}
            </div>
          </div>

          {/* RIGHT: Search, Notifications, User Account, Menu Toggle */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 md:gap-3 relative">
            
            {/* Search Trigger Button */}
            <button
              type="button"
              onClick={() => setShowSearchBar((prev) => !prev)}
              className={cn(
                "p-2.5 text-zinc-300 hover:text-white transition-all rounded-xl bg-[#0d1630]/80 border border-blue-500/20 hover:border-[#00d2ff]/50 hover:shadow-[0_0_15px_rgba(0,210,255,0.3)] active:scale-95 cursor-pointer",
                (location.pathname === '/search' || showSearchBar) && "text-[#00d2ff] border-[#00d2ff]/60 bg-[#132046]"
              )}
              title="Search Catalog"
              aria-label="Open Search"
            >
              {showSearchBar ? <X size={18} /> : <Search size={18} />}
            </button>

            {/* Notifications Bell */}
            <div className="relative">
              <button 
                onClick={() => setShowNotifications(!showNotifications)}
                className="p-2.5 text-zinc-300 hover:text-white transition-all rounded-xl bg-[#0d1630]/80 border border-blue-500/20 hover:border-[#00d2ff]/50 hover:shadow-[0_0_15px_rgba(0,210,255,0.3)] active:scale-95 relative cursor-pointer"
                title="Notifications"
              >
                <Bell size={18} />
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#00d2ff] shadow-[0_0_8px_#00d2ff]" />
              </button>

              <AnimatePresence>
                {showNotifications && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setShowNotifications(false)} />
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 8, scale: 0.98 }}
                      transition={{ duration: 0.2 }}
                      className="absolute right-0 mt-3 w-80 bg-[#060a14]/95 border border-blue-500/30 rounded-2xl shadow-2xl p-4 z-50 backdrop-blur-xl"
                    >
                      <div className="flex items-center justify-between pb-3 border-b border-blue-500/20 mb-3">
                        <span className="font-semibold text-xs text-white uppercase tracking-wider flex items-center gap-2">
                          <Sparkles size={14} className="text-[#00d2ff]" /> Live Feed
                        </span>
                        <span className="text-[10px] text-[#00d2ff] bg-[#00d2ff]/10 px-2 py-0.5 rounded-full font-medium border border-[#00d2ff]/30">4K Live</span>
                      </div>
                      <div className="space-y-2 max-h-72 overflow-y-auto scrollbar-none pr-1">
                        {notifications.map(item => (
                          <div key={item.id} className="p-3 rounded-xl bg-[#0d1630] border border-blue-500/15 hover:border-[#00d2ff]/40 transition-colors">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-medium text-white leading-snug">{item.title}</p>
                              <span className="text-[9px] text-zinc-400 shrink-0">{item.time}</span>
                            </div>
                            <p className="text-[11px] text-zinc-300 mt-1 leading-relaxed">{item.body}</p>
                          </div>
                        ))}
                      </div>
                    </motion.div>
                  </>
                )}
              </AnimatePresence>
            </div>

            {/* User Profile / Login Button */}
            {isLoggedIn ? (
              <Link 
                to="/profile" 
                className={cn(
                  "flex items-center gap-2.5 px-3 py-1.5 rounded-xl border transition-all active:scale-95 bg-[#0d1630]",
                  location.pathname === '/profile' 
                    ? "border-[#00d2ff]/60 text-white shadow-[0_0_15px_rgba(0,210,255,0.3)]" 
                    : "border-blue-500/20 text-zinc-300 hover:border-blue-500/40 hover:text-white"
                )}
                title="Account Settings"
              >
                <div className="w-7 h-7 rounded-lg bg-gradient-to-r from-[#0066ff] to-[#00d2ff] flex items-center justify-center font-bold text-xs text-white shadow-md">
                  {userEmail.charAt(0).toUpperCase()}
                </div>
                <span className="hidden sm:inline text-xs font-medium max-w-[100px] truncate">{userEmail.split('@')[0]}</span>
              </Link>
            ) : (
              <button
                onClick={() => setShowLoginModal(true)}
                className="hidden sm:flex items-center gap-2 px-4 py-2 rounded-xl btn-primary text-white text-xs font-semibold tracking-wide transition-all duration-300 active:scale-95 cursor-pointer"
              >
                <LogIn size={14} className="text-white" />
                <span>Sign In</span>
              </button>
            )}

            {/* Telegram Icon */}
            <a 
              href="https://t.me/anovaanime" 
              target="_blank" 
              rel="noopener noreferrer"
              className="flex p-2 sm:p-2.5 text-zinc-300 hover:text-white transition-all rounded-xl bg-[#0d1630]/80 border border-blue-500/20 hover:border-[#00d2ff]/50 active:scale-95"
              title="Join Telegram Community"
            >
              <svg className="w-4 h-4 fill-current text-[#00d2ff]" viewBox="0 0 24 24">
                <path d="M12 0C5.37 0 0 5.37 0 12s5.37 12 12 12 12-5.37 12-12S18.63 0 12 0zm5.562 8.161c-.18 1.897-.962 6.502-1.359 8.627-.168.9-.5 1.201-.82 1.23-.697.064-1.226-.461-1.901-.903-1.056-.692-1.653-1.123-2.678-1.799-1.185-.781-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.831-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472z"/>
              </svg>
            </a>

            {/* Mobile Hamburger Toggle */}
            <button 
              onClick={() => setIsOpen(!isOpen)}
              className="p-2.5 text-zinc-300 hover:text-white transition-colors rounded-xl bg-[#0d1630]/80 border border-blue-500/20 active:scale-95 cursor-pointer lg:hidden"
              title="Navigation Menu"
            >
              {isOpen ? <X size={18} /> : <Menu size={18} />}
            </button>

          </div>
        </div>
        {/* Instant Live Header Search Overlay */}
        <AnimatePresence>
          {showSearchBar && (
            <motion.div
              ref={headerSearchRef}
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16 }}
              className="border-t border-blue-500/20 bg-[#060a14]/98 backdrop-blur-2xl px-4 py-3 shadow-2xl"
            >
              <div className="max-w-3xl mx-auto relative">
                <form onSubmit={handleHeaderSearchSubmit} className="relative flex items-center gap-2">
                  <div className="relative flex-1 flex items-center">
                    <Search size={17} className="absolute left-3.5 text-zinc-400 pointer-events-none" />
                    <input
                      ref={headerSearchInputRef}
                      type="text"
                      value={headerQuery}
                      onChange={(e) => setHeaderQuery(e.target.value)}
                      placeholder="Search anime, movies, series..."
                      className="w-full bg-[#0d1630] border border-blue-500/30 rounded-xl py-2.5 pl-10 pr-16 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-[#00d2ff] focus:ring-1 focus:ring-[#00d2ff]"
                    />
                    <div className="absolute right-3 flex items-center gap-2">
                      {headerSearching && (
                        <Loader2 size={15} className="text-[#00d2ff] animate-spin" />
                      )}
                      {headerQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setHeaderQuery('');
                            setHeaderSuggestions([]);
                            headerSearchInputRef.current?.focus();
                          }}
                          className="text-zinc-400 hover:text-white cursor-pointer"
                          aria-label="Clear search query"
                        >
                          <X size={15} />
                        </button>
                      )}
                    </div>
                  </div>
                  <Link
                    to={headerQuery.trim() ? `/search?q=${encodeURIComponent(headerQuery.trim())}` : '/search'}
                    onClick={() => setShowSearchBar(false)}
                    className="p-2.5 rounded-xl bg-[#0d1630] border border-blue-500/25 text-[#00d2ff] hover:border-[#00d2ff]/60 transition-colors shrink-0"
                    title="Full Search & Filters"
                  >
                    <SlidersHorizontal size={17} />
                  </Link>
                </form>

                {headerQuery.trim().length >= 2 && (
                  <div className="mt-2 bg-[#0b1224] border border-blue-500/25 rounded-xl shadow-2xl overflow-hidden">
                    <div className="px-3.5 py-2 border-b border-blue-500/15 flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Results</span>
                      {headerSearching && <Loader2 size={12} className="text-[#00d2ff] animate-spin" />}
                    </div>

                    {headerSearching && headerSuggestions.length === 0 ? (
                      <div className="py-7 flex flex-col items-center justify-center gap-2 text-xs text-zinc-400">
                        <Loader2 size={18} className="text-[#00d2ff] animate-spin" />
                        <span>Searching...</span>
                      </div>
                    ) : headerSuggestions.length > 0 ? (
                      <div className="max-h-72 overflow-y-auto divide-y divide-blue-500/10">
                        {headerSuggestions.map((item: any, idx: number) => {
                          const rawType = String(item.type || item.format || 'TV').toUpperCase();
                          const badgeType = rawType === 'MOVIE' ? 'MOVIE' : 'SERIES';
                          const hasDub = Boolean(item.dubAvailable || item.dub || (item.dub_count && item.dub_count > 0));
                          const posterSrc = item.poster || item.image || '';
                          return (
                            <button
                              key={`${item.id}-${idx}`}
                              type="button"
                              onClick={() => {
                                setShowSearchBar(false);
                                const detailRoute = buildAnimeDetailRoute(item);
                                navigate(detailRoute.to, { state: detailRoute.state });
                              }}
                              className="w-full text-left px-3.5 py-2.5 hover:bg-[#132046] transition-colors flex items-center gap-3 cursor-pointer"
                            >
                              {posterSrc ? (
                                <img
                                  src={posterSrc}
                                  alt={item.title}
                                  className="w-8 h-11 rounded-md object-cover shrink-0 bg-white/5 border border-white/10"
                                  loading="lazy"
                                />
                              ) : (
                                <div className="w-8 h-11 rounded-md shrink-0 bg-blue-500/15 border border-blue-500/20 flex items-center justify-center text-[9px] font-black text-blue-300">
                                  TV
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 mb-0.5">
                                  <span className="text-[9px] bg-[#00d2ff]/15 text-[#00d2ff] font-extrabold px-1.5 py-0.5 rounded uppercase shrink-0">
                                    {badgeType}
                                  </span>
                                  {item.year && (
                                    <span className="text-[10px] text-zinc-400 font-semibold">{item.year}</span>
                                  )}
                                  <span className="text-[9px] bg-white/10 text-zinc-300 font-bold px-1.5 py-0.5 rounded uppercase">
                                    {hasDub ? 'SUB / DUB' : 'SUB'}
                                  </span>
                                </div>
                                <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                              </div>
                              <ChevronRight size={14} className="text-zinc-500 shrink-0" />
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="py-6 text-center text-sm font-semibold text-zinc-400">
                        No results found
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => handleHeaderSearchSubmit()}
                      className="w-full py-2.5 px-4 bg-[#0f1a38] hover:bg-[#16254e] border-t border-blue-500/20 text-xs font-black uppercase tracking-wider text-[#00d2ff] flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <span>More results</span>
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <LiveAnnouncementBanner />
      </nav>

      {/* Mobile Drawer Panel */}
      <AnimatePresence>
        {isOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsOpen(false)}
              className="fixed inset-0 bg-black/80 backdrop-blur-md z-[60]"
            />

            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', damping: 28, stiffness: 280 }}
              className="fixed top-0 right-0 h-full max-h-screen w-full max-w-sm bg-[#060a14] border-l border-blue-500/20 z-[65] p-6 pt-24 pb-12 flex flex-col justify-between overflow-y-auto scrollbar-none shadow-2xl touch-pan-y"
            >
              <div className="space-y-6">
                {/* Account Profile Header */}
                <div className="border-b border-blue-500/20 pb-6">
                  {isLoggedIn ? (
                    <div className="flex items-center gap-4">
                      <div className="w-11 h-11 rounded-xl bg-gradient-to-r from-[#0066ff] to-[#00d2ff] flex items-center justify-center font-bold text-lg text-white shadow-lg">
                        {userEmail.charAt(0).toUpperCase()}
                      </div>
                      <div className="overflow-hidden">
                        <p className="text-sm font-semibold text-white truncate">{userEmail}</p>
                        <p className="text-[10px] text-[#00d2ff] font-bold uppercase tracking-widest mt-0.5 flex items-center gap-1">
                          {isAdmin ? (
                            <>
                              <ShieldAlert size={12} className="text-[#00d2ff]" />
                              Administrator
                            </>
                          ) : (
                            <>
                              <Sparkles size={12} className="text-[#00d2ff]" />
                              VIP Member
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <h3 className="text-base font-bold text-white tracking-wide">AnOvA</h3>
                      <p className="text-xs text-zinc-400 leading-relaxed">Stream 4K Movies, TV Shows, and Anime in electric cyan & cobalt blue luxury.</p>
                      <button
                        onClick={() => {
                          setIsOpen(false);
                          setShowLoginModal(true);
                        }}
                        className="w-full py-2.5 rounded-xl btn-primary text-white font-bold text-xs uppercase tracking-wider transition-all cursor-pointer shadow-lg"
                      >
                        Sign In / Register
                      </button>
                    </div>
                  )}
                </div>

                {/* Drawer Links */}
                <div className="space-y-1">
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-[#00d2ff]/80 px-3 mb-2">Categories</p>
                  {mainNavLinks.map((link) => {
                    const Icon = link.icon;
                    return (
                      <Link
                        key={link.path}
                        to={link.path}
                        onClick={() => setIsOpen(false)}
                        className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium text-zinc-300 hover:text-white hover:bg-[#0d1630] transition-colors"
                      >
                        <Icon size={16} className="text-[#00d2ff]" />
                        <span>{link.name}</span>
                      </Link>
                    );
                  })}

                  <div className="pt-4 border-t border-blue-500/20 space-y-1 mt-3">
                    <p className="text-[10px] font-semibold uppercase tracking-widest text-[#00d2ff]/80 px-3 mb-2">Navigation</p>
                    {links.map((link) => {
                      const Icon = link.icon;
                      const isActive = location.pathname === link.path;
                      return (
                        <Link
                          key={link.path}
                          to={link.path}
                          onClick={() => setIsOpen(false)}
                          className={cn(
                            "flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium transition-colors",
                            isActive 
                              ? "text-white bg-[#132046] border border-[#00d2ff]/40 shadow-[0_0_12px_rgba(0,210,255,0.3)]" 
                              : "text-zinc-300 hover:text-white hover:bg-[#0d1630]"
                          )}
                        >
                          <Icon size={16} className={isActive ? "text-[#00d2ff]" : "text-zinc-400"} />
                          <span>{link.name}</span>
                        </Link>
                      );
                    })}

                    {isAdmin && (
                      <Link
                        to="/admin"
                        onClick={() => setIsOpen(false)}
                        className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-medium text-[#00d2ff] bg-[#0d1630] border border-[#00d2ff]/40 transition-colors mt-2"
                      >
                        <ShieldAlert size={16} />
                        <span>Admin Panel</span>
                      </Link>
                    )}
                  </div>
                </div>

                {/* Telegram Community in Drawer */}
                <div className="pt-2">
                  <a
                    href="https://t.me/anovaanime"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl bg-[#0088cc]/15 hover:bg-[#0088cc]/25 border border-[#0088cc]/30 text-white font-medium text-xs transition-all cursor-pointer"
                  >
                    <svg className="w-4 h-4 fill-current text-[#00d2ff]" viewBox="0 0 24 24">
                      <path d="M12 0C5.37 0 0 5.37 0 12s5.37 12 12 12 12-5.37 12-12S18.63 0 12 0zm5.562 8.161c-.18 1.897-.962 6.502-1.359 8.627-.168.9-.5 1.201-.82 1.23-.697.064-1.226-.461-1.901-.903-1.056-.692-1.653-1.123-2.678-1.799-1.185-.781-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.831-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472z"/>
                    </svg>
                    <span>Join Telegram Community</span>
                  </a>
                </div>
              </div>

              {/* Sign Out Button */}
              {isLoggedIn && (
                <div className="pt-4 border-t border-blue-500/20">
                  <button
                    onClick={handleLogout}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-950/40 hover:bg-blue-900/50 text-blue-300 font-medium border border-blue-800/30 transition-colors text-xs cursor-pointer"
                  >
                    <LogOut size={15} />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Login Modal */}
      <AnimatePresence>
        {showLoginModal && (
          <div className="fixed inset-0 z-55 flex items-center justify-center px-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowLoginModal(false)}
              className="absolute inset-0 bg-black/85 backdrop-blur-md"
            />

            <motion.div
              initial={{ scale: 0.98, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.98, opacity: 0 }}
              className="relative w-full max-w-md bg-[#060a14] border border-blue-500/30 p-7 rounded-2xl shadow-2xl overflow-hidden"
            >
              <div className="flex justify-between items-center mb-5">
                <div>
                  <h2 className="text-xl font-bold text-white tracking-tight">
                    {authMode === 'signup'
                      ? 'Create AnOvA Account'
                      : authMode === 'reset'
                      ? 'Reset Password'
                      : 'AnOvA Sign In'}
                  </h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {isFirebaseAuthConfigured
                      ? 'Secured by Firebase Authentication'
                      : 'Legacy preview sign-in (Firebase API Key pending)'}
                  </p>
                </div>
                <button
                  onClick={() => setShowLoginModal(false)}
                  className="p-2 text-zinc-400 hover:text-white rounded-xl hover:bg-[#0d1630] transition-colors cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              {!isFirebaseAuthConfigured && (
                <div className="mb-4 rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 text-[11px] text-amber-200 leading-relaxed">
                  Preview sign-in mode is active. Firebase Authentication and Super Admin VPS controls remain safely paused until credentials are added later.
                </div>
              )}

              {authError && (
                <div className="mb-4 rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
                  {authError}
                </div>
              )}

              {authNotice && (
                <div className="mb-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 text-xs text-emerald-300">
                  {authNotice}
                </div>
              )}

              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 uppercase tracking-wider mb-2">Email Address</label>
                  <input
                    type="email"
                    required
                    placeholder="you@example.com"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    className="w-full bg-[#0d1630] border border-blue-500/20 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-[#00d2ff] transition-colors placeholder:text-zinc-600"
                  />
                </div>

                {authMode !== 'reset' && (
                  <div>
                    <label className="block text-xs font-medium text-zinc-300 uppercase tracking-wider mb-2">Password</label>
                    <input
                      type="password"
                      required
                      minLength={isFirebaseAuthConfigured && authMode === 'signup' ? 6 : undefined}
                      placeholder="••••••••"
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      className="w-full bg-[#0d1630] border border-blue-500/20 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-[#00d2ff] transition-colors placeholder:text-zinc-600"
                    />
                  </div>
                )}

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={authSubmitting}
                    className="w-full py-3 rounded-xl btn-primary text-white font-semibold text-xs uppercase tracking-widest transition-all cursor-pointer shadow-lg disabled:opacity-60 flex items-center justify-center gap-2"
                  >
                    {authSubmitting && <Loader2 size={14} className="animate-spin" />}
                    <span>
                      {authMode === 'signup'
                        ? 'Create Account'
                        : authMode === 'reset'
                        ? 'Send Reset Link'
                        : 'Sign In'}
                    </span>
                  </button>
                </div>

                {isFirebaseAuthConfigured && (
                  <div className="flex items-center justify-between pt-2 text-[11px] text-zinc-400">
                    {authMode === 'signin' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setAuthError(null);
                            setAuthNotice(null);
                            setAuthMode('signup');
                          }}
                          className="hover:text-[#00d2ff] transition-colors cursor-pointer"
                        >
                          Create an account
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAuthError(null);
                            setAuthNotice(null);
                            setAuthMode('reset');
                          }}
                          className="hover:text-[#00d2ff] transition-colors cursor-pointer"
                        >
                          Forgot password?
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setAuthError(null);
                          setAuthNotice(null);
                          setAuthMode('signin');
                        }}
                        className="hover:text-[#00d2ff] transition-colors cursor-pointer"
                      >
                        Back to Sign In
                      </button>
                    )}
                  </div>
                )}
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
