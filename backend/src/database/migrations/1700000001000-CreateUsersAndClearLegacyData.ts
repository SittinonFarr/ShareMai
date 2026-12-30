import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateUsersAndClearLegacyData1700000001000
  implements MigrationInterface
{
  name = 'CreateUsersAndClearLegacyData1700000001000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "users" (
        "id" UUID NOT NULL DEFAULT gen_random_uuid(),
        "google_sub" VARCHAR(255) NOT NULL,
        "email" VARCHAR(320) NOT NULL,
        "display_name" VARCHAR(150) NOT NULL,
        "avatar_url" TEXT NULL,
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT "PK_users_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_users_google_sub" UNIQUE ("google_sub"),
        CONSTRAINT "UQ_users_email" UNIQUE ("email")
      )
    `);

    // Clear legacy anonymous v1 test rows so v2 workspace ownership (owner_id NOT NULL) can be enforced cleanly.
    await queryRunner.query(`DELETE FROM "files"`);
    await queryRunner.query(`DELETE FROM "folders"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "users"`);
  }
}
