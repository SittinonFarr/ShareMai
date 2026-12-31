import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddFileInspectionFields1700000005000
  implements MigrationInterface
{
  name = 'AddFileInspectionFields1700000005000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "files"
        ADD COLUMN IF NOT EXISTS "preview_snippet" TEXT NULL,
        ADD COLUMN IF NOT EXISTS "scan_reason" VARCHAR(255) NULL,
        ADD COLUMN IF NOT EXISTS "sha256" CHAR(64) NULL,
        ADD COLUMN IF NOT EXISTS "scanned_at" TIMESTAMPTZ NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "files"
        DROP COLUMN IF EXISTS "scanned_at",
        DROP COLUMN IF EXISTS "sha256",
        DROP COLUMN IF EXISTS "scan_reason",
        DROP COLUMN IF EXISTS "preview_snippet"
    `);
  }
}
