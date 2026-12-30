import { MigrationInterface, QueryRunner } from 'typeorm';

export class UpgradeWorkspacesAndFolderMembers1700000002000
  implements MigrationInterface
{
  name = 'UpgradeWorkspacesAndFolderMembers1700000002000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Ensure no legacy anonymous rows remain before enforcing NOT NULL owner_id / uploaded_by_user_id.
    await queryRunner.query(`DELETE FROM "files"`);
    await queryRunner.query(`DELETE FROM "folders"`);

    // Upgrade folders table for permanent collaborative workspaces
    await queryRunner.query(`
      DROP INDEX IF EXISTS "idx_folders_expires_at"
    `);
    await queryRunner.query(`
      ALTER TABLE "folders"
        DROP CONSTRAINT IF EXISTS "CHK_folders_ttl_minutes",
        DROP COLUMN IF EXISTS "ttl_minutes",
        DROP COLUMN IF EXISTS "expires_at",
        ALTER COLUMN "password_hash" DROP NOT NULL,
        ADD COLUMN IF NOT EXISTS "description" VARCHAR(500) NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS "owner_id" UUID NOT NULL,
        ADD COLUMN IF NOT EXISTS "is_searchable" BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    `);
    await queryRunner.query(`
      ALTER TABLE "folders"
        ADD CONSTRAINT "FK_folders_owner_id"
          FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE,
        ADD CONSTRAINT "CHK_folders_searchable_password"
          CHECK (NOT "is_searchable" OR "password_hash" IS NOT NULL)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_folders_owner_id"
      ON "folders" ("owner_id")
    `);

    // Upgrade files table for uploader attribution, description, updated_at, and 10 MB per-file limit
    await queryRunner.query(`
      ALTER TABLE "files"
        DROP CONSTRAINT IF EXISTS "CHK_files_size_bytes",
        ADD COLUMN IF NOT EXISTS "uploaded_by_user_id" UUID NOT NULL,
        ADD COLUMN IF NOT EXISTS "description" VARCHAR(500) NOT NULL DEFAULT '',
        ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    `);
    await queryRunner.query(`
      ALTER TABLE "files"
        ADD CONSTRAINT "FK_files_uploaded_by_user_id"
          FOREIGN KEY ("uploaded_by_user_id") REFERENCES "users"("id"),
        ADD CONSTRAINT "CHK_files_size_bytes"
          CHECK ("size_bytes" > 0 AND "size_bytes" <= 10485760)
    `);

    // Create folder_members table supporting pre-signup email invitations
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "folder_members" (
        "id" UUID NOT NULL DEFAULT gen_random_uuid(),
        "folder_id" UUID NOT NULL,
        "email" VARCHAR(320) NOT NULL,
        "user_id" UUID NULL,
        "role" VARCHAR(16) NOT NULL,
        "invited_by_user_id" UUID NOT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_folder_members_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_folder_members_folder_email" UNIQUE ("folder_id", "email"),
        CONSTRAINT "FK_folder_members_folder_id"
          FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_folder_members_user_id"
          FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_folder_members_invited_by_user_id"
          FOREIGN KEY ("invited_by_user_id") REFERENCES "users"("id"),
        CONSTRAINT "CHK_folder_members_role"
          CHECK ("role" IN ('EDITOR', 'VIEWER'))
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_folder_members_folder_id"
      ON "folder_members" ("folder_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_folder_members_email"
      ON "folder_members" ("email")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_folder_members_user_id"
      ON "folder_members" ("user_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "folder_members"`);

    await queryRunner.query(`DELETE FROM "files"`);
    await queryRunner.query(`DELETE FROM "folders"`);

    await queryRunner.query(`
      ALTER TABLE "files"
        DROP CONSTRAINT IF EXISTS "FK_files_uploaded_by_user_id",
        DROP CONSTRAINT IF EXISTS "CHK_files_size_bytes",
        DROP COLUMN IF EXISTS "uploaded_by_user_id",
        DROP COLUMN IF EXISTS "description",
        DROP COLUMN IF EXISTS "updated_at"
    `);
    await queryRunner.query(`
      ALTER TABLE "files"
        ADD CONSTRAINT "CHK_files_size_bytes"
          CHECK ("size_bytes" > 0 AND "size_bytes" <= 5242880)
    `);

    await queryRunner.query(`
      DROP INDEX IF EXISTS "idx_folders_owner_id"
    `);
    await queryRunner.query(`
      ALTER TABLE "folders"
        DROP CONSTRAINT IF EXISTS "FK_folders_owner_id",
        DROP CONSTRAINT IF EXISTS "CHK_folders_searchable_password",
        DROP COLUMN IF EXISTS "description",
        DROP COLUMN IF EXISTS "owner_id",
        DROP COLUMN IF EXISTS "is_searchable",
        DROP COLUMN IF EXISTS "updated_at",
        ALTER COLUMN "password_hash" SET NOT NULL,
        ADD COLUMN "ttl_minutes" SMALLINT NOT NULL DEFAULT 5,
        ADD COLUMN "expires_at" TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '5 minutes'
    `);
    await queryRunner.query(`
      ALTER TABLE "folders"
        ADD CONSTRAINT "CHK_folders_ttl_minutes"
          CHECK ("ttl_minutes" IN (1, 2, 5, 10))
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_folders_expires_at"
      ON "folders" ("expires_at")
    `);
  }
}
