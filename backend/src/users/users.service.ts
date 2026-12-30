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

  async findByEmail(email: string): Promise<UserEntity | null> {
    return this.usersRepository.findOne({
      where: { email: email.trim().toLowerCase() },
    });
  }

  async upsertUser(input: UpsertUserInput): Promise<UserEntity> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const normalizedSub = input.googleSub.trim();
    const normalizedName = (
      input.displayName.trim() || normalizedEmail.split('@')[0] || 'User'
    ).slice(0, 150);
    const normalizedAvatar = input.avatarUrl?.trim() || null;

    const existing =
      (await this.usersRepository.findOne({
        where: { googleSub: normalizedSub },
      })) ??
      (await this.usersRepository.findOne({
        where: { email: normalizedEmail },
      }));

    if (existing) {
      existing.googleSub = normalizedSub;
      existing.email = normalizedEmail;
      existing.displayName = normalizedName;
      existing.avatarUrl = normalizedAvatar;
      return this.usersRepository.save(existing);
    }

    const created = this.usersRepository.create({
      googleSub: normalizedSub,
      email: normalizedEmail,
      displayName: normalizedName,
      avatarUrl: normalizedAvatar,
    });

    try {
      return await this.usersRepository.save(created);
    } catch (err) {
      if (!isUniqueViolation(err)) {
        throw err;
      }
      const raced =
        (await this.usersRepository.findOne({
          where: { googleSub: normalizedSub },
        })) ??
        (await this.usersRepository.findOne({
          where: { email: normalizedEmail },
        }));
      if (!raced) {
        throw err;
      }
      raced.googleSub = normalizedSub;
      raced.email = normalizedEmail;
      raced.displayName = normalizedName;
      raced.avatarUrl = normalizedAvatar;
      return this.usersRepository.save(raced);
    }
  }
}
