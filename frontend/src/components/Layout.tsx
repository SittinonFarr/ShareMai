import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { checkHealth } from '../services/api';

type ApiStatus = 'checking' | 'online' | 'offline';

export function Layout() {
  const [apiStatus, setApiStatus] = useState<ApiStatus>('checking');

  useEffect(() => {
    let active = true;
    checkHealth()
      .then((res) => {
        if (active) {
          setApiStatus(res.status === 'ok' ? 'online' : 'offline');
        }
      })
      .catch(() => {
        if (active) {
          setApiStatus('offline');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const statusLabel =
    apiStatus === 'checking'
      ? 'Checking API...'
      : apiStatus === 'online'
        ? 'API Online'
        : 'API Offline';

  return (
    <div className="app-shell">
      <header className="navbar">
        <div className="navbar-inner">
          <Link to="/" className="brand">
            TempDrive
          </Link>
          <nav className="nav-links" aria-label="Main navigation">
            <NavLink to="/search" className="nav-link">
              Search
            </NavLink>
            <NavLink to="/upload" className="nav-link">
              Upload
            </NavLink>
          </nav>
          <span
            className={`status-badge status-${apiStatus}`}
            role="status"
            aria-live="polite"
          >
            {statusLabel}
          </span>
        </div>
      </header>
      <main className="main-content">
        <Outlet />
      </main>
    </div>
  );
}
