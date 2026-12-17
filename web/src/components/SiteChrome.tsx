import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Bell,
  ChevronRight,
  Compass,
  Ellipsis,
  Flame,
  Keyboard,
  LogIn,
  LogOut,
  Megaphone,
  PanelLeft,
  PanelTop,
  Search,
  Settings,
  X,
} from 'lucide-react';
import {
  formatMediaFormat,
  getDisplayTitle,
  getStatusDotColor,
  quickSearchAnime,
  slugifyTitle,
} from '../api/anilist';
import { useApp } from '../context/AppContext';
import type { AniListAnime, ThemeMode } from '../types/anime';
import {
  CalendarMediaIcon,
  CommunityIcon,
  DiscoverIcon,
  DubIcon,
  HistoryIcon,
  HomeIcon,
  KaizokuCatIcon,
  KaizokuWordmark,
  ProfileIcon,
  SubIcon,
} from './kaizokuIcons';
import { SlidingPill } from './ui/SlidingPill';
import { isNativeWebView, onNativeEvent, postNative } from '../lib/nativeBridge';

function HeaderProfileAvatar({
  user,
  anilistUser,
  sizeClass = 'size-7',
  signedOutFallback = 'cat',
}: {
  user: { username: string; avatarColor: string; avatarUrl?: string | null } | null;
  anilistUser: { name: string; avatar?: { large?: string; medium?: string } } | null;
  sizeClass?: string;
  signedOutFallback?: 'cat' | 'login';
}) {
  const [imgError, setImgError] = useState(false);
  const rawAvatar = user?.avatarUrl || anilistUser?.avatar?.medium || null;
  const displayName = user?.username || anilistUser?.name || null;

  useEffect(() => {
    setImgError(false);
  }, [rawAvatar]);

  if (rawAvatar && !imgError) {
    return (
      <img
        src={rawAvatar}
        alt={displayName || 'Profile'}
        onError={() => setImgError(true)}
        className={`${sizeClass} rounded-full object-cover`}
      />
    );
  }
  if (displayName) {
    return (
      <span
        className={`grid ${sizeClass} place-items-center rounded-full text-[0.7rem] font-bold text-black`}
        style={{ backgroundColor: user?.avatarColor || '#02a9ff' }}
      >
        {displayName[0]?.toUpperCase()}
      </span>
    );
  }
  if (signedOutFallback === 'login') {
    return <LogIn className="size-[1.125rem]" />;
  }
  return <KaizokuCatIcon className="size-[1.125rem]" />;
}

