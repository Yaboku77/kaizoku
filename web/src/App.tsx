import { Component, useEffect, useState, type ReactNode } from 'react';
import {
  HashRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { Toaster } from 'sonner';
import { AmbientArtwork } from './components/AmbientArtwork';
import {
  AnnouncementBanners,
  SiteFooter,
  SiteHeader,
} from './components/SiteChrome';
import { ViewportScrollbar } from './components/ViewportScrollbar';
import { AuthModal } from './components/modals/AuthModal';
import { ListEditorModal } from './components/modals/ListEditorModal';
import { SettingsModal } from './components/modals/SettingsModal';
import { TrailerModal } from './components/modals/TrailerModal';
import { WhatsNewModal } from './components/modals/WhatsNewModal';
import { AppProvider } from './context/AppContext';
import { onNativeEvent, postNative } from './lib/nativeBridge';
import {
  CommunityPage,
  HistoryPage,
  ProfilePage,
} from './pages/CommunityHistoryProfilePages';
import { DiscoverPage } from './pages/DiscoverPage';
import { HomePage } from './pages/HomePage';
import { InfoPage } from './pages/InfoPage';
import { SchedulePage } from './pages/SchedulePage';
import { SearchPage } from './pages/SearchPage';
import { TrendingPage } from './pages/TrendingPage';
import { WatchPage } from './pages/WatchPage';

function RouteProgressBar() {
  const location = useLocation();
  const [navKey, setNavKey] = useState(0);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setNavKey((k) => k + 1);
    setVisible(true);
    const t = window.setTimeout(() => setVisible(false), 550);
    return () => window.clearTimeout(t);
  }, [location.pathname, location.search]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [location.pathname]);

  if (!visible) return null;

  return (
    <div
      key={navKey}
      aria-hidden="true"
      className="nav-progress fixed left-0 top-[var(--tv-safe-top,0px)] z-[150] h-[2px] bg-primary"
    />
  );
}

function NativeRouteSync() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    postNative('ROUTE_CHANGE', {
      pathname: location.pathname,
      search: location.search,
      isHome: location.pathname === '/' || location.pathname === '',
      isWatch: location.pathname.startsWith('/watch'),
    });
  }, [location.pathname, location.search]);

  useEffect(() => {
    const unsubBack = onNativeEvent('NAV_BACK_REQUEST', () => {
      if (location.pathname !== '/' && location.pathname !== '') {
        navigate(-1);
      }
    });
    const unsubHome = onNativeEvent('HEADER_GO_HOME', () => {
      if (location.pathname !== '/' && location.pathname !== '') {
        navigate('/');
      }
    });
    const unsubWatchOpen = onNativeEvent<{
      animeId: number;
      slug?: string;
      episode?: number;
      audio?: 'sub' | 'dub';
    }>('PLAYER_OPEN_WATCH', (p) => {
      if (!p?.animeId) return;
      const s = p.slug || 'anime';
      navigate(`/watch/${p.animeId}/${s}?ep=${p.episode || 1}&audio=${p.audio || 'sub'}`);
    });
    const unsubEpNav = onNativeEvent<{
      animeId: number;
      slug?: string;
      episode: number;
      audio?: 'sub' | 'dub';
    }>('PLAYER_NAVIGATE_EPISODE', (p) => {
      if (!p?.animeId) return;
      if (location.pathname.startsWith(`/watch/${p.animeId}`)) {
        navigate(
          `/watch/${p.animeId}/${p.slug || 'anime'}?ep=${p.episode}&audio=${p.audio || 'sub'}`,
          { replace: true }
        );
      }
    });
    return () => {
      unsubBack();
      unsubHome();
      unsubWatchOpen();
      unsubEpNav();
    };
  }, [navigate, location.pathname]);

  return null;
}

class RouteErrorBoundary extends Component<
  { resetKey: string; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="pt-28 px-6 text-center space-y-3 text-sm text-muted-foreground">
          <p className="font-semibold text-foreground">Something went wrong loading this view.</p>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            className="rounded-full bg-secondary px-4 py-2 text-xs font-semibold text-foreground"
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppShell() {
  const location = useLocation();
  const transitionKey = location.pathname.startsWith('/watch')
    ? '/watch'
    : location.pathname;

  return (
    <div className="min-h-dvh flex flex-col">
      <NativeRouteSync />
      <RouteProgressBar />
      <AmbientArtwork />
      <SiteHeader />
      <AnnouncementBanners />

      <main className="flex-1" style={{ paddingBottom: 'var(--tv-miniplayer-inset, 0px)' }}>
        <div key={transitionKey} className="kaizoku-route-page">
          <RouteErrorBoundary resetKey={location.pathname + location.search}>
            <Routes location={location}>
              <Route path="/" element={<HomePage />} />
              <Route path="/trending" element={<TrendingPage />} />
              <Route path="/discover" element={<DiscoverPage />} />
              <Route path="/schedule" element={<SchedulePage />} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/community" element={<CommunityPage />} />
              <Route path="/history" element={<HistoryPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/info/:id/:slug" element={<InfoPage />} />
              <Route path="/info/:id" element={<InfoPage />} />
              <Route path="/watch/:id/:slug" element={<WatchPage />} />
              <Route path="/watch/:id" element={<WatchPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </RouteErrorBoundary>
        </div>
      </main>

      <SiteFooter />
      <ViewportScrollbar />

      <SettingsModal />
      <AuthModal />
      <ListEditorModal />
      <WhatsNewModal />
      <TrailerModal />

      <Toaster
        position="top-center"
        toastOptions={{
          className: '!bg-background !rounded-[var(--tv-radius-card)] !text-foreground !border-border',
        }}
      />
    </div>
  );
}

export function App() {
  return (
    <HashRouter>
      <AppProvider>
        <AppShell />
      </AppProvider>
    </HashRouter>
  );
}

export default App;
