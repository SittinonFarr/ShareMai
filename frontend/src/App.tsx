import type { ReactNode } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { Layout } from './components/Layout';
import { WindmillLandscape } from './components/WindmillLandscape';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage } from './pages/LoginPage';
import { buildLoginRedirectUrl } from './utils/authRedirect';

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="app-shell">
        <WindmillLandscape />
        <main className="main-content login-main">
          <section className="card login-card">
            <p className="card-subtitle">Checking your session...</p>
          </section>
        </main>
      </div>
    );
  }

  if (!user) {
    const loginUrl = buildLoginRedirectUrl(
      location.pathname,
      location.search,
      location.hash,
    );
    return (
      <Navigate
        to={loginUrl}
        state={{ from: `${location.pathname}${location.search}${location.hash}` }}
        replace
      />
    );
  }

  return <>{children}</>;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route
            path="/"
            element={
              <RequireAuth>
                <Layout />
              </RequireAuth>
            }
          />
          <Route
            path="/search"
            element={
              <RequireAuth>
                <Layout />
              </RequireAuth>
            }
          />
          <Route
            path="/upload"
            element={
              <RequireAuth>
                <Layout />
              </RequireAuth>
            }
          />
          <Route
            path="/folder/:name"
            element={
              <RequireAuth>
                <Layout />
              </RequireAuth>
            }
          />
          <Route
            path="*"
            element={
              <RequireAuth>
                <Layout />
              </RequireAuth>
            }
          />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
