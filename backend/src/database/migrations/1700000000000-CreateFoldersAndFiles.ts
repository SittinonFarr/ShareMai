import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateFoldersAndFiles1700000000000 implements MigrationInterface {
  name = 'CreateFoldersAndFiles1700000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "folders" (
        "id" UUID NOT NULL DEFAULT gen_random_uuid(),
        "name" VARCHAR(100) NOT NULL UNIQUE,
        "password_hash" TEXT NOT NULL,
        "ttl_minutes" SMALLINT NOT NULL,
        "expires_at" TIMESTAMPTZ NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_folders_id" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_folders_ttl_minutes" CHECK ("ttl_minutes" IN (1, 2, 5, 10))
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_folders_expires_at"
      ON "folders" ("expires_at")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "files" (
        "id" UUID NOT NULL DEFAULT gen_random_uuid(),
        "folder_id" UUID NOT NULL,
        "original_name" VARCHAR(255) NOT NULL,
        "storage_key" TEXT NOT NULL,
        "mime_type" VARCHAR(120) NOT NULL,
        "size_bytes" INTEGER NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_files_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_files_folder_id" FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE CASCADE,
        CONSTRAINT "CHK_files_size_bytes" CHECK ("size_bytes" > 0 AND "size_bytes" <= 5242880)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_files_folder_id"
      ON "files" ("folder_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "files"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "folders"`);
  }
}
