# Role & Operating Rules
You are the lead full-stack and cloud engineer building **TempDrive**, an ephemeral, anonymous file-sharing web application built for local Docker development and Google Cloud Platform (GCP) deployment.

## Execution Rules
- Treat this document as the strict Single Source of Truth. Do not alter business rules, limits, TTL presets, or tech stack without explicit confirmation.
- Before writing application code, output a concise **phased implementation plan** (Phase 1: Monorepo & Docker Compose -> Phase 2: Backend Modules, Migrations & Tests -> Phase 3: Frontend Pages -> Phase 4: Production Dockerfiles & GCP Deployment Runbook) and wait for approval to proceed phase-by-phase.
- Never enable TypeORM `synchronize: true` in production.
- Never commit secrets, `.env`, or GCP JSON credential files.

---

# 1. Functional Specification & Business Rules

## Actors & Flows
- **Authentication:** None. Neither Sender (A) nor Receiver (B) logs in.
- **Sender (A) — One-Shot Folder Creation:**
  - Inputs: `name` (plain text, NOT hashed, trimmed, `3–100` chars, regex `^[a-zA-Z0-9_-]{3,100}$`), `password` (min 4 chars, hashed with `bcrypt` cost 10), `ttlMinutes` (strict enum: `1 | 2 | 5 | 10`), `files` (1 to 5 files).
  - Hard limits: max **5 MB per file** (`5,242,880` bytes), max **5 files per folder** (max 25 MB total payload, staying under Cloud Run's 32 MB HTTP/1.1 request limit).
  - Creation is **one-shot and immutable**: once created, A cannot add/delete files or extend TTL.
  - TTL countdown (`expires_at = NOW() + ttlMinutes`) is computed server-side **after** file uploads succeed, right before DB commit.
  - Duplicate folder name handling:
    - If an active folder (`expires_at > NOW()`) with the same `name` exists -> return `409 Conflict`.
    - If an expired folder (`expires_at <= NOW()`) with the same `name` still exists in DB -> purge its storage objects and DB row first, then create the new folder.
  - Rollback guarantee: if any file upload or DB write fails mid-request, delete all already-uploaded storage keys in `catch`.
- **Receiver (B) — Search, Unlock & Download:**
  - No public folder listing exists.
  - B searches exact folder `name` -> backend checks existence + `expires_at > NOW()`. Never expose file metadata before password verification.
  - B submits `password` -> backend verifies `bcrypt` hash -> issues a **folder-scoped JWT** whose `exp` matches the folder's remaining lifetime (minimum 5s).
  - B views folder contents + live countdown timer and downloads files individually via 60-second signed download URLs.
  - All downloads MUST enforce `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` (never render user uploads inline).

---

# 2. Tech Stack & Repository Layout

- **Frontend:** React + TypeScript + Vite (SPA), served via Nginx (`nginx:alpine`, port `8080`) in production.
- **Backend:** NestJS + TypeScript + TypeORM + PostgreSQL.
- **Local Environment:** `docker-compose.yml` (`postgres:16-alpine`, `backend`, `frontend`) using a **Local Disk Storage Adapter** (100% offline capable, no GCP keys required).
- **Production Environment (GCP — Region: `us-central1`):**
  - Frontend & Backend: Cloud Run
  - Database: Cloud SQL for PostgreSQL (`db-f1-micro`, Free Trial)
  - Storage: Cloud Storage (Private Bucket in `us-central1` for Always Free 5 GB)
  - Cleanup Cron: Cloud Scheduler (`* * * * *`)
  - Registry & Secrets: Artifact Registry (multi-stage slim images) + Secret Manager

```text
.
├── docker-compose.yml
├── .env.example
├── backend/
│   ├── Dockerfile                # Multi-stage prod build (node:20-alpine, non-root)
│   ├── Dockerfile.dev
│   ├── .dockerignore
│   └── src/
│       ├── config/               # Env validation
│       ├── database/             # TypeORM DataSource & migrations
│       ├── folders/              # FoldersModule
│       ├── files/                # FilesModule
│       ├── storage/              # StorageModule (StorageProvider + Local & GCS adapters)
│       ├── cleanup/              # CleanupModule
│       └── common/               # FolderJwtGuard, CleanupAuthGuard, sanitizers, filters
├── frontend/
│   ├── Dockerfile                # Multi-stage build (node:20-alpine -> nginx:alpine, port 8080)
│   ├── Dockerfile.dev
│   ├── .dockerignore
│   ├── nginx.conf                # SPA fallback (try_files $uri /index.html)
│   └── src/
│       ├── pages/
│       │   ├── SearchPage.tsx
│       │   ├── UploadPage.tsx
│       │   └── FolderPage.tsx
│       ├── components/           # CountdownTimer, FileDropzone, Layout/Navbar
│       └── services/api.ts
└── deploy/
    └── gcp-deploy.md             # Exact gcloud CLI deploy + teardown runbook
```

---

# 3. Database Schema (PostgreSQL + TypeORM)

Use TypeORM entities and explicit migrations (`synchronize: false` in production).

## Table: `folders`
- `id`: `UUID` PK (`gen_random_uuid()`)
- `name`: `VARCHAR(100)` `NOT NULL` `UNIQUE`
- `password_hash`: `TEXT` `NOT NULL`
- `ttl_minutes`: `SMALLINT` `NOT NULL` (`CHECK (ttl_minutes IN (1, 2, 5, 10))`)
- `expires_at`: `TIMESTAMPTZ` `NOT NULL` (indexed: `idx_folders_expires_at`)
- `created_at`: `TIMESTAMPTZ` `NOT NULL` `DEFAULT NOW()`

## Table: `files`
- `id`: `UUID` PK (`gen_random_uuid()`)
- `folder_id`: `UUID` `NOT NULL` FK -> `folders(id)` `ON DELETE CASCADE` (indexed)
- `original_name`: `VARCHAR(255)` `NOT NULL` (sanitized: strip path separators and control chars)
- `storage_key`: `TEXT` `NOT NULL` (`folders/<folderId>/<fileUuid>-<safeName>`)
- `mime_type`: `VARCHAR(120)` `NOT NULL`
- `size_bytes`: `INTEGER` `NOT NULL` (`CHECK (size_bytes > 0 AND size_bytes <= 5242880)`)
- `created_at`: `TIMESTAMPTZ` `NOT NULL` `DEFAULT NOW()`

## Connection Modes
TypeORM must support both:
- **TCP (Local Docker):** `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD`, `DB_NAME`
- **Unix Socket (Cloud Run + Cloud SQL):** When `DB_SOCKET_PATH` (e.g., `/cloudsql/PROJECT:us-central1:INSTANCE`) is set, connect via `host: DB_SOCKET_PATH`.

---

# 4. Storage Abstraction (`StorageModule`)

Inject via NestJS DI token `STORAGE_PROVIDER`, switched by `STORAGE_DRIVER=local|gcs`.

```ts
export interface StorageProvider {
  upload(key: string, buffer: Buffer, mimeType: string): Promise<void>;
  getDownloadUrl(key: string, originalName: string, expiresInSeconds: number): Promise<string>;
  deleteObjects(keys: string[]): Promise<void>;
}
```

- **`LocalStorageProvider` (`STORAGE_DRIVER=local`):**
  - Writes to `LOCAL_STORAGE_DIR` (Docker volume).
  - `getDownloadUrl()` signs a 60s JWT (`{ storageKey, originalName, purpose: 'local-download' }`) and returns `${PUBLIC_API_URL}/api/files/local-download?token=<jwt>`.
  - Local download endpoint verifies JWT, validates resolved file path stays strictly within `LOCAL_STORAGE_DIR` (prevent path traversal), and streams with `Content-Disposition: attachment; filename="..."` and `X-Content-Type-Options: nosniff`.
- **`GcsStorageProvider` (`STORAGE_DRIVER=gcs`):**
  - Uses `@google-cloud/storage` with Application Default Credentials targeting `GCS_BUCKET_NAME`.
  - `getDownloadUrl()` returns a GCS V4 Signed URL (`action: 'read'`, 60s expiry, `responseDisposition: attachment; filename="..."`).
  - `deleteObjects()` deletes all keys idempotently (ignore `404` missing objects).

---

# 5. API Contract (`/api` prefix)

Enable global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`.

| Method | Endpoint | Auth | Spec |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Returns `200 { status: "ok" }`. |
| `POST` | `/api/folders` | Public (Rate-limited) | `multipart/form-data`: `name`, `password`, `ttlMinutes` (`1\|2\|5\|10`), `files` (1–5 files, <= 5 MB each). Enforce duplicate/expired-name rule, hash password, upload files, save Folder + Files transactionally with rollback on error. Returns `201 { folderName, ttlMinutes, expiresAt, fileCount }`. |
| `GET` | `/api/folders/:name/exists` | Public | Checks `name` and `expires_at > NOW()`. Returns `200 { exists: true, expiresAt }` or `404`. Never return file list. |
| `POST` | `/api/folders/:name/verify` | Public (Rate-limited) | Body `{ password }`. Checks active folder (`expires_at > NOW()`) and `bcrypt.compare`. Returns `404` if missing/expired, `401` if wrong password, `200 { accessToken, expiresAt }` on success. JWT payload: `{ folderId, folderName }`. |
| `GET` | `/api/folders/:name/files` | `Bearer <JWT>` | `FolderJwtGuard` verifies JWT signature, expiration, and `token.folderName === :name`. Queries DB with `expires_at > NOW()`. Returns `404` if expired, else `200 { folderName, expiresAt, files: [{ id, originalName, mimeType, sizeBytes }] }`. |
| `GET` | `/api/folders/:name/files/:fileId/download` | `Bearer <JWT>` | `FolderJwtGuard` + `expires_at > NOW()` + verifies `fileId` belongs to folder. Returns `200 { downloadUrl, expiresInSeconds: 60 }`. |
| `GET` | `/api/files/local-download` | Query `token` | Active only when `STORAGE_DRIVER=local`. Verifies signed download token and streams file as attachment. |
| `POST` | `/api/internal/cleanup` | Header `X-Cleanup-Secret` | Constant-time compare against `CLEANUP_SECRET`. Finds all folders where `expires_at <= NOW()`. For each: **delete storage objects first**, then delete `folders` row (`CASCADE` deletes `files`). Returns `200 { deletedFolders, deletedFiles }`. |

---

# 6. Dual-Layer Expiration (TTL)

1. **Layer 1 — Instant Logical Expiration:** Every folder query (`exists`, `verify`, `files`, `download`) filters `expires_at > NOW()`. Expired folders immediately return `404`.
2. **Layer 2 — Physical Deletion:**
   - **Production:** Cloud Scheduler invokes `POST /api/internal/cleanup` every 1 minute with `X-Cleanup-Secret`.
   - **Local Dev:** NestJS `@Cron(CronExpression.EVERY_MINUTE)` active only when `ENABLE_LOCAL_CRON=true`, calling the same cleanup service method.

---

# 7. Frontend Specification (React + TypeScript)

Required pages (strictly separated):
- **`SearchPage.tsx` (`/` and `/search`):**
  - Exact folder name input -> `GET /api/folders/:name/exists`.
  - If found -> prompt password -> `POST /api/folders/:name/verify`.
  - Store `accessToken` in `sessionStorage` keyed by folder name -> navigate to `/folder/:name`.
  - Navigation link to `/upload`. Clear inline error messages for not found / expired / wrong password.
- **`UploadPage.tsx` (`/upload`):**
  - Inputs: Folder Name, Password (show/hide toggle), TTL Preset selector (`1`, `2`, `5`, `10` min), Multi-file Dropzone/Picker.
  - Client-side validation: 1–5 files, <= 5 MB per file, show file sizes and validation errors before submit.
  - Show upload progress. On success, display copyable summary (folder name + live expiration countdown) and reset option.
- **`FolderPage.tsx` (`/folder/:name`):**
  - Reads token from `sessionStorage`; if missing or API returns `401`/`404`, redirects to `/search` with notice.
  - Live `mm:ss` countdown synced to `expiresAt`; locks UI and clears token at `00:00`.
  - Lists files (name, formatted size) with individual Download buttons calling `/download` and initiating download via `downloadUrl`.

---

# 8. Security Hardening

- `@nestjs/throttler`: Global `60 req/min/IP`; stricter limits on `POST /api/folders` (`5/min/IP`) and `POST /api/folders/:name/verify` (`10/min/IP`).
- `helmet()` enabled; strict CORS restricted to `FRONTEND_ORIGIN`.
- Multer limits enforced: `{ fileSize: 5 * 1024 * 1024, files: 5 }`.
- Sanitize `original_name` before storing and before interpolating into `Content-Disposition` headers.

---

# 9. Docker & GCP Deployment Artifacts

## Local `docker-compose.yml`
- `postgres`: `postgres:16-alpine` with healthcheck and named volume.
- `backend`: depends on healthy `postgres`, mounts local storage volume, `STORAGE_DRIVER=local`, `ENABLE_LOCAL_CRON=true`.
- `frontend`: Vite dev server connected to backend API.

## Production Dockerfiles
- Multi-stage `alpine` builds, non-root runtime user, `.dockerignore` excluding `node_modules` and test artifacts.
- `backend/Dockerfile`: builds TS, installs prod-only deps (`npm ci --omit=dev`), exposes `$PORT` (default `8080`).
- `frontend/Dockerfile`: builds Vite with `VITE_API_BASE_URL` build arg, serves via `nginx:alpine` on port `8080`.

## `deploy/gcp-deploy.md`
Provide exact, copy-ready `gcloud` CLI commands for:
1. Project/region setup locked to `us-central1` and enabling required APIs (`run`, `sqladmin`, `storage`, `cloudscheduler`, `artifactregistry`, `secretmanager`, `iamcredentials`).
2. Creating private GCS bucket in `us-central1` + creating Backend Cloud Run Service Account with `roles/storage.objectAdmin`, `roles/cloudsql.client`, `roles/secretmanager.secretAccessor`, and `roles/iam.serviceAccountTokenCreator` (required for keyless GCS V4 Signed URLs on Cloud Run).
3. Creating Cloud SQL PostgreSQL (`db-f1-micro`), DB, user, and running TypeORM migrations.
4. Creating secrets in Secret Manager (`DB_PASSWORD`, `JWT_SECRET`, `CLEANUP_SECRET`).
5. Creating Artifact Registry repo with a cleanup policy keeping only the latest 2–3 images (to stay within 0.5 GB Always Free limit).
6. Building/pushing images and deploying Backend (`--memory 512Mi --min-instances 0 --max-instances 2 --add-cloudsql-instances ...`) and Frontend (`--min-instances 0`) to Cloud Run.
7. Creating Cloud Scheduler job (`* * * * *`) targeting `POST <BACKEND_URL>/api/internal/cleanup` with `X-Cleanup-Secret`.
8. Full **Teardown** section to delete Cloud SQL, Cloud Run, Scheduler, Bucket, and Registry after project evaluation.

---

# 10. Verification & Acceptance Criteria

1. **Automated Backend Tests (Jest + Supertest):**
   - Rejects files > 5 MB or > 5 files.
   - Rejects invalid TTL values outside `1, 2, 5, 10`.
   - Rejects active duplicate folder name (`409`); permits reusing name of an expired folder after purging it.
   - Rejects wrong password (`401`); valid password returns folder-scoped JWT that cannot access a different folder (`403`/`401`).
   - Logical expiration immediately returns `404` on `/exists`, `/verify`, `/files`, `/download`.
   - Cleanup deletes storage objects before DB rows; upload/DB failure triggers storage rollback.
2. **Local E2E Verification:** `docker compose up --build` starts cleanly; full A -> B flow + 1-minute expiry works end-to-end.
3. **Production Build Verification:** Both production Dockerfiles build cleanly with minimal image size.