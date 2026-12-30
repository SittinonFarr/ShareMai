import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSoftDeleteTrashColumns1700000004000
  implements MigrationInterface
{
  name = 'AddSoftDeleteTrashColumns1700000004000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "folders"
        ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS "purge_after" TIMESTAMPTZ NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_folders_purge_after"
      ON "folders" ("purge_after")
    `);

    await queryRunner.query(`
      ALTER TABLE "files"
        ADD COLUMN IF NOT EXISTS "preview_key" TEXT NULL,
        ADD COLUMN IF NOT EXISTS "scan_status" VARCHAR(16) NOT NULL DEFAULT 'VERIFIED',
        ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS "purge_after" TIMESTAMPTZ NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "files"
        DROP CONSTRAINT IF EXISTS "CHK_files_scan_status",
        ADD CONSTRAINT "CHK_files_scan_status"
          CHECK ("scan_status" IN ('SCANNING', 'VERIFIED', 'QUARANTINED'))
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_files_purge_after"
      ON "files" ("purge_after")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_files_purge_after"`);
    await queryRunner.query(`
      ALTER TABLE "files"
        DROP CONSTRAINT IF EXISTS "CHK_files_scan_status",
        DROP COLUMN IF EXISTS "preview_key",
        DROP COLUMN IF EXISTS "scan_status",
        DROP COLUMN IF EXISTS "deleted_at",
        DROP COLUMN IF EXISTS "purge_after"
    `);

    await queryRunner.query(`DROP INDEX IF EXISTS "idx_folders_purge_after"`);
    await queryRunner.query(`
      ALTER TABLE "folders"
        DROP COLUMN IF EXISTS "deleted_at",
        DROP COLUMN IF EXISTS "purge_after"
    `);
  }
}
