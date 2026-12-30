import {
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Repository } from 'typeorm';
import { ROOM_GUEST_TOKEN_PURPOSE, RoomRole } from '../constants';
import { computePasswordVersion } from '../room-file.util';
import { FolderMemberEntity } from '../../database/entities/folder-member.entity';
import { FolderEntity } from '../../database/entities/folder.entity';
import {
  ALLOW_TRASHED_ROOM_KEY,
  REQUIRED_ROOM_ROLES_KEY,
  RequestWithRoomAccess,
  RoomAccessGuard,
} from './room-access.guard';

describe('RoomAccessGuard', () => {
  const jwtService = new JwtService({ secret: 'room-guard-test-secret' });
  let reflector: { getAllAndOverride: jest.Mock };
  let folderRepo: { findOne: jest.Mock };
  let memberRepo: { findOne: jest.Mock };
  let guard: RoomAccessGuard;

  function makeContext(options: {
    user?: { userId: string; email: string };
    folderName?: string;
    roomToken?: string;
    requiredRoles?: RoomRole[];
    allowTrashedRoom?: boolean;
  }) {
    reflector.getAllAndOverride.mockImplementation((key: string) => {
      if (key === REQUIRED_ROOM_ROLES_KEY) return options.requiredRoles;
      if (key === ALLOW_TRASHED_ROOM_KEY) return options.allowTrashedRoom;
      return undefined;
    });
    const request: Partial<RequestWithRoomAccess> = {
      user: options.user,
      params: options.folderName ? { name: options.folderName } : {},
      headers: options.roomToken ? { 'x-room-token': options.roomToken } : {},
    };
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
      getHandler: () => 'handler',
      getClass: () => 'class',
    } as unknown as ExecutionContext;
    return { context, request };
  }

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    folderRepo = { findOne: jest.fn() };
    memberRepo = { findOne: jest.fn().mockResolvedValue(null) };
    guard = new RoomAccessGuard(
      reflector as unknown as Reflector,
      jwtService,
      folderRepo as unknown as Repository<FolderEntity>,
      memberRepo as unknown as Repository<FolderMemberEntity>,
    );
  });

  it('rejects requests without an authenticated user with 401', async () => {
    const { context } = makeContext({ folderName: 'alpha' });
    await expect(guard.canActivate(context)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('returns 404 when room does not exist', async () => {
    folderRepo.findOne.mockResolvedValueOnce(null);
    const { context } = makeContext({
      user: { userId: 'u1', email: 'alice@sharemai.local' },
      folderName: 'missing_room',
    });
    await expect(guard.canActivate(context)).rejects.toThrow(NotFoundException);
  });

  it('grants OWNER direct access without a room token', async () => {
    folderRepo.findOne.mockResolvedValueOnce({
      id: 'f1',
      name: 'alpha',
      ownerId: 'u1',
      isSearchable: false,
    });
    const { context, request } = makeContext({
      user: { userId: 'u1', email: 'alice@sharemai.local' },
      folderName: 'alpha',
      requiredRoles: ['OWNER'],
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.roomAccess).toMatchObject({
      role: 'OWNER',
      accessType: 'owner',
      memberId: null,
    });
  });

  it('grants invited member direct access matched by email even before userId backfill', async () => {
    folderRepo.findOne.mockResolvedValueOnce({
      id: 'f1',
      name: 'private_team',
      ownerId: 'u-owner',
      isSearchable: false,
    });
    memberRepo.findOne.mockResolvedValueOnce({
      id: 'm1',
      folderId: 'f1',
      email: 'bob@sharemai.local',
      userId: null,
      role: 'EDITOR',
    });

    const { context, request } = makeContext({
      user: { userId: 'u-bob', email: 'Bob@ShareMai.local' },
      folderName: 'private_team',
      requiredRoles: ['OWNER', 'EDITOR'],
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.roomAccess).toMatchObject({
      role: 'EDITOR',
      accessType: 'member',
      memberId: 'm1',
    });
  });

  it('rejects EDITOR with 403 on OWNER-only endpoints', async () => {
    folderRepo.findOne.mockResolvedValueOnce({
      id: 'f1',
      name: 'team_room',
      ownerId: 'u-owner',
      isSearchable: false,
    });
    memberRepo.findOne.mockResolvedValueOnce({
      id: 'm1',
      folderId: 'f1',
      email: 'bob@sharemai.local',
      userId: 'u-bob',
      role: 'EDITOR',
    });

    const { context } = makeContext({
      user: { userId: 'u-bob', email: 'bob@sharemai.local' },
      folderName: 'team_room',
      requiredRoles: ['OWNER'],
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('returns 404 to non-members on Private rooms even with a guest token', async () => {
    folderRepo.findOne.mockResolvedValueOnce({
      id: 'f1',
      name: 'secret_room',
      ownerId: 'u-owner',
      isSearchable: false,
    });
    const guestToken = jwtService.sign(
      {
        purpose: ROOM_GUEST_TOKEN_PURPOSE,
        userId: 'u-outsider',
        folderId: 'f1',
        folderName: 'secret_room',
        role: 'VIEWER',
      },
      { expiresIn: 3600 },
    );

    const { context } = makeContext({
      user: { userId: 'u-outsider', email: 'outsider@sharemai.local' },
      folderName: 'secret_room',
      roomToken: guestToken,
    });

    await expect(guard.canActivate(context)).rejects.toThrow(NotFoundException);
  });

  it('grants VIEWER guest access to searchable room with valid X-Room-Token and blocks mutations with 403', async () => {
    const hash = '$2a$10$validsearchablepasswordhash';
    folderRepo.findOne.mockResolvedValue({
      id: 'f1',
      name: 'public_docs',
      ownerId: 'u-owner',
      isSearchable: true,
      passwordHash: hash,
    });
    const guestToken = jwtService.sign(
      {
        purpose: ROOM_GUEST_TOKEN_PURPOSE,
        userId: 'u-guest',
        folderId: 'f1',
        folderName: 'public_docs',
        role: 'VIEWER',
        pwdVersion: computePasswordVersion(hash),
      },
      { expiresIn: 3600 },
    );

    const readCtx = makeContext({
      user: { userId: 'u-guest', email: 'guest@sharemai.local' },
      folderName: 'public_docs',
      roomToken: guestToken,
    });
    await expect(guard.canActivate(readCtx.context)).resolves.toBe(true);
    expect(readCtx.request.roomAccess).toMatchObject({
      role: 'VIEWER',
      accessType: 'guest',
    });

    const mutateCtx = makeContext({
      user: { userId: 'u-guest', email: 'guest@sharemai.local' },
      folderName: 'public_docs',
      roomToken: guestToken,
      requiredRoles: ['OWNER', 'EDITOR'],
    });
    await expect(guard.canActivate(mutateCtx.context)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects old guest X-Room-Token with 403 immediately after Guest Password is rotated', async () => {
    const oldHash = '$2a$10$oldpasswordhashvalue123';
    const newHash = '$2a$10$newrotatedpasswordhash9';
    folderRepo.findOne.mockResolvedValueOnce({
      id: 'f1',
      name: 'public_docs',
      ownerId: 'u-owner',
      isSearchable: true,
      passwordHash: newHash,
    });

    const staleToken = jwtService.sign(
      {
        purpose: ROOM_GUEST_TOKEN_PURPOSE,
        userId: 'u-guest',
        folderId: 'f1',
        folderName: 'public_docs',
        role: 'VIEWER',
        pwdVersion: computePasswordVersion(oldHash),
      },
      { expiresIn: 3600 },
    );

    const { context } = makeContext({
      user: { userId: 'u-guest', email: 'guest@sharemai.local' },
      folderName: 'public_docs',
      roomToken: staleToken,
    });
    await expect(guard.canActivate(context)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects cross-room, cross-user, or wrong-purpose X-Room-Token with 403', async () => {
    const hash = '$2a$10$roomapasswordhash123456';
    folderRepo.findOne.mockResolvedValue({
      id: 'f1',
      name: 'room_a',
      ownerId: 'u-owner',
      isSearchable: true,
      passwordHash: hash,
    });

    const wrongRoomToken = jwtService.sign(
      {
        purpose: ROOM_GUEST_TOKEN_PURPOSE,
        userId: 'u-guest',
        folderId: 'f2',
        folderName: 'room_b',
        role: 'VIEWER',
        pwdVersion: computePasswordVersion(hash),
      },
      { expiresIn: 3600 },
    );
    const wrongUserToken = jwtService.sign(
      {
        purpose: ROOM_GUEST_TOKEN_PURPOSE,
        userId: 'u-other',
        folderId: 'f1',
        folderName: 'room_a',
        role: 'VIEWER',
        pwdVersion: computePasswordVersion(hash),
      },
      { expiresIn: 3600 },
    );
    const userSessionToken = jwtService.sign(
      {
        purpose: 'user-session',
        sub: 'u-guest',
        email: 'guest@sharemai.local',
      },
      { expiresIn: 3600 },
    );

    for (const token of [wrongRoomToken, wrongUserToken, userSessionToken]) {
      const { context } = makeContext({
        user: { userId: 'u-guest', email: 'guest@sharemai.local' },
        folderName: 'room_a',
        roomToken: token,
      });
      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });

  it('returns 404 for trashed rooms to all users on normal routes and to non-owners even on @AllowTrashedRoom() routes', async () => {
    folderRepo.findOne.mockResolvedValue({
      id: 'f1',
      name: 'trashed_room',
      ownerId: 'u1',
      isSearchable: true,
      deletedAt: new Date(),
    });

    const normalCtx = makeContext({
      user: { userId: 'u1', email: 'alice@sharemai.local' },
      folderName: 'trashed_room',
    });
    await expect(guard.canActivate(normalCtx.context)).rejects.toThrow(
      NotFoundException,
    );

    const outsiderRestoreCtx = makeContext({
      user: { userId: 'u-outsider', email: 'outsider@sharemai.local' },
      folderName: 'trashed_room',
      requiredRoles: ['OWNER'],
      allowTrashedRoom: true,
    });
    await expect(guard.canActivate(outsiderRestoreCtx.context)).rejects.toThrow(
      NotFoundException,
    );

    const ownerRestoreCtx = makeContext({
      user: { userId: 'u1', email: 'alice@sharemai.local' },
      folderName: 'trashed_room',
      requiredRoles: ['OWNER'],
      allowTrashedRoom: true,
    });
    await expect(guard.canActivate(ownerRestoreCtx.context)).resolves.toBe(
      true,
    );
  });

  it('emits structured ACCESS_DENIED JSON logs on cross-room token failures', async () => {
    const warnSpy = jest
      .spyOn(console, 'warn')
      .mockImplementation(() => undefined);

    try {
      const hash = '$2a$10$roomapasswordhash123456';
      folderRepo.findOne.mockResolvedValue({
        id: 'f1',
        name: 'room_a',
        ownerId: 'u-owner',
        isSearchable: true,
        passwordHash: hash,
      });

      const crossRoomToken = jwtService.sign(
        {
          purpose: ROOM_GUEST_TOKEN_PURPOSE,
          userId: 'u-guest',
          folderId: 'f2',
          folderName: 'room_b',
          role: 'VIEWER',
          pwdVersion: computePasswordVersion(hash),
        },
        { expiresIn: 3600 },
      );

      const { context } = makeContext({
        user: { userId: 'u-guest', email: 'guest@sharemai.local' },
        folderName: 'room_a',
        roomToken: crossRoomToken,
      });
      await expect(guard.canActivate(context)).rejects.toThrow(
        ForbiddenException,
      );

      expect(warnSpy).toHaveBeenCalled();
      const logPayload = JSON.parse(
        warnSpy.mock.calls[warnSpy.mock.calls.length - 1][0] as string,
      ) as Record<string, unknown>;
      expect(logPayload).toMatchObject({
        severity: 'WARNING',
        context: 'RoomAccessGuard',
        event: 'ACCESS_DENIED',
        reason: 'CROSS_ROOM_TOKEN_DENIED',
        folderName: 'room_a',
        actorEmail: 'guest@sharemai.local',
      });
    } finally {
      warnSpy.mockRestore();
    }
  });
});
