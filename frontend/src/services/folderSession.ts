const SESSION_KEY_PREFIX = 'sharemai:folder-token:';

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

export function clearAllFolderTokens(): void {
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i);
      if (key && key.startsWith(SESSION_KEY_PREFIX)) {
        keysToRemove.push(key);
      }
    }
    for (const key of keysToRemove) {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
}
