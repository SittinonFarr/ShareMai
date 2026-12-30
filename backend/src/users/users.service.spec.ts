import { IsNull, Repository } from 'typeorm';
import { FolderMemberEntity } from '../database/entities/folder-member.entity';
import { UserEntity } from '../database/entities/user.entity';
import { UsersService } from './users.service';

function createInMemoryUsersRepo() {
  const rows: UserEntity[] = [];
  let seq = 1;

  const repo = {
    findOne: jest.fn(async ({ where }: { where: Partial<UserEntity> }) => {
      return (
        rows.find((row) =>
          Object.entries(where).every(
            ([k, v]) => row[k as keyof UserEntity] === v,
          ),
        ) ?? null
      );
    }),
    create: jest.fn((data: Partial<UserEntity>) => {
      const now = new Date();
      return {
        id: `user-${seq++}`,
        googleSub: data.googleSub ?? '',
        email: data.email ?? '',
        displayName: data.displayName ?? '',
        avatarUrl: data.avatarUrl ?? null,
        createdAt: now,
        updatedAt: now,
      } as UserEntity;
    }),
    save: jest.fn(async (entity: UserEntity) => {
      const idx = rows.findIndex((row) => row.id === entity.id);
      entity.updatedAt = new Date();
      if (idx >= 0) {
        rows[idx] = entity;
      } else {
        rows.push(entity);
      }
      return entity;
    }),
  };

  return {
    repo: repo as unknown as Repository<UserEntity>,
    rows,
  };
}

describe('UsersService', () => {
  it('creates a new user with lowercase normalized email', async () => {
    const { repo, rows } = createInMemoryUsersRepo();
    const service = new UsersService(repo);

    const user = await service.upsertUser({
      googleSub: 'google-sub-123',
      email: '  Alice.Example@Gmail.COM ',
      displayName: '  Alice Wonderland  ',
      avatarUrl: 'https://example.com/alice.png',
    });

    expect(rows).toHaveLength(1);
    expect(user.googleSub).toBe('google-sub-123');
    expect(user.email).toBe('alice.example@gmail.com');
    expect(user.displayName).toBe('Alice Wonderland');
    expect(user.avatarUrl).toBe('https://example.com/alice.png');
  });

  it('is idempotent when upserting the same Google user repeatedly and updates profile fields', async () => {
    const { repo, rows } = createInMemoryUsersRepo();
    const service = new UsersService(repo);

    const first = await service.upsertUser({
      googleSub: 'google-sub-123',
      email: 'alice@gmail.com',
      displayName: 'Alice Old',
      avatarUrl: null,
    });
    const second = await service.upsertUser({
      googleSub: 'google-sub-123',
      email: 'ALICE@gmail.com',
      displayName: 'Alice New',
      avatarUrl: 'https://example.com/new.png',
    });

    expect(rows).toHaveLength(1);
    expect(second.id).toBe(first.id);
    expect(second.displayName).toBe('Alice New');
    expect(second.avatarUrl).toBe('https://example.com/new.png');
  });

  it('derives displayName from email local part when displayName is blank', async () => {
    const { repo } = createInMemoryUsersRepo();
    const service = new UsersService(repo);

    const user = await service.upsertUser({
      googleSub: 'dev:bob@sharemai.local',
      email: 'bob@sharemai.local',
      displayName: '   ',
      avatarUrl: null,
    });

    expect(user.displayName).toBe('bob');
  });

  it('backfills pending pre-signup folder_members invitations matching the user email on login', async () => {
    const { repo } = createInMemoryUsersRepo();
    const memberRepo = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    } as unknown as Repository<FolderMemberEntity>;
    const service = new UsersService(repo, memberRepo);

    const user = await service.upsertUser({
      googleSub: 'dev:bob@sharemai.local',
      email: 'BOB@ShareMai.local',
      displayName: 'Bob',
      avatarUrl: null,
    });

    expect(memberRepo.update).toHaveBeenCalledWith(
      { email: 'bob@sharemai.local', userId: IsNull() },
      { userId: user.id },
    );
  });
});