export function SiteHeader() {
  const {
    settings,
    updateSettings,
    user,
    anilistUser,
    logoutDemo,
    openSettings,
    openAuth,
    mobileSearchOpen,
    setMobileSearchOpen,
  } = useApp();
  const location = useLocation();
  const navigate = useNavigate();

  const [compact, setCompact] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [mobileBrowseOpen, setMobileBrowseOpen] = useState(false);
  const [mobileBrowseClosing, setMobileBrowseClosing] = useState(false);
  const mobileBrowseHoldRef = useRef(false);
  const mobileBrowseTimerRef = useRef<number | null>(null);
  const mobileBrowseFadeRef = useRef<number | null>(null);

  const clearMobileBrowseTimers = () => {
    if (mobileBrowseTimerRef.current !== null) {
      window.clearTimeout(mobileBrowseTimerRef.current);
      mobileBrowseTimerRef.current = null;
    }
    if (mobileBrowseFadeRef.current !== null) {
      window.clearTimeout(mobileBrowseFadeRef.current);
      mobileBrowseFadeRef.current = null;
    }
  };

  const closeMobileBrowse = (delayMs = 0) => {
    clearMobileBrowseTimers();
    if (delayMs <= 0) {
      mobileBrowseHoldRef.current = false;
      setMobileBrowseClosing(false);
      setMobileBrowseOpen(false);
      return;
    }
    mobileBrowseTimerRef.current = window.setTimeout(() => {
      mobileBrowseTimerRef.current = null;
      setMobileBrowseClosing(true);
      mobileBrowseFadeRef.current = window.setTimeout(() => {
        mobileBrowseFadeRef.current = null;
        mobileBrowseHoldRef.current = false;
        setMobileBrowseClosing(false);
        setMobileBrowseOpen(false);
      }, 150);
    }, delayMs);
  };

  useEffect(() => () => clearMobileBrowseTimers(), []);
  const [mobileCompactBar, setMobileCompactBar] = useState(false);

  // Morphing mobile account -> settings popover
  const [accountOpen, setAccountOpen] = useState(false);

  useEffect(() => {
    if (isNativeWebView()) return;
    if (accountOpen) document.documentElement.setAttribute('data-account-open', 'true');
    else document.documentElement.removeAttribute('data-account-open');
    return () => document.documentElement.removeAttribute('data-account-open');
  }, [accountOpen]);
  const [accountView, setAccountView] = useState<'menu' | 'settings' | 'detail'>('menu');
  const [detailSection, setDetailSection] = useState<'appearance' | 'browsing' | 'watching'>('appearance');

  // Search state
  const [query, setQuery] = useState('');
  const [resultsOpen, setResultsOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<AniListAnime[]>([]);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const browseRef = useRef<HTMLDivElement | null>(null);
  const mobileBrowseRef = useRef<HTMLDivElement | null>(null);
  const accountRef = useRef<HTMLDivElement | null>(null);

  const isSideNav = settings.navPosition === 'side';
  const isBrowseRoute =
    location.pathname.startsWith('/trending') ||
    location.pathname.startsWith('/discover') ||
    location.pathname.startsWith('/schedule');

  // Compact desktop header & mobile bottom bar collapse on scroll down
  useEffect(() => {
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      setCompact(y > 36);
      if (y > 90 && y > lastY + 8) {
        setMobileCompactBar(true);
      } else if (y < lastY - 8 || y < 50) {
        setMobileCompactBar(false);
      }
      lastY = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Respond to native overlay watch header taps & frosted profile flyout actions
  useEffect(() => {
    const unsubSearch = onNativeEvent('HEADER_OPEN_SEARCH', () => {
      setAccountOpen(false);
      setAccountView('menu');
      setMobileSearchOpen(true);
    });
    const unsubAccount = onNativeEvent('HEADER_OPEN_ACCOUNT', () => {
      setMobileSearchOpen(false);
      if (isNativeWebView()) {
        postNative('HEADER_OPEN_ACCOUNT');
        return;
      }
      setAccountView('menu');
      setAccountOpen(true);
    });
    const unsubRoute = onNativeEvent<string>('HEADER_OPEN_ROUTE', (path) => {
      setAccountOpen(false);
      setMobileSearchOpen(false);
      if (path) navigate(path);
    });
    const unsubSettings = onNativeEvent<any>('HEADER_OPEN_SETTINGS', (tab) => {
      setAccountOpen(false);
      openSettings(tab || 'appearance');
    });
    const unsubAuth = onNativeEvent<any>('HEADER_OPEN_AUTH', (tab) => {
      setAccountOpen(false);
      openAuth(tab || 'signin');
    });
    const unsubSignOut = onNativeEvent('HEADER_SIGN_OUT', () => {
      setAccountOpen(false);
      logoutDemo();
    });
    return () => {
      unsubSearch();
      unsubAccount();
      unsubRoute();
      unsubSettings();
      unsubAuth();
      unsubSignOut();
    };
  }, [logoutDemo, navigate, openAuth, openSettings, setMobileSearchOpen]);

  // Close popovers on route change
  useEffect(() => {
    setBrowseOpen(false);
    if (mobileBrowseHoldRef.current) {
      mobileBrowseHoldRef.current = false;
      closeMobileBrowse(260);
    } else {
      closeMobileBrowse(0);
    }
    setAccountOpen(false);
    setAccountView('menu');
    setResultsOpen(false);
    setMobileSearchOpen(false);
    if (!location.pathname.startsWith('/watch')) {
      document.documentElement.removeAttribute('data-native-watch-header');
    }
  }, [location.pathname, location.search, setMobileSearchOpen]);

  // Global keyboard shortcuts matching kaizoku.cx Settings > Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if (e.key === 'Escape') {
        setBrowseOpen(false);
        setMobileBrowseOpen(false);
        setAccountOpen(false);
        setResultsOpen(false);
        setMobileSearchOpen(false);
        return;
      }

      if (inInput) return;

      if (e.key === '/') {
        e.preventDefault();
        if (window.innerWidth < 900) {
          setMobileSearchOpen(true);
        } else {
          searchInputRef.current?.focus();
          if (query.trim()) setResultsOpen(true);
        }
      } else if (e.shiftKey && e.key === '?') {
        e.preventDefault();
        openSettings('shortcuts');
      } else if ((e.shiftKey || e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        openSettings('appearance');
      } else if (e.shiftKey && (e.key === 'M' || e.key === 'm')) {
        e.preventDefault();
        updateSettings(
          { navPosition: settings.navPosition === 'top' ? 'side' : 'top' },
          { viewTransition: true }
        );
      } else if (e.shiftKey && (e.key === 'D' || e.key === 'd')) {
        e.preventDefault();
        const order: ThemeMode[] = ['black', 'dark', 'light'];
        const next = order[(order.indexOf(settings.theme) + 1) % order.length];
        updateSettings({ theme: next }, { viewTransition: true });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openSettings, query, setMobileSearchOpen, settings.navPosition, settings.theme, updateSettings]);

  // Outside click handlers
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (browseOpen && !browseRef.current?.contains(t)) setBrowseOpen(false);
      if (mobileBrowseOpen && !mobileBrowseRef.current?.contains(t)) {
        setMobileBrowseOpen(false);
      }
      if (accountOpen && !accountRef.current?.contains(t)) {
        setAccountOpen(false);
        setAccountView('menu');
      }
      if (resultsOpen && !searchBoxRef.current?.contains(t)) setResultsOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [accountOpen, browseOpen, mobileBrowseOpen, resultsOpen]);

  // Debounced quick search
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const items = await quickSearchAnime(trimmed, settings.adultContent);
        if (!cancelled) setResults(items);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, settings.adultContent]);

  useEffect(() => {
    if (!mobileSearchOpen) return;
    const timer = window.setTimeout(() => {
      try {
        mobileSearchInputRef.current?.focus({ preventScroll: true });
      } catch {
        mobileSearchInputRef.current?.focus();
      }
    }, 80);
    return () => window.clearTimeout(timer);
  }, [mobileSearchOpen]);

  const submitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    setResultsOpen(false);
    setMobileSearchOpen(false);
    navigate(trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : '/search');
  };

  const toggleNavMode = () => {
    updateSettings(
      { navPosition: isSideNav ? 'top' : 'side' },
      { viewTransition: true }
    );
  };

  return (
    <>
      {/* ============================================================
          DESKTOP NAVIGATION (>=900px) — Floating Top Pill or Side Rail
         ============================================================ */}
      <header
        className={`site-chrome hidden min-[900px]:flex fixed z-40 pointer-events-none transition-all duration-300 ${compact ? 'compact' : ''
          } ${isSideNav
            ? 'inset-x-0 top-[var(--tv-nav-top)] items-start justify-center px-[var(--tv-gutter)]'
            : 'inset-x-0 top-[var(--tv-nav-top)] items-center justify-between gap-3 px-[var(--tv-gutter)]'
          }`}
      >
        {isSideNav ? (
          /* Vertical Left Rail (data-desktop-navigation="side") */
          <aside
            aria-label="Primary side navigation"
            className="pointer-events-auto fixed left-[0.875rem] top-[var(--tv-nav-top)] z-40 flex w-[3.25rem] flex-col items-center gap-1.5 rounded-[28px] p-1.5 tv-glass tv-nav-glass"
          >
            <Link
              to="/"
              aria-label="kaizoku home"
              title="kaizoku home"
              className="tv-control grid size-10 place-items-center rounded-full hover:bg-accent/70"
            >
              <KaizokuCatIcon className="size-6" />
            </Link>

            <div className="h-px w-6 bg-border" />

            <SlidingPill
              className="flex flex-col items-center gap-1"
              style={
                {
                  '--pill-fill': 'var(--tv-nav-selected)',
                  '--primary-foreground': 'var(--tv-nav-selected-text)',
                } as React.CSSProperties
              }
            >
              <NavLink
                to="/"
                end
                aria-label="Home"
                title="Home"
                className={({ isActive }) =>
                  `tv-control relative z-1 grid size-10 place-items-center rounded-full ${isActive
                    ? 'text-[var(--tv-nav-selected-text)]'
                    : 'text-muted-foreground hover:text-foreground'
                  }`
                }
              >
                <HomeIcon className="size-5" />
              </NavLink>
              <NavLink
                to="/trending"
                aria-label="Trending"
                title="Trending"
                className={({ isActive }) =>
                  `tv-control relative z-1 grid size-10 place-items-center rounded-full ${isActive
                    ? 'text-[var(--tv-nav-selected-text)]'
                    : 'text-muted-foreground hover:text-foreground'
                  }`
                }
              >
                <Flame className="size-5" />
              </NavLink>
              <NavLink
                to="/discover"
                aria-label="Discover"
                title="Discover"
                className={({ isActive }) =>
                  `tv-control relative z-1 grid size-10 place-items-center rounded-full ${isActive
                    ? 'text-[var(--tv-nav-selected-text)]'
                    : 'text-muted-foreground hover:text-foreground'
                  }`
                }
              >
                <Compass className="size-5" />
              </NavLink>
              <NavLink
                to="/schedule"
                aria-label="Schedule"
                title="Schedule"
                className={({ isActive }) =>
                  `tv-control relative z-1 grid size-10 place-items-center rounded-full ${isActive
                    ? 'text-[var(--tv-nav-selected-text)]'
                    : 'text-muted-foreground hover:text-foreground'
                  }`
                }
              >
                <CalendarMediaIcon className="size-5" />
              </NavLink>
              <NavLink
                to="/community"
                aria-label="Community"
                title="Community"
                className={({ isActive }) =>
                  `tv-control relative z-1 grid size-10 place-items-center rounded-full ${isActive
                    ? 'text-[var(--tv-nav-selected-text)]'
                    : 'text-muted-foreground hover:text-foreground'
                  }`
                }
              >
                <CommunityIcon className="size-5" />
              </NavLink>
              <NavLink
                to="/history"
                aria-label="History"
                title="History"
                className={({ isActive }) =>
                  `tv-control relative z-1 grid size-10 place-items-center rounded-full ${isActive
                    ? 'text-[var(--tv-nav-selected-text)]'
                    : 'text-muted-foreground hover:text-foreground'
                  }`
                }
              >
                <HistoryIcon className="size-5" />
              </NavLink>
              <NavLink
                to="/profile"
                aria-label="Profile"
                title="Profile"
                className={({ isActive }) =>
                  `tv-control relative z-1 grid size-10 place-items-center rounded-full ${isActive
                    ? 'text-[var(--tv-nav-selected-text)]'
                    : 'text-muted-foreground hover:text-foreground'
                  }`
                }
              >
                <ProfileIcon className="size-5" />
              </NavLink>
            </SlidingPill>

            <div className="h-px w-6 bg-border" />

            <button
              type="button"
              onClick={toggleNavMode}
              title="Move navigation to the top (Shift+M)"
              aria-label="Move navigation to the top"
              className="tv-control grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-accent/70 hover:text-foreground cursor-pointer"
            >
              <PanelTop className="size-[1.125rem]" />
            </button>
            <button
              type="button"
              onClick={() => openSettings('appearance')}
              title="Settings (Shift+,)"
              aria-label="Settings"
              className="tv-control grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-accent/70 hover:text-foreground cursor-pointer"
            >
              <Settings className="size-[1.125rem]" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (isNativeWebView()) {
                  postNative('HEADER_TOGGLE_ACCOUNT');
                  return;
                }
                if (user || anilistUser) navigate('/profile');
                else openAuth('signin');
              }}
              title={user || anilistUser ? `${user?.username || anilistUser?.name}` : 'Login'}
              aria-label={user || anilistUser ? 'Account profile' : 'Login'}
              className="tv-control grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-accent/70 hover:text-foreground cursor-pointer overflow-hidden"
            >
              <HeaderProfileAvatar
                user={user}
                anilistUser={anilistUser}
                sizeClass="size-7"
                signedOutFallback="login"
              />
            </button>
          </aside>
        ) : (
          /* Horizontal Floating Top Nav Pill */
          <div className="desktop-rail pointer-events-auto flex h-[var(--tv-nav-height)] items-center gap-1.5 rounded-full px-2 tv-glass tv-nav-glass">
            <Link
              to="/"
              aria-label="kaizoku home"
              title="kaizoku home"
              className="tv-control flex h-[var(--tv-nav-control)] items-center rounded-full px-2.5 hover:bg-accent/50"
            >
              <KaizokuWordmark showTv />
            </Link>

            <div className="h-5 w-px bg-border mx-0.5" />

            <div ref={browseRef} className="relative flex items-center">
              <SlidingPill
                className="flex items-center gap-1"
                style={
                  {
                    '--pill-fill': 'var(--tv-nav-selected)',
                    '--primary-foreground': 'var(--tv-nav-selected-text)',
                  } as React.CSSProperties
                }
              >
                <NavLink
                  to="/"
                  end
                  aria-label="Home"
                  className={({ isActive }) =>
                    `tv-control relative z-1 flex h-[var(--tv-nav-control)] items-center gap-2 rounded-full px-3.5 text-sm font-semibold ${isActive
                      ? 'text-[var(--tv-nav-selected-text)]'
                      : 'text-muted-foreground hover:text-foreground'
                    }`
                  }
                >
                  <HomeIcon className="size-[1.125rem] shrink-0" />
                  <span className={compact ? 'hidden xl:inline' : ''}>Home</span>
                </NavLink>

                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={browseOpen}
                  aria-current={isBrowseRoute ? 'page' : undefined}
                  onClick={() => setBrowseOpen((v) => !v)}
                  className={`tv-control relative z-1 flex h-[var(--tv-nav-control)] items-center gap-2 rounded-full px-3.5 text-sm font-semibold cursor-pointer ${isBrowseRoute
                    ? 'text-[var(--tv-nav-selected-text)]'
                    : 'text-muted-foreground hover:text-foreground'
                    }`}
                >
                  <DiscoverIcon className="size-[1.125rem] shrink-0" />
                  <span className={compact ? 'hidden xl:inline' : ''}>Browse</span>
                </button>

                <NavLink
                  to="/community"
                  aria-label="Community"
                  className={({ isActive }) =>
                    `tv-control relative z-1 flex h-[var(--tv-nav-control)] items-center gap-2 rounded-full px-3.5 text-sm font-semibold ${isActive
                      ? 'text-[var(--tv-nav-selected-text)]'
                      : 'text-muted-foreground hover:text-foreground'
                    }`
                  }
                >
                  <CommunityIcon className="size-[1.125rem] shrink-0" />
                  <span className={compact ? 'hidden xl:inline' : ''}>Community</span>
                </NavLink>

                <NavLink
                  to="/history"
                  aria-label="History"
                  className={({ isActive }) =>
                    `tv-control relative z-1 flex h-[var(--tv-nav-control)] items-center gap-2 rounded-full px-3.5 text-sm font-semibold ${isActive
                      ? 'text-[var(--tv-nav-selected-text)]'
                      : 'text-muted-foreground hover:text-foreground'
                    }`
                  }
                >
                  <HistoryIcon className="size-[1.125rem] shrink-0" />
                  <span className={compact ? 'hidden xl:inline' : ''}>History</span>
                </NavLink>

                <NavLink
                  to="/profile"
                  aria-label="Profile"
                  className={({ isActive }) =>
                    `tv-control relative z-1 flex h-[var(--tv-nav-control)] items-center gap-2 rounded-full px-3.5 text-sm font-semibold ${isActive
                      ? 'text-[var(--tv-nav-selected-text)]'
                      : 'text-muted-foreground hover:text-foreground'
                    }`
                  }
                >
                  <ProfileIcon className="size-[1.125rem] shrink-0" />
                  <span className={compact ? 'hidden xl:inline' : ''}>Profile</span>
                </NavLink>
              </SlidingPill>

              {/* Browse Popover (180px Glass Card with SlidingPill) */}
              {browseOpen && (
                <div
                  role="dialog"
                  aria-label="Browse categories"
                  data-state="open"
                  className="browse-popover tv-popover tv-glass absolute left-16 top-[calc(100%+0.625rem)] z-50 w-[184px] rounded-[var(--tv-radius-panel)] p-2"
                >
                  <SlidingPill className="flex flex-col gap-1">
                    <NavLink
                      to="/trending"
                      className={({ isActive }) =>
                        `relative z-1 flex items-center gap-2.5 rounded-full px-3 py-2 text-sm font-semibold transition-colors ${isActive
                          ? 'text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                        }`
                      }
                    >
                      <Flame className="size-4 shrink-0" />
                      <span>Trending</span>
                    </NavLink>
                    <NavLink
                      to="/discover"
                      className={({ isActive }) =>
                        `relative z-1 flex items-center gap-2.5 rounded-full px-3 py-2 text-sm font-semibold transition-colors ${isActive
                          ? 'text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                        }`
                      }
                    >
                      <Compass className="size-4 shrink-0" />
                      <span>Discover</span>
                    </NavLink>
                    <NavLink
                      to="/schedule"
                      className={({ isActive }) =>
                        `relative z-1 flex items-center gap-2.5 rounded-full px-3 py-2 text-sm font-semibold transition-colors ${isActive
                          ? 'text-primary-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                        }`
                      }
                    >
                      <CalendarMediaIcon className="size-4 shrink-0" />
                      <span>Schedule</span>
                    </NavLink>
                  </SlidingPill>
                </div>
              )}
            </div>

            <div className="h-5 w-px bg-border mx-0.5" />

            <button
              type="button"
              onClick={toggleNavMode}
              aria-label="Move navigation to the side"
              title="Move navigation to the side (Shift+M)"
              className="tv-control grid size-[var(--tv-nav-control)] place-items-center rounded-full text-muted-foreground hover:bg-accent/70 hover:text-foreground cursor-pointer"
            >
              <PanelLeft className="size-[1.125rem]" />
            </button>

            <button
              type="button"
              onClick={() => openSettings('appearance')}
              aria-label="Settings"
              title="Settings (Shift+,)"
              className="tv-control grid size-[var(--tv-nav-control)] place-items-center rounded-full text-muted-foreground hover:bg-accent/70 hover:text-foreground cursor-pointer"
            >
              <Settings className="size-[1.125rem]" />
            </button>

            <button
              type="button"
              onClick={() => {
                if (isNativeWebView()) {
                  postNative('HEADER_TOGGLE_ACCOUNT');
                  return;
                }
                if (user || anilistUser) navigate('/profile');
                else openAuth('signin');
              }}
              aria-label={user || anilistUser ? 'Account profile' : 'Login'}
              title={user || anilistUser ? `Signed in as ${user?.username || anilistUser?.name}` : 'Login'}
              className="tv-control grid size-[var(--tv-nav-control)] place-items-center rounded-full text-muted-foreground hover:bg-accent/70 hover:text-foreground cursor-pointer overflow-hidden"
            >
              <HeaderProfileAvatar
                user={user}
                anilistUser={anilistUser}
                sizeClass="size-7"
                signedOutFallback="login"
              />
            </button>
          </div>
        )}

        {/* Desktop Search Pill + Live Results Popover */}
        <div
          ref={searchBoxRef}
          className={`header-bar pointer-events-auto relative ${isSideNav ? 'w-[min(27rem,42vw)]' : 'w-[clamp(11rem,18vw,23rem)]'
            }`}
        >
          <form
            onSubmit={submitSearch}
            className="flex h-[var(--tv-nav-height)] items-center gap-1.5 rounded-full px-3 tv-glass tv-nav-glass"
          >
            <input
              ref={searchInputRef}
              type="search"
              value={query}
              onFocus={() => {
                if (query.trim().length >= 2) setResultsOpen(true);
              }}
              onChange={(e) => {
                setQuery(e.target.value);
                setResultsOpen(e.target.value.trim().length >= 2);
              }}
              placeholder="Search anime..."
              aria-label="Search anime"
              className="h-full min-w-0 flex-1 bg-transparent pl-1.5 text-sm text-foreground placeholder:text-muted-foreground outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setResults([]);
                  setResultsOpen(false);
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="tv-control grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent/80 hover:text-foreground cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            ) : (
              <kbd className="hidden xl:inline-flex h-5 items-center rounded border border-border px-1.5 font-mono text-[0.625rem] text-muted-foreground">
                /
              </kbd>
            )}
            <button
              type="submit"
              aria-label="Submit search"
              className="tv-control grid size-[var(--tv-nav-control)] shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent/80 hover:text-foreground cursor-pointer"
            >
              <Search className="size-4" />
            </button>
          </form>

          {resultsOpen && (
            <div
              data-state="open"
              className="header-results tv-popover tv-glass absolute right-0 top-[calc(100%+0.625rem)] z-50 w-[352px] max-w-[calc(100vw-2rem)] rounded-[var(--tv-radius-card)] p-2"
            >
              {searching ? (
                <div className="space-y-2 p-1">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="flex items-center gap-3 p-1.5">
                      <div className="skeleton h-14 w-10 shrink-0 rounded-lg" />
                      <div className="flex-1 space-y-2">
                        <div className="skeleton h-3.5 w-3/4 rounded" />
                        <div className="skeleton h-3 w-1/2 rounded" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : results.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                  No matching anime found for "{query.trim()}"
                </p>
              ) : (
                <div className="flex flex-col gap-1">
                  {results.map((item) => {
                    const title = getDisplayTitle(item, settings.titleLanguage);
                    const slug = slugifyTitle(item.title.romaji || title);
                    return (
                      <Link
                        key={item.id}
                        to={`/info/${item.id}/${slug}`}
                        onClick={() => setResultsOpen(false)}
                        className="tv-control flex items-center gap-3 rounded-xl p-1.5 hover:bg-accent/65 transition-colors"
                      >
                        <img
                          src={item.coverImage.medium || item.coverImage.large || ''}
                          alt={title}
                          className="h-14 w-10 shrink-0 rounded-lg object-cover bg-muted"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="size-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: getStatusDotColor(item.status) }}
                            />
                            <p className="truncate text-[0.8125rem] font-semibold text-foreground">
                              {title}
                            </p>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-muted-foreground tabular-nums">
                            {item.format && <span>{formatMediaFormat(item.format)}</span>}
                            {item.seasonYear && <span>· {item.seasonYear}</span>}
                            {item.subCount ? (
                              <span className="inline-flex items-center gap-0.5 text-foreground/85">
                                <SubIcon className="size-2.5" /> {item.subCount}
                              </span>
                            ) : null}
                            {item.dubCount ? (
                              <span className="inline-flex items-center gap-0.5 text-foreground/85">
                                <DubIcon className="size-2.5" /> {item.dubCount}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </Link>
                    );
                  })}
                  <Link
                    to={`/search?q=${encodeURIComponent(query.trim())}`}
                    onClick={() => setResultsOpen(false)}
                    className="mt-1 flex items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-foreground bg-accent/55 hover:bg-accent transition-colors"
                  >
                    <span className="truncate">See all results for "{query.trim()}"</span>
                    <ChevronRight className="size-3.5 shrink-0" />
                  </Link>
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {/* ============================================================
          MOBILE TOP HEADER (<900px) — Transparent Floating Controls
         ============================================================ */}
      <header className="mobile-top-header min-[900px]:hidden fixed inset-x-0 top-[calc(0.5rem+max(var(--tv-safe-top,0px),env(safe-area-inset-top,0px)))] z-40 flex items-center justify-between px-[var(--tv-gutter)] pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-2">
          {location.pathname !== '/' && (
            <button
              type="button"
              aria-label="Go back"
              onClick={() => {
                if (isNativeWebView()) postNative('HEADER_CLOSE_ACCOUNT');
                navigate(-1);
              }}
              className="tv-control tv-glass tv-nav-glass tv-compact-glass grid size-[calc(var(--tv-mobile-nav-control)+0.5rem+2px)] place-items-center rounded-full cursor-pointer touch-manipulation"
            >
              <ArrowLeft className="size-[1.125rem]" />
            </button>
          )}
          <Link
            to="/"
            aria-label="Kaizoku home"
            className="tv-control px-1 py-1 touch-manipulation"
          >
            <KaizokuWordmark showTv />
          </Link>
        </div>

        <div ref={accountRef} className="pointer-events-auto relative flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Open search"
            onClick={() => {
              if (isNativeWebView()) postNative('HEADER_CLOSE_ACCOUNT');
              setMobileSearchOpen(true);
            }}
            className="tv-control tv-glass tv-nav-glass tv-compact-glass grid size-[calc(var(--tv-mobile-nav-control)+0.5rem+2px)] place-items-center rounded-full cursor-pointer touch-manipulation"
          >
            <Search className="size-[1.125rem]" />
          </button>

          <button
            type="button"
            aria-label="Account menu"
            aria-expanded={!isNativeWebView() ? accountOpen : undefined}
            onClick={() => {
              if (isNativeWebView()) {
                postNative('HEADER_TOGGLE_ACCOUNT');
                return;
              }
              setAccountOpen((v) => !v);
              setAccountView('menu');
            }}
            className="tv-control tv-glass tv-nav-glass tv-compact-glass grid size-[calc(var(--tv-mobile-nav-control)+0.5rem+2px)] place-items-center rounded-full cursor-pointer overflow-hidden touch-manipulation"
          >
            <HeaderProfileAvatar
              user={user}
              anilistUser={anilistUser}
              sizeClass="size-7"
              signedOutFallback="cat"
            />
          </button>

          {/* Morphing Account -> Settings -> Detail Popover (browser preview only; native uses UnifiedProfileMenu) */}
          {!isNativeWebView() && accountOpen && (
            <div
              role="dialog"
              aria-label="Account menu"
              data-state="open"
              data-account-view={accountView}
              className="mobile-icon-flyout tv-popover tv-glass absolute right-0 top-[calc(100%+0.5rem)] z-50 overflow-hidden rounded-[var(--tv-radius-dialog)] transition-[width,max-height] duration-250 ease-out"
              style={
                {
                  '--flyout-mask': 'circle(0% at 92% 4%)',
                  width:
                    accountView === 'menu'
                      ? '216px'
                      : 'min(calc(100vw - 1.5rem), 362px)',
                  maxHeight: accountView === 'menu' ? '260px' : '576px',
                } as React.CSSProperties
              }
            >
              {accountView === 'menu' && (
                <div className="p-2 flex flex-col gap-1">
                  <Link
                    to="/profile"
                    className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold hover:bg-accent/70"
                  >
                    <ProfileIcon className="size-4" />
                    <span>Profile</span>
                  </Link>
                  <Link
                    to="/history"
                    className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold hover:bg-accent/70"
                  >
                    <HistoryIcon className="size-4" />
                    <span>History</span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => setAccountView('settings')}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-semibold hover:bg-accent/70 cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Settings className="size-4" />
                      <span>Settings</span>
                    </span>
                    <ChevronRight className="size-4 text-muted-foreground" />
                  </button>
                  <div className="my-0.5 h-px bg-border" />
                  {user ? (
                    <button
                      type="button"
                      onClick={() => {
                        logoutDemo();
                        setAccountOpen(false);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-destructive hover:bg-destructive/10 cursor-pointer"
                    >
                      <LogOut className="size-4" />
                      <span>Sign out ({user.username})</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setAccountOpen(false);
                        openAuth('signin');
                      }}
                      className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold hover:bg-accent/70 cursor-pointer"
                    >
                      <LogIn className="size-4" />
                      <span>Sign in</span>
                    </button>
                  )}
                </div>
              )}

              {accountView === 'settings' && (
                <div className="p-3 space-y-2">
                  <div className="flex items-center justify-between pb-1 border-b border-border">
                    <button
                      type="button"
                      onClick={() => setAccountView('menu')}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <ArrowLeft className="size-3.5" />
                      <span>Back</span>
                    </button>
                    <span className="text-xs font-mono text-muted-foreground">v1.5.1</span>
                  </div>
                  <div className="flex flex-col gap-1">
                    {(
                      [
                        ['appearance', 'Appearance & Glass'],
                        ['browsing', 'Browsing & Spoilers'],
                        ['watching', 'Playback & Audio'],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setDetailSection(id);
                          setAccountView('detail');
                        }}
                        className="flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-semibold hover:bg-accent/70 cursor-pointer"
                      >
                        <span>{label}</span>
                        <ChevronRight className="size-4 text-muted-foreground" />
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setAccountOpen(false);
                        openSettings('appearance');
                      }}
                      className="mt-1 rounded-xl bg-accent/60 px-3 py-2 text-xs font-semibold text-center hover:bg-accent cursor-pointer"
                    >
                      Open full settings modal
                    </button>
                  </div>
                </div>
              )}

              {accountView === 'detail' && (
                <div
                  className="p-3.5 space-y-3"
                  style={{ animation: 'settings-detail-in 0.2s var(--motion-ease)' }}
                >
                  <div className="flex items-center justify-between pb-1.5 border-b border-border">
                    <button
                      type="button"
                      onClick={() => setAccountView('settings')}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <ArrowLeft className="size-3.5" />
                      <span>Settings</span>
                    </button>
                    <span className="text-xs font-semibold capitalize">{detailSection}</span>
                  </div>

                  {detailSection === 'appearance' && (
                    <div className="space-y-3 text-xs">
                      <div>
                        <p className="mb-1.5 font-semibold text-muted-foreground">Mode</p>
                        <div className="grid grid-cols-4 gap-1">
                          {(['black', 'dark', 'light', 'system'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => updateSettings({ theme: m }, { viewTransition: true })}
                              className={`rounded-lg py-1.5 font-semibold capitalize cursor-pointer ${settings.theme === m
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-secondary text-muted-foreground'
                                }`}
                            >
                              {m}
                            </button>
                          ))}
                        </div>
                      </div>
                      <label className="flex items-center justify-between py-1">
                        <span className="font-semibold">Full Glass</span>
                        <input
                          type="checkbox"
                          checked={settings.fullGlass}
                          onChange={(e) => updateSettings({ fullGlass: e.target.checked })}
                          className="accent-primary size-4"
                        />
                      </label>
                      <label className="flex items-center justify-between py-1">
                        <span className="font-semibold">Artwork backdrop</span>
                        <input
                          type="checkbox"
                          checked={settings.artworkBackdrop}
                          onChange={(e) =>
                            updateSettings({ artworkBackdrop: e.target.checked })
                          }
                          className="accent-primary size-4"
                        />
                      </label>
                    </div>
                  )}

                  {detailSection === 'browsing' && (
                    <div className="space-y-3 text-xs">
                      <div>
                        <p className="mb-1.5 font-semibold text-muted-foreground">
                          Title language
                        </p>
                        <div className="grid grid-cols-3 gap-1">
                          {(['english', 'romaji', 'native'] as const).map((lang) => (
                            <button
                              key={lang}
                              type="button"
                              onClick={() => updateSettings({ titleLanguage: lang })}
                              className={`rounded-lg py-1.5 font-semibold capitalize cursor-pointer ${settings.titleLanguage === lang
                                ? 'bg-primary text-primary-foreground'
                                : 'bg-secondary text-muted-foreground'
                                }`}
                            >
                              {lang}
                            </button>
                          ))}
                        </div>
                      </div>
                      <label className="flex items-center justify-between py-1">
                        <span className="font-semibold">Spoiler protection</span>
                        <input
                          type="checkbox"
                          checked={settings.spoilerProtection}
                          onChange={(e) =>
                            updateSettings({ spoilerProtection: e.target.checked })
                          }
                          className="accent-primary size-4"
                        />
                      </label>
                    </div>
                  )}

                  {detailSection === 'watching' && (
                    <div className="space-y-3 text-xs">
                      <label className="flex items-center justify-between py-1">
                        <span className="font-semibold">Pin player on mobile</span>
                        <input
                          type="checkbox"
                          checked={settings.pinPlayerOnMobile}
                          onChange={(e) =>
                            updateSettings({ pinPlayerOnMobile: e.target.checked })
                          }
                          className="accent-primary size-4"
                        />
                      </label>
                      <label className="flex items-center justify-between py-1">
                        <span className="font-semibold">Auto-skip intro / outro</span>
                        <input
                          type="checkbox"
                          checked={settings.autoSkipIntroOutro}
                          onChange={(e) =>
                            updateSettings({ autoSkipIntroOutro: e.target.checked })
                          }
                          className="accent-primary size-4"
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {/* ============================================================
          MOBILE FULLSCREEN SEARCH OVERLAY
         ============================================================ */}
      {mobileSearchOpen && (
        <div
          id="mobile-search"
          role="dialog"
          aria-label="Mobile search"
          className="fixed inset-0 z-50 flex flex-col overscroll-contain bg-background/72 backdrop-blur-2xl saturate-150 px-4 pt-[calc(0.75rem+max(var(--tv-safe-top,0px),env(safe-area-inset-top,0px)))] pb-[calc(1rem+var(--tv-safe-bottom,0px))] min-[900px]:hidden"
          style={{ animation: 'hz-fade 0.18s var(--motion-ease)' }}
        >
          <form onSubmit={submitSearch} className="flex shrink-0 items-center gap-2">
            <div className="flex h-12 flex-1 items-center gap-2 rounded-full px-4 tv-glass tv-nav-glass">
              <Search className="size-4 text-muted-foreground shrink-0" />
              <input
                ref={mobileSearchInputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search anime..."
                className="h-full flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setResults([]);
                  }}
                  aria-label="Clear search"
                  className="grid size-7 place-items-center rounded-full text-muted-foreground"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setMobileSearchOpen(false)}
              aria-label="Close search"
              className="tv-control tv-glass tv-compact-glass grid size-12 shrink-0 place-items-center rounded-full"
            >
              <X className="size-5" />
            </button>
          </form>

          <div className="header-mobile-results mt-4 min-h-0 flex-1 overflow-y-auto space-y-2 pb-8">
            {query.trim().length < 2 ? (
              <div className="py-12 text-center text-sm text-muted-foreground">
                <p>Type at least 2 characters to search AniList</p>
                <Link
                  to="/search"
                  onClick={() => setMobileSearchOpen(false)}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-secondary px-4 py-2 text-xs font-semibold text-foreground"
                >
                  Open advanced catalog filters
                  <ChevronRight className="size-3.5" />
                </Link>
              </div>
            ) : searching ? (
              <div className="space-y-2">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="skeleton h-16 w-full rounded-2xl" />
                ))}
              </div>
            ) : (
              <>
                {results.map((item) => {
                  const title = getDisplayTitle(item, settings.titleLanguage);
                  const slug = slugifyTitle(item.title.romaji || title);
                  return (
                    <Link
                      key={item.id}
                      to={`/info/${item.id}/${slug}`}
                      onClick={() => setMobileSearchOpen(false)}
                      className="flex items-center gap-3 rounded-2xl tv-panel p-2.5"
                    >
                      <img
                        src={item.coverImage.medium || item.coverImage.large || ''}
                        alt={title}
                        className="h-16 w-11 shrink-0 rounded-lg object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-1 text-sm font-semibold">{title}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {formatMediaFormat(item.format)} · {item.seasonYear || 'TBA'}
                        </p>
                      </div>
                      <ChevronRight className="size-4 text-muted-foreground shrink-0" />
                    </Link>
                  );
                })}
                {results.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileSearchOpen(false);
                      navigate(`/search?q=${encodeURIComponent(query.trim())}`);
                    }}
                    className="w-full rounded-2xl bg-primary py-3 text-sm font-semibold text-primary-foreground"
                  >
                    See all results for "{query.trim()}"
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* ============================================================
          MOBILE FLOATING BOTTOM TAB BAR (<900px) with Scroll Morph
         ============================================================ */}
      {!location.pathname.startsWith('/watch') && (
        <div ref={mobileBrowseRef}>
          {mobileBrowseOpen && !mobileCompactBar && (
            <div
              role="dialog"
              aria-label="Browse mobile"
              data-state={mobileBrowseClosing ? 'closing' : 'open'}
              className="mobile-browse-popover tv-popover tv-glass tv-frosted-menu fixed bottom-[calc(5rem+var(--tv-safe-bottom,0px))] left-1/2 -translate-x-1/2 z-40 w-[210px] rounded-[var(--tv-radius-panel)] p-2 min-[900px]:hidden"
            >
              <SlidingPill
                className="flex flex-col gap-1"
                style={
                  {
                    '--pill-fill': 'var(--tv-nav-selected)',
                    '--primary-foreground': 'var(--tv-nav-selected-text)',
                  } as React.CSSProperties
                }
              >
                {[
                  { to: '/trending', label: 'Trending', Icon: Flame },
                  { to: '/discover', label: 'Discover', Icon: Compass },
                  { to: '/schedule', label: 'Schedule', Icon: CalendarMediaIcon },
                ].map(({ to, label, Icon }) => (
                  <NavLink
                    key={to}
                    to={to}
                    onClick={() => {
                      mobileBrowseHoldRef.current = true;
                      if (location.pathname === to) closeMobileBrowse(180);
                    }}
                    className={({ isActive }) =>
                      `relative z-1 flex items-center gap-2.5 rounded-full px-3 py-2 text-sm font-semibold transition-colors ${isActive
                        ? 'text-primary-foreground'
                        : 'text-foreground/90 hover:text-foreground'
                      }`
                    }
                  >
                    <Icon className="size-4" />
                    <span>{label}</span>
                  </NavLink>
                ))}
              </SlidingPill>
            </div>
          )}

          <nav
            aria-label="Mobile navigation"
            className={`mobile-tab-bar tv-glass tv-nav-glass tv-compact-glass ${mobileCompactBar ? 'compact' : ''
              } ${mobileSearchOpen ? 'search-open' : ''}`}
          >
            <SlidingPill
              id="mobile-tabs"
              className="mobile-tab-links"
              style={
                {
                  '--pill-fill': 'var(--tv-nav-selected)',
                  '--primary-foreground': 'var(--tv-nav-selected-text)',
                } as React.CSSProperties
              }
            >
              <NavLink
                to="/"
                end
                aria-label="Home"
                className={({ isActive }) =>
                  `mobile-tab tv-control relative z-1 grid place-items-center rounded-full ${isActive ? 'text-[var(--tv-nav-selected-text)]' : 'text-muted-foreground'
                  }`
                }
              >
                <HomeIcon className="size-6" />
              </NavLink>

              <button
                type="button"
                aria-label="Browse"
                aria-expanded={mobileBrowseOpen}
                aria-current={isBrowseRoute ? 'page' : undefined}
                onClick={() => {
                  clearMobileBrowseTimers();
                  mobileBrowseHoldRef.current = false;
                  setMobileBrowseClosing(false);
                  setMobileBrowseOpen((v) => !v);
                }}
                className={`mobile-tab tv-control relative z-1 grid place-items-center rounded-full ${isBrowseRoute ? 'text-[var(--tv-nav-selected-text)]' : 'text-muted-foreground'
                  }`}
              >
                <DiscoverIcon className="size-6" />
              </button>

              <NavLink
                to="/community"
                aria-label="Community"
                className={({ isActive }) =>
                  `mobile-tab tv-control relative z-1 grid place-items-center rounded-full ${isActive ? 'text-[var(--tv-nav-selected-text)]' : 'text-muted-foreground'
                  }`
                }
              >
                <CommunityIcon className="size-6" />
              </NavLink>

              <NavLink
                to="/history"
                aria-label="History"
                className={({ isActive }) =>
                  `mobile-tab tv-control relative z-1 grid place-items-center rounded-full ${isActive ? 'text-[var(--tv-nav-selected-text)]' : 'text-muted-foreground'
                  }`
                }
              >
                <HistoryIcon className="size-6" />
              </NavLink>

              <button
                id="mobile-search-toggle"
                type="button"
                aria-label="Search"
                aria-expanded={mobileSearchOpen}
                onClick={() => setMobileSearchOpen(true)}
                className="mobile-tab tv-control relative z-1 grid place-items-center rounded-full text-muted-foreground"
              >
                <Search className="size-6" />
              </button>
            </SlidingPill>

            <button
              type="button"
              onClick={() => setMobileCompactBar(false)}
              aria-label="More navigation"
              aria-expanded={!mobileCompactBar}
              aria-controls="mobile-tabs"
              className="mobile-tab mobile-tab-more tv-control text-foreground cursor-pointer"
            >
              <Ellipsis className="size-6" />
            </button>
          </nav>
        </div>
      )}
    </>
  );
}

export function AnnouncementBanners() {
  const { announcements, dismissAnnouncement, openSettings } = useApp();
  if (!announcements.community && !announcements.domains) return null;

  return (
    <div
      className="announcements fixed top-[58px] min-[900px]:top-[68px] right-[var(--tv-gutter)] z-[39] flex flex-col gap-1.5 pointer-events-none"
      style={{ left: 'calc(var(--tv-gutter) + var(--rail-width))' }}
    >
      {announcements.community && (
        <div
          className="pointer-events-auto flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-[var(--tv-radius-panel)] px-3.5 py-2 tv-glass text-xs sm:text-[0.8125rem]"
          style={
            {
              '--tv-glass-color': 'color-mix(in oklab, #16a34a 22%, var(--popover))',
              animation: 'notification-in 0.25s var(--motion-ease) both',
            } as React.CSSProperties
          }
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-500/20 text-emerald-400">
              <Megaphone className="size-3.5" />
            </span>
            <p className="font-medium text-foreground truncate">
              Community discussions &amp; educational UI inspector active.
            </p>
          </div>
          <div className="flex items-center gap-1.5 ml-auto">
            <Link
              to="/community"
              className="tv-glass tv-compact-glass tv-control rounded-full px-3 py-1 text-xs font-semibold hover:bg-accent"
            >
              Visit Community
            </Link>
            <button
              type="button"
              onClick={() => dismissAnnouncement('community')}
              aria-label="Dismiss announcement"
              className="tv-control grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {announcements.domains && (
        <div
          className="pointer-events-auto flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 rounded-[var(--tv-radius-panel)] px-3.5 py-2 tv-glass text-xs sm:text-[0.8125rem]"
          style={
            {
              '--tv-glass-color': 'color-mix(in oklab, #d97706 20%, var(--popover))',
              animation: 'notification-in 0.25s var(--motion-ease) both',
            } as React.CSSProperties
          }
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-amber-500/20 text-amber-400">
              <Bell className="size-3.5" />
            </span>
            <p className="font-medium text-foreground truncate">
              Educational React + AniList API clone — try Full Glass, Themes, and Shortcuts.
            </p>
          </div>
          <div className="flex items-center gap-1.5 ml-auto">
            <button
              type="button"
              onClick={() => openSettings('shortcuts')}
              className="tv-glass tv-compact-glass tv-control rounded-full px-3 py-1 text-xs font-semibold hover:bg-accent cursor-pointer"
            >
              Shortcuts
            </button>
            <button
              type="button"
              onClick={() => dismissAnnouncement('domains')}
              aria-label="Dismiss notice"
              className="tv-control grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground cursor-pointer"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SiteFooter() {
  const { openSettings } = useApp();

  return (
    <footer
      className="site-footer mt-16 border-t border-border/80 py-8 pb-24 min-[900px]:pb-10"
      style={{
        paddingInline: 'var(--tv-gutter)',
        marginLeft: 'var(--rail-width)',
      }}
    >
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            aria-label="Kaizoku home"
            className="footer-brand tv-control grid size-9 place-items-center rounded-xl hover:bg-accent/60"
          >
            <KaizokuCatIcon className="size-7" />
          </Link>
          <div className="text-xs text-muted-foreground">
            <p className="font-semibold text-foreground">
              Kaizoku Stream
            </p>
            <p>Anime Streaming Platform Powered By Love And Passion</p>
          </div>
        </div>

        <nav className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm font-medium text-muted-foreground">
          <button
            type="button"
            onClick={() => openSettings('shortcuts')}
            className="inline-flex items-center gap-1.5 hover:text-foreground transition-colors cursor-pointer"
          >
            <Keyboard className="size-3.5" />
            <span>Shortcuts</span>
          </button>
          <Link to="/trending" className="hover:text-foreground transition-colors">
            Trending
          </Link>
          <Link to="/discover" className="hover:text-foreground transition-colors">
            Discover
          </Link>
          <Link to="/schedule" className="hover:text-foreground transition-colors">
            Schedule
          </Link>
        </nav>
      </div>
    </footer>
  );
}
