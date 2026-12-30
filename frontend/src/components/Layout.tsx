import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { FolderPage } from '../pages/FolderPage';
import { SearchPage } from '../pages/SearchPage';
import { UploadPage } from '../pages/UploadPage';
import { checkHealth } from '../services/api';
import { getUserInitials } from '../utils/authRedirect';
import {
  ROUTE_SLOTS,
  extractFolderName,
  getRouteSlot,
  type PageSlot,
} from '../utils/routeOrder';
import { ShareMaiLogo } from './ShareMaiLogo';
import { WindmillLandscape } from './WindmillLandscape';

type ApiStatus = 'checking' | 'online' | 'offline';

const SLIDE_DURATION_MS = 430;

function setPanelInert(el: HTMLDivElement | null, inert: boolean) {
  if (el) {
    (el as HTMLDivElement & { inert: boolean }).inert = inert;
  }
}

export function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const [apiStatus, setApiStatus] = useState<ApiStatus>('checking');
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.avatarUrl]);

  const handleSignOut = () => {
    signOut();
    navigate('/login', { replace: true });
  };

  const activeSlot = getRouteSlot(location.pathname);
  const activeFolderName = extractFolderName(location.pathname);

  const [lastSlot, setLastSlot] = useState<PageSlot>(activeSlot);
  const [outgoingSlot, setOutgoingSlot] = useState<PageSlot | null>(null);
  const [mountedFolderName, setMountedFolderName] = useState<string | null>(
    activeFolderName,
  );

  if (activeFolderName && activeFolderName !== mountedFolderName) {
    setMountedFolderName(activeFolderName);
  }

  if (activeSlot !== lastSlot) {
    setOutgoingSlot(lastSlot);
    setLastSlot(activeSlot);
  }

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

  useEffect(() => {
    if (outgoingSlot === null) {
      return;
    }

    const prefersReducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;

    if (window.scrollY > 12) {
      window.scrollTo({
        top: 0,
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
      });
    }

    if (prefersReducedMotion) {
      setOutgoingSlot(null);
      if (activeSlot !== ROUTE_SLOTS.folder) {
        setMountedFolderName(null);
      }
      return;
    }

    const timer = window.setTimeout(() => {
      setOutgoingSlot(null);
      if (activeSlot !== ROUTE_SLOTS.folder) {
        setMountedFolderName(null);
      }
    }, SLIDE_DURATION_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [activeSlot, outgoingSlot]);

  const statusLabel =
    apiStatus === 'checking'
      ? 'Checking API connection'
      : apiStatus === 'online'
        ? 'API online'
        : 'API offline';

  const isSearchActive =
    location.pathname === '/' ||
    location.pathname === '/search' ||
    location.pathname.startsWith('/search/');

  const isSlotVisible = (slot: PageSlot): boolean => {
    if (slot === activeSlot) {
      return true;
    }
    if (outgoingSlot === null) {
      return false;
    }
    const low = Math.min(outgoingSlot, activeSlot);
    const high = Math.max(outgoingSlot, activeSlot);
    return slot >= low && slot <= high;
  };

  const getPanelClass = (slot: PageSlot) =>
    `slide-panel${isSlotVisible(slot) ? '' : ' slide-panel-collapsed'}`;

  const renderUpload = isSlotVisible(ROUTE_SLOTS.upload);
  const renderSearch = isSlotVisible(ROUTE_SLOTS.search);
  const renderFolder =
    Boolean(mountedFolderName) && isSlotVisible(ROUTE_SLOTS.folder);

  return (
    <div className="app-shell">
      <WindmillLandscape />

      <header className="navbar">
        <div className="navbar-inner">
          <div className="nav-left">
            <nav className="nav-links" aria-label="Main navigation">
              <NavLink to="/upload" className="nav-link">
                Upload
              </NavLink>
              <NavLink
                to="/search"
                className={`nav-link${isSearchActive ? ' active' : ''}`}
              >
                Search
              </NavLink>
            </nav>
            <span
              className={`api-dot-indicator status-${apiStatus}`}
              role="status"
              aria-live="polite"
              title={statusLabel}
            >
              <span className="api-dot" aria-hidden="true" />
              <span className="sr-only">{statusLabel}</span>
            </span>
          </div>

          <div className="nav-right">
            {user && (
              <div className="nav-user" title={user.email}>
                {user.avatarUrl && !avatarFailed ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.displayName}
                    className="nav-user-avatar"
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                  />
                ) : (
                  <span className="nav-user-initials" aria-hidden="true">
                    {getUserInitials(user.displayName, user.email)}
                  </span>
                )}
                <span className="nav-user-name">{user.displayName}</span>
                <button
                  type="button"
                  className="nav-signout-btn"
                  onClick={handleSignOut}
                >
                  Sign Out
                </button>
              </div>
            )}

            <Link to="/" className="brand" aria-label="ShareMai home">
              <span className="brand-name">ShareMai</span>
              <ShareMaiLogo className="brand-logo" size={28} />
            </Link>
          </div>
        </div>
      </header>

      <main className="main-content">
        <div className="slide-viewport">
          <div
            className="slide-track"
            style={{ transform: `translate3d(-${activeSlot * 100}%, 0, 0)` }}
          >
            <div
              className={getPanelClass(ROUTE_SLOTS.upload)}
              aria-hidden={activeSlot !== ROUTE_SLOTS.upload}
              ref={(el) => setPanelInert(el, activeSlot !== ROUTE_SLOTS.upload)}
            >
              {renderUpload && <UploadPage />}
            </div>

            <div
              className={getPanelClass(ROUTE_SLOTS.search)}
              aria-hidden={activeSlot !== ROUTE_SLOTS.search}
              ref={(el) => setPanelInert(el, activeSlot !== ROUTE_SLOTS.search)}
            >
              {renderSearch && <SearchPage />}
            </div>

            <div
              className={getPanelClass(ROUTE_SLOTS.folder)}
              aria-hidden={activeSlot !== ROUTE_SLOTS.folder}
              ref={(el) => setPanelInert(el, activeSlot !== ROUTE_SLOTS.folder)}
            >
              {renderFolder && mountedFolderName && (
                <FolderPage
                  folderName={mountedFolderName}
                  isLeaving={activeSlot !== ROUTE_SLOTS.folder}
                />
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
