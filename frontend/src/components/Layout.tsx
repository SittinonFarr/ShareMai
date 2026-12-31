import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { CreateRoomPage } from '../pages/CreateRoomPage';
import { DashboardPage } from '../pages/DashboardPage';
import { RoomPage } from '../pages/RoomPage';
import { SearchPage } from '../pages/SearchPage';
import { checkHealth } from '../services/api';
import {
  ROUTE_SLOTS,
  extractFolderName,
  getRouteSlot,
  type PageSlot,
} from '../utils/routeOrder';
import { getUserInitials } from '../utils/userDisplay';
import { getDashboardTab, getFirstName } from '../utils/workspaceView';
import {
  FolderIcon,
  GridIcon,
  LogoutIcon,
  MenuIcon,
  PanelCollapseIcon,
  PanelExpandIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from './Icons';
import { InboxDropdown } from './InboxDropdown';
import { ShareMaiLogo } from './ShareMaiLogo';

type ApiStatus = 'checking' | 'online' | 'offline';

const SIDEBAR_STORAGE_KEY = 'sharemai.sidebarExpanded';

function readInitialSidebarExpanded(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const [apiStatus, setApiStatus] = useState<ApiStatus>('checking');
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState<boolean>(
    readInitialSidebarExpanded,
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.avatarUrl]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname, location.search]);

  const toggleSidebar = () => {
    setSidebarExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const handleSignOut = () => {
    signOut();
    navigate('/login', { replace: true });
  };

  const activeSlot = getRouteSlot(location.pathname);
  const activeFolderName = extractFolderName(location.pathname);
  const dashboardTab = getDashboardTab(location.search);
  const folderQueryTab = new URLSearchParams(location.search).get('tab');
  const isFolderManageTab =
    activeSlot === ROUTE_SLOTS.folder &&
    (folderQueryTab === 'members' ||
      folderQueryTab === 'manage' ||
      folderQueryTab === 'settings' ||
      folderQueryTab === 'activity');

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
      ? 'Checking API connection'
      : apiStatus === 'online'
        ? 'API online'
        : 'API offline';

  const isDashboardActive =
    activeSlot === ROUTE_SLOTS.dashboard && dashboardTab === 'active';
  const isTrashActive =
    activeSlot === ROUTE_SLOTS.dashboard && dashboardTab === 'trash';
  const isCreateActive = activeSlot === ROUTE_SLOTS.create;
  const isSearchActive = activeSlot === ROUTE_SLOTS.search;
  const isFolderActive = activeSlot === ROUTE_SLOTS.folder;

  const renderActivePage = (slot: PageSlot) => {
    switch (slot) {
      case ROUTE_SLOTS.create:
        return <CreateRoomPage />;
      case ROUTE_SLOTS.search:
        return <SearchPage />;
      case ROUTE_SLOTS.folder:
        return activeFolderName ? (
          <RoomPage folderName={activeFolderName} />
        ) : (
          <DashboardPage />
        );
      case ROUTE_SLOTS.dashboard:
      default:
        return <DashboardPage />;
    }
  };

  const railExpanded = sidebarExpanded || mobileMenuOpen;

  return (
    <div className="sm-shell">
      <div className="sm-frame">
        <div
          className={`sm-rail-backdrop${mobileMenuOpen ? ' is-open' : ''}`}
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
        />

        <aside
          className={`sm-rail${sidebarExpanded ? ' is-expanded' : ''}${mobileMenuOpen ? ' is-mobile-open' : ''}`}
          aria-label="Primary navigation"
        >
          <div className="sm-rail-top">
            <div className="sm-rail-brand-row">
              <Link
                to="/"
                className="sm-rail-brand"
                aria-label="ShareMai home"
                title="ShareMai"
              >
                <ShareMaiLogo className="sm-rail-brand-logo" size={32} />
                {railExpanded && (
                  <span className="sm-rail-brand-name">ShareMai</span>
                )}
              </Link>
              {railExpanded && (
                <button
                  type="button"
                  className="sm-rail-toggle"
                  onClick={() => {
                    if (mobileMenuOpen) {
                      setMobileMenuOpen(false);
                    } else {
                      toggleSidebar();
                    }
                  }}
                  aria-label="Collapse sidebar"
                  title="Collapse sidebar"
                >
                  <PanelCollapseIcon size={16} />
                </button>
              )}
            </div>

            {!railExpanded && (
              <div className="sm-rail-expand-row">
                <button
                  type="button"
                  className="sm-rail-toggle"
                  onClick={toggleSidebar}
                  aria-label="Expand sidebar"
                  title="Expand sidebar"
                >
                  <PanelExpandIcon size={16} />
                </button>
              </div>
            )}

            <nav className="sm-rail-nav" aria-label="Workspace and management">
              {railExpanded && (
                <span className="sm-rail-section-label">Workspace</span>
              )}
              <NavLink
                to="/"
                end
                className={`sm-rail-item${isDashboardActive ? ' active' : ''}`}
                title="Workspaces"
                aria-label="Workspaces"
              >
                <GridIcon size={20} />
                {railExpanded && (
                  <span className="sm-rail-item-label">Workspaces</span>
                )}
              </NavLink>

              <NavLink
                to="/search"
                className={`sm-rail-item${isSearchActive ? ' active' : ''}`}
                title="Find Room"
                aria-label="Find Room"
              >
                <SearchIcon size={20} />
                {railExpanded && (
                  <span className="sm-rail-item-label">Find Room</span>
                )}
              </NavLink>

              <NavLink
                to="/create"
                className={`sm-rail-item${isCreateActive ? ' active' : ''}`}
                title="New Room"
                aria-label="New Room"
              >
                <PlusIcon size={20} />
                {railExpanded && (
                  <span className="sm-rail-item-label">New Room</span>
                )}
              </NavLink>

              {isFolderActive && activeFolderName && !isFolderManageTab && (
                <Link
                  to={`/folder/${encodeURIComponent(activeFolderName)}`}
                  className="sm-rail-item active"
                  title={`Files: ${activeFolderName}`}
                  aria-label={`Files: ${activeFolderName}`}
                >
                  <FolderIcon size={20} />
                  {railExpanded && (
                    <span className="sm-rail-item-label">
                      {activeFolderName}
                    </span>
                  )}
                </Link>
              )}

              <div className="sm-rail-divider" role="separator" />

              {railExpanded && (
                <span className="sm-rail-section-label">Management</span>
              )}
              {isFolderActive && activeFolderName && isFolderManageTab && (
                <Link
                  to={`/folder/${encodeURIComponent(activeFolderName)}?tab=${folderQueryTab}`}
                  className="sm-rail-item active"
                  title={`Manage: ${activeFolderName}`}
                  aria-label={`Manage: ${activeFolderName}`}
                >
                  <FolderIcon size={20} />
                  {railExpanded && (
                    <span className="sm-rail-item-label">
                      Manage · {activeFolderName}
                    </span>
                  )}
                </Link>
              )}
              <Link
                to="/?tab=trash"
                className={`sm-rail-item${isTrashActive ? ' active' : ''}`}
                title="Trash & Retention"
                aria-label="Trash & Retention"
              >
                <TrashIcon size={20} />
                {railExpanded && (
                  <span className="sm-rail-item-label">Trash</span>
                )}
              </Link>
            </nav>
          </div>

          <div className="sm-rail-bottom">
            {railExpanded && user && (
              <div className="sm-rail-user-card" title={user.email}>
                <div className="sm-rail-user-meta">
                  <span className="sm-rail-user-name">{user.displayName}</span>
                  <span className="sm-rail-user-email">{user.email}</span>
                </div>
              </div>
            )}
            <button
              type="button"
              className="sm-rail-item"
              onClick={handleSignOut}
              title="Sign Out"
              aria-label="Sign Out"
            >
              <LogoutIcon size={20} />
              {railExpanded && (
                <span className="sm-rail-item-label">Sign Out</span>
              )}
            </button>
          </div>
        </aside>

        <div className="sm-sheet">
          <header className="sm-topbar">
            <div className="sm-topbar-left">
              <button
                type="button"
                className="sm-mobile-menu-btn"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open menu"
              >
                <MenuIcon size={18} />
              </button>

              <Link to="/search" className="sm-topbar-search">
                <SearchIcon size={16} />
                <span>Find a searchable room...</span>
              </Link>
            </div>

            <div className="sm-topbar-right">
              <span
                className={`api-dot-indicator status-${apiStatus}`}
                role="status"
                aria-live="polite"
                title={statusLabel}
              >
                <span className="api-dot" aria-hidden="true" />
                <span className="sr-only">{statusLabel}</span>
              </span>

              <Link
                to="/create"
                className="sm-icon-circle-btn"
                title="Create new room"
                aria-label="Create new room"
              >
                <PlusIcon size={18} />
              </Link>

              {user && <InboxDropdown userEmail={user.email} />}

              {user && (
                <div className="sm-user-pill" title={user.email}>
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
                  <span className="nav-user-name">
                    {getFirstName(user.displayName, user.email)}
                  </span>
                </div>
              )}
            </div>
          </header>

          <main className="sm-content">{renderActivePage(activeSlot)}</main>
        </div>
      </div>
    </div>
  );
}
