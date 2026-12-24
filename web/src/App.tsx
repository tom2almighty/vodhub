import { QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { lazy, Suspense, useEffect, useRef } from 'react';
import {
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import { HistoryDialog } from '@/components/HistoryDialog';
import { BackToTop } from '@/components/layout/BackToTop';
import { BottomTabBar } from '@/components/layout/BottomTabBar';
import { Navbar } from '@/components/layout/Navbar';
import { ThemeProvider } from '@/components/layout/ThemeProvider';
import { SearchDialog } from '@/components/SearchDialog';
import { Toaster } from '@/components/ui/sonner';
import { Spinner } from '@/components/ui/spinner';
import { AuthProvider, useAuth } from '@/hooks/useAuth';
import { HistoryDialogProvider, useHistoryDialog } from '@/hooks/useHistoryDialog';
import { SearchDialogProvider, useSearchDialog } from '@/hooks/useSearchDialog';
import { queryClient } from '@/lib/query';

const HomePage = lazy(() => import('@/pages/HomePage'));
const ChannelPage = lazy(() => import('@/pages/ChannelPage'));
const PlaylistsPage = lazy(() => import('@/pages/PlaylistsPage'));
const PlaylistDetailPage = lazy(() => import('@/pages/PlaylistDetailPage'));
const LibraryPage = lazy(() => import('@/pages/LibraryPage'));
const LoginPage = lazy(() => import('@/pages/LoginPage'));
const PlayPage = lazy(() => import('@/pages/PlayPage'));
const AdminPage = lazy(() => import('@/pages/AdminPage'));

const VALID_CHANNEL_KINDS = new Set(['movie', 'tv', 'show', 'short']);

function Loading() {
  return (
    <div className="flex min-h-96 items-center justify-center">
      <Spinner className="size-5 text-muted-foreground" />
    </div>
  );
}

function ProtectedLayout() {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  if (!isAuthenticated) {
    const target = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?redirect=${target}`} replace />;
  }
  return <Outlet />;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { isAdmin } = useAuth();
  if (!isAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function LegacyDoubanRedirect() {
  const [searchParams] = useSearchParams();
  const rawKind = searchParams.get('kind') || searchParams.get('type') || '';
  const kind = VALID_CHANNEL_KINDS.has(rawKind) ? rawKind : 'movie';
  const next = new URLSearchParams(searchParams);
  next.delete('kind');
  if (VALID_CHANNEL_KINDS.has(next.get('type') || '')) next.delete('type');
  const qs = next.toString();
  return <Navigate to={`/browse/${kind}${qs ? `?${qs}` : ''}`} replace />;
}

function LegacySearchRedirect() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { openSearch } = useSearchDialog();
  const q = searchParams.get('q') || '';
  const triggered = useRef(false);

  useEffect(() => {
    if (triggered.current) return;
    triggered.current = true;
    openSearch(q);
    navigate('/', { replace: true });
  }, [navigate, openSearch, q]);

  return null;
}

function LegacyHistoryRedirect() {
  const navigate = useNavigate();
  const { openHistory } = useHistoryDialog();
  const triggered = useRef(false);

  useEffect(() => {
    if (triggered.current) return;
    triggered.current = true;
    openHistory();
    navigate('/', { replace: true });
  }, [navigate, openHistory]);

  return null;
}

function AnimatedRoutes() {
  const location = useLocation();
  return (
    <div key={location.pathname} className="animate-fade-in">
      <Routes location={location}>
        <Route element={<ProtectedLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/browse/:kind" element={<ChannelPage />} />
          <Route path="/playlists" element={<PlaylistsPage />} />
          <Route path="/playlists/:id" element={<PlaylistDetailPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/douban" element={<LegacyDoubanRedirect />} />
          <Route path="/search" element={<LegacySearchRedirect />} />
          <Route path="/history" element={<LegacyHistoryRedirect />} />
          <Route path="/play" element={<PlayPage />} />
          <Route
            path="/admin"
            element={
              <AdminRoute>
                <AdminPage />
              </AdminRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </div>
  );
}

function ScrollToTop() {
  const { pathname, key } = useLocation();
  const scrollKey = pathname === '/play' ? `${pathname}:${key}` : pathname;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll to top on pathname change and every /play navigation
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [scrollKey]);
  return null;
}

function ProtectedShell() {
  return (
    <SearchDialogProvider>
      <HistoryDialogProvider>
        <ScrollToTop />
        <Navbar />
        <main>
          <Suspense fallback={<Loading />}>
            <AnimatedRoutes />
          </Suspense>
        </main>
        <BackToTop />
        <BottomTabBar />
        <SearchDialog />
        <HistoryDialog />
      </HistoryDialogProvider>
    </SearchDialogProvider>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="*" element={<ProtectedShell />} />
            </Routes>
          </Suspense>
          <Toaster position="bottom-center" richColors closeButton />
          {import.meta.env.DEV && (
            <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-right" />
          )}
        </AuthProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
