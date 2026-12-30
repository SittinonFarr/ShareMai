import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { UserEntity } from '../database/entities/user.entity';

export interface UpsertUserInput {
  googleSub: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

const PG_UNIQUE_VIOLATION = '23505';

function isUniqueViolation(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const maybeDriverErr = err as {
    code?: string;
    driverError?: { code?: string };
  };
  return (
    maybeDriverErr.code === PG_UNIQUE_VIOLATION ||
    maybeDriverErr.driverError?.code === PG_UNIQUE_VIOLATION
  );
}

export function toUserProfile(user: UserEntity): UserProfile {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
  };
}

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly usersRepository: Repository<UserEntity>,
  ) {}

  async findById(id: string): Promise<UserEntity | null> {
    return this.usersRepository.findOne({ where: { id } });
  }

  async upsertUser(input: UpsertUserInput): Promise<UserEntity> {
    const normalized: UpsertUserInput = {
      googleSub: input.googleSub.trim(),
      email: input.email.trim().toLowerCase(),
      displayName: (
        input.displayName.trim() ||
        input.email.trim().toLowerCase().split('@')[0] ||
        'User'
      ).slice(0, 150),
      avatarUrl: input.avatarUrl?.trim() || null,
    };

    const existing = await this.findBySubOrEmail(
      normalized.googleSub,
      normalized.email,
    );
    if (existing) {
      return this.applyProfileAndSave(existing, normalized);
    }

    const created = this.usersRepository.create(normalized);
    try {
      return await this.usersRepository.save(created);
    } catch (err) {
      if (!isUniqueViolation(err)) {
        throw err;
      }
      const raced = await this.findBySubOrEmail(
        normalized.googleSub,
        normalized.email,
      );
      if (!raced) {
        throw err;
      }
      return this.applyProfileAndSave(raced, normalized);
    }
  }

  private async findBySubOrEmail(
    googleSub: string,
    email: string,
  ): Promise<UserEntity | null> {
    return (
      (await this.usersRepository.findOne({ where: { googleSub } })) ??
      (await this.usersRepository.findOne({ where: { email } }))
    );
  }

  private applyProfileAndSave(
    entity: UserEntity,
    profile: UpsertUserInput,
  ): Promise<UserEntity> {
    entity.googleSub = profile.googleSub;
    entity.email = profile.email;
    entity.displayName = profile.displayName;
    entity.avatarUrl = profile.avatarUrl;
    return this.usersRepository.save(entity);
  }
}
