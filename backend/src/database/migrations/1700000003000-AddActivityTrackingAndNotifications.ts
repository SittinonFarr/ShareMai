import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddActivityTrackingAndNotifications1700000003000
  implements MigrationInterface
{
  name = 'AddActivityTrackingAndNotifications1700000003000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "folders"
        ADD COLUMN IF NOT EXISTS "track_activity" BOOLEAN NOT NULL DEFAULT FALSE
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "folder_activities" (
        "id" UUID NOT NULL DEFAULT gen_random_uuid(),
        "folder_id" UUID NOT NULL,
        "file_id" UUID NULL,
        "actor_user_id" UUID NULL,
        "actor_email" VARCHAR(320) NOT NULL,
        "action" VARCHAR(40) NOT NULL,
        "ip_address" VARCHAR(64) NULL,
        "metadata" JSONB NOT NULL DEFAULT '{}'::jsonb,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_folder_activities_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_folder_activities_folder_id"
          FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_folder_activities_file_id"
          FOREIGN KEY ("file_id") REFERENCES "files"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_folder_activities_actor_user_id"
          FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_folder_activities_folder_id"
      ON "folder_activities" ("folder_id")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_folder_activities_folder_created_at"
      ON "folder_activities" ("folder_id", "created_at" DESC)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "notifications" (
        "id" UUID NOT NULL DEFAULT gen_random_uuid(),
        "recipient_email" VARCHAR(320) NOT NULL,
        "folder_id" UUID NULL,
        "folder_name" VARCHAR(100) NULL,
        "type" VARCHAR(40) NOT NULL,
        "title" VARCHAR(160) NOT NULL,
        "message" VARCHAR(500) NOT NULL,
        "is_read" BOOLEAN NOT NULL DEFAULT FALSE,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_notifications_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_notifications_folder_id"
          FOREIGN KEY ("folder_id") REFERENCES "folders"("id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_notifications_recipient_email"
      ON "notifications" ("recipient_email")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_notifications_recipient_created_at"
      ON "notifications" ("recipient_email", "created_at" DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "notifications"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "folder_activities"`);
    await queryRunner.query(`
      ALTER TABLE "folders"
        DROP COLUMN IF EXISTS "track_activity"
    `);
  }
}
