// @ts-nocheck
import React, { useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigationType } from "react-router-dom";
import { readHomeScrollY } from "./lib/homeCache";
import { Navigation } from "./components/Navigation";
import { TopProgress } from "./components/TopProgress";
import { PagePreloader } from "./components/PagePreloader";
import { Footer } from "./components/Footer";
import { Landing } from "./pages/Landing";
import { Home } from "./pages/Home";
import { Search } from "./pages/Search";
import { Detail } from "./pages/Detail";
import { Watch } from "./pages/Watch";
import { Profile } from "./pages/Profile";
import { Discover } from "./pages/Discover";
import { Network } from "./pages/Network";
import { Admin } from "./pages/Admin";
import { AnimeAiChat } from "./components/AnimeAiChat";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { useAppStore } from "./store";
import { syncComments, trackUserLogin, trackUserHeartbeat, trackUserLogout } from "./lib/firebaseSync";
import { useAuthSession } from "./lib/authSession";
import { MoviesShell } from "./movies/MoviesShell";

function AppSyncWrapper({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const authSession = useAuthSession();

  useEffect(() => {
    // 1. Live Sync Comments from Firebase RTDB
    const unsubscribe = syncComments((comments) => {
      useAppStore.getState().setComments(comments);
    });

    return () => {
      if (typeof unsubscribe === "function") {
        unsubscribe();
      }
    };
  }, []);

  useEffect(() => {
    const firebaseEmail = authSession.user?.email ? authSession.user.email.trim().toLowerCase() : "";
    const legacyEmail = !authSession.user && localStorage.getItem("isLoggedIn") === "true"
      ? (localStorage.getItem("userEmail") || "").trim().toLowerCase()
      : "";
    const email = firebaseEmail || legacyEmail;

    if (email) {
      // Load user profile & sync lists (preserving existing users/${sanitizeEmail(email)} path)
      trackUserLogin(email, authSession.uid || undefined).then(() => {
        useAppStore.getState().loadUserFirebaseData(email);
      });

      // Periodic online heartbeat
      trackUserHeartbeat(email, location.pathname);
      const interval = setInterval(() => {
        trackUserHeartbeat(email, location.pathname);
      }, 15000);

      return () => {
        clearInterval(interval);
        trackUserLogout();
      };
    } else {
      // Guest online tracking
      trackUserHeartbeat("", location.pathname);
      const interval = setInterval(() => {
        trackUserHeartbeat("", location.pathname);
      }, 15000);

      return () => {
        clearInterval(interval);
        trackUserLogout();
      };
    }
  }, [location.pathname, authSession.firebaseReady, authSession.uid, authSession.user?.email]);

  return <>{children}</>;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();

  useEffect(() => {
    const isHomeRoute = pathname === "/" || pathname === "/home";
    if (isHomeRoute && navigationType === "POP") {
      const savedY = readHomeScrollY();
      if (savedY > 0) {
        const raf = requestAnimationFrame(() => {
          window.scrollTo({ top: savedY, behavior: "auto" });
        });
        return () => cancelAnimationFrame(raf);
      }
    }
    window.scrollTo(0, 0);
  }, [pathname, navigationType]);
  return null;
}

function MainLayout() {
  const location = useLocation();
  const isLanding = location.pathname === "/landing";
  const isMoviesRoute = location.pathname.startsWith("/movies");

  return (
    <div className="min-h-screen bg-bg text-white selection:bg-primary selection:text-black flex flex-col justify-between w-full max-w-full">
      <PagePreloader />
      <TopProgress />
      {!isLanding && !isMoviesRoute && <Navigation />}
      <main className={isLanding || isMoviesRoute ? "flex-1 w-full max-w-full" : "pb-12 pt-20 flex-1 w-full max-w-full"}>
        <ErrorBoundary>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/home" element={<Home />} />
            <Route path="/landing" element={<Landing />} />
            <Route path="/search" element={<Search />} />
            <Route path="/discover" element={<Discover />} />
            <Route path="/network" element={<Network />} />
            <Route path="/network/:networkId" element={<Network />} />
            <Route path="/library" element={<Navigate to="/profile" replace />} />
            <Route path="/anime/:id" element={<Detail />} />
            <Route path="/watch/:id" element={<Watch />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="/movies/*" element={<MoviesShell />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ErrorBoundary>
      </main>
      {!isMoviesRoute && (
        <ErrorBoundary compact>
          <AnimeAiChat />
        </ErrorBoundary>
      )}
      {!isMoviesRoute && <Footer />}
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <AppSyncWrapper>
        <MainLayout />
      </AppSyncWrapper>
    </BrowserRouter>
  );
}
