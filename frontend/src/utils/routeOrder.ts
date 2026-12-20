export const ROUTE_SLOTS = {
  upload: 0,
  search: 1,
  folder: 2,
} as const;

export type PageSlot = (typeof ROUTE_SLOTS)[keyof typeof ROUTE_SLOTS];

const FOLDER_PATH_REGEX = /^\/folder\/([^/]+)\/?$/;

export function getRouteSlot(pathname: string): PageSlot {
  if (pathname === '/upload' || pathname.startsWith('/upload/')) {
    return ROUTE_SLOTS.upload;
  }
  if (FOLDER_PATH_REGEX.test(pathname)) {
    return ROUTE_SLOTS.folder;
  }
  return ROUTE_SLOTS.search;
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
