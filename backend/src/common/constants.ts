export const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
export const MAX_FILES_PER_FOLDER = 5;
export const ALLOWED_TTL_MINUTES = [1, 2, 5, 10] as const;
export type TtlMinutes = (typeof ALLOWED_TTL_MINUTES)[number];

export const FOLDER_NAME_REGEX = /^[a-zA-Z0-9_-]{3,100}$/;
export const BCRYPT_COST = 10;
export const MIN_FOLDER_JWT_TTL_SECONDS = 5;
export const DOWNLOAD_URL_EXPIRES_IN_SECONDS = 60;
export const LOCAL_DOWNLOAD_TOKEN_PURPOSE = 'local-download';
