import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from './lib/api';
import type { PublicQuestion } from './shared/types';
import { Layout, type AppRoute } from './components/Layout';
import { SinglePageExperience } from './pages/SinglePageExperience';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AnthemAudioProvider } from './context/AnthemAudioContext';

function locationToRoute(): AppRoute {
  const cleanPath = (window.location.pathname.replace(/\/+$/, '') || '/').toLowerCase();
  const cleanHash = window.location.hash.replace(/^#/, '').replace(/\/+$/, '').toLowerCase();
  return cleanPath === '/admin' || cleanHash === '/admin' ? 'admin' : 'home';
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => locationToRoute());
  const [platformName, setPlatformName] = useState('The Sealed Word');
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const [activeQuestion, setActiveQuestion] = useState<PublicQuestion | null>(null);
  const [serverTime, setServerTime] = useState<string>(() => new Date().toISOString());
  const [loadingQuestion, setLoadingQuestion] = useState(true);
  const [questionError, setQuestionError] = useState<string | null>(null);

  const navigate = useCallback((nextRoute: AppRoute) => {
    setRoute(nextRoute);
    const nextPath = nextRoute === 'admin' ? '/admin' : '/';
    if (window.location.pathname !== nextPath || window.location.hash) {
      window.history.pushState({ route: nextRoute }, '', nextPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onRouteChange = () => {
      setRoute(locationToRoute());
    };
    window.addEventListener('popstate', onRouteChange);
    window.addEventListener('hashchange', onRouteChange);
    return () => {
      window.removeEventListener('popstate', onRouteChange);
      window.removeEventListener('hashchange', onRouteChange);
    };
  }, []);

  useEffect(() => {
    document.title = activeQuestion
      ? `${activeQuestion.title} — ${platformName}`
      : `${platformName} — Receive. Record. Wait.`;
  }, [platformName, activeQuestion]);

  const loadConfig = useCallback(async () => {
    try {
      const cfg = await api.getConfig();
      setPlatformName(cfg.platformName);
      setServerTime(cfg.serverTime);
    } catch {
      // Keep default name if config fetch fails transiently
    }
  }, []);

  const loadActiveQuestion = useCallback(async () => {
    setLoadingQuestion(true);
    setQuestionError(null);
    try {
      const payload = await api.getActiveQuestion();
      setActiveQuestion(payload.question);
      setServerTime(payload.serverTime);
    } catch (err) {
      setQuestionError(
        err instanceof ApiError
          ? err.message
          : 'Unable to connect to the server. Please try again.'
      );
    } finally {
      setLoadingQuestion(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
    loadActiveQuestion();
  }, [loadConfig, loadActiveQuestion]);

  return (
    <AnthemAudioProvider disabled={route === 'admin'}>
      <Layout platformName={platformName} currentRoute={route} onNavigate={navigate}>
        {route === 'home' ? (
          <SinglePageExperience
            platformName={platformName}
            question={activeQuestion}
            serverTime={serverTime}
            loading={loadingQuestion}
            networkError={questionError}
            onRetry={loadActiveQuestion}
            onQuestionRefresh={loadActiveQuestion}
          />
        ) : (
          <AdminDashboardPage
            adminToken={adminToken}
            onAdminTokenChange={setAdminToken}
            onPlatformNameUpdated={(nextName) => setPlatformName(nextName)}
            onQuestionsChanged={loadActiveQuestion}
          />
        )}
      </Layout>
    </AnthemAudioProvider>
  );
}
