export const ROUTE_SLOTS = {
  dashboard: 0,
  create: 1,
  search: 2,
  folder: 3,
} as const;

export type PageSlot = (typeof ROUTE_SLOTS)[keyof typeof ROUTE_SLOTS];

const FOLDER_PATH_REGEX = /^\/folder\/([^/]+)\/?$/;

export function getRouteSlot(pathname: string): PageSlot {
  if (
    pathname === '/create' ||
    pathname.startsWith('/create/') ||
    pathname === '/upload' ||
    pathname.startsWith('/upload/')
  ) {
    return ROUTE_SLOTS.create;
  }
  if (pathname === '/search' || pathname.startsWith('/search/')) {
    return ROUTE_SLOTS.search;
  }
  if (FOLDER_PATH_REGEX.test(pathname)) {
    return ROUTE_SLOTS.folder;
  }
  return ROUTE_SLOTS.dashboard;
}

export function extractFolderName(pathname: string): string | null {
  const match = FOLDER_PATH_REGEX.exec(pathname);
  if (!match) {
    return null;
  }
  const raw = match[1];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
