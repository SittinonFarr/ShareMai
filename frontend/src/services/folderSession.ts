const SESSION_KEY_PREFIX = 'tempdrive:folder-token:';

export function saveFolderToken(folderName: string, token: string): void {
  try {
    sessionStorage.setItem(`${SESSION_KEY_PREFIX}${folderName}`, token);
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
}

export function getFolderToken(folderName: string): string | null {
  try {
    return sessionStorage.getItem(`${SESSION_KEY_PREFIX}${folderName}`);
  } catch {
    return null;
  }
}

export function clearFolderToken(folderName: string): void {
  try {
    sessionStorage.removeItem(`${SESSION_KEY_PREFIX}${folderName}`);
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
}
