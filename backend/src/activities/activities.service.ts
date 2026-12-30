import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  ActivityAction,
  DEFAULT_ACTIVITY_LIMIT,
  MAX_ACTIVITY_LIMIT,
} from '../common/constants';
import { FolderActivityEntity } from '../database/entities/folder-activity.entity';
import { FolderEntity } from '../database/entities/folder.entity';
import { NotificationsService } from '../notifications/notifications.service';

export interface TrackableFolderRef {
  id: string;
  name: string;
  ownerId: string;
  ownerEmail?: string | null;
  trackActivity: boolean;
}

export function toTrackableFolderRef(
  folder: Pick<FolderEntity, 'id' | 'name' | 'ownerId' | 'trackActivity'> & {
    owner?: { email?: string | null } | null;
  },
  fallbackOwnerEmail?: string,
): TrackableFolderRef {
  return {
    id: folder.id,
    name: folder.name,
    ownerId: folder.ownerId,
    ownerEmail: folder.owner?.email ?? fallbackOwnerEmail ?? null,
    trackActivity: Boolean(folder.trackActivity),
  };
}

export interface RecordActivityInput {
  action: ActivityAction;
  actorUserId?: string | null;
  actorEmail: string;
  fileId?: string | null;
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

export interface FolderActivityItem {
  id: string;
  folderId: string;
  fileId: string | null;
  actorUserId: string | null;
  actorEmail: string;
  action: ActivityAction;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface FolderActivitiesResult {
  trackActivity: boolean;
  activities: FolderActivityItem[];
}

const OWNER_NOTIFY_ACTIONS = new Set<ActivityAction>([
  'ROOM_VIEWED',
  'GUEST_UNLOCKED',
  'ACCESS_DENIED',
  'MEMBER_LEFT',
  'FILE_UPLOADED',
  'FILE_UPDATED',
  'FILE_DELETED',
  'FILE_DOWNLOADED',
  'FILE_PREVIEWED',
]);

function describeActivityForOwner(
  folderName: string,
  actorEmail: string,
  action: ActivityAction,
  metadata: Record<string, unknown>,
): { title: string; message: string } {
  const fileName =
    typeof metadata.fileName === 'string'
      ? metadata.fileName
      : typeof metadata.originalName === 'string'
        ? metadata.originalName
        : null;

  switch (action) {
    case 'ROOM_VIEWED':
      return {
        title: `Activity in ${folderName}`,
        message: `${actorEmail} opened the room.`,
      };
    case 'GUEST_UNLOCKED':
      return {
        title: `Guest unlocked ${folderName}`,
        message: `${actorEmail} unlocked the room as a guest VIEWER.`,
      };
    case 'ACCESS_DENIED':
      return {
        title: `Failed access attempt in ${folderName}`,
        message: `${actorEmail} entered an invalid Guest Password.`,
      };
    case 'MEMBER_LEFT':
      return {
        title: `Member left ${folderName}`,
        message: `${actorEmail} left the room.`,
      };
    case 'FILE_UPLOADED':
      return {
        title: `File uploaded in ${folderName}`,
        message: fileName
          ? `${actorEmail} uploaded "${fileName}".`
          : `${actorEmail} uploaded a file.`,
      };
    case 'FILE_UPDATED':
      return {
        title: `File updated in ${folderName}`,
        message: fileName
          ? `${actorEmail} updated "${fileName}".`
          : `${actorEmail} updated a file.`,
      };
    case 'FILE_DELETED':
      return {
        title: `File moved to Trash in ${folderName}`,
        message: fileName
          ? `${actorEmail} moved "${fileName}" to Trash.`
          : `${actorEmail} moved a file to Trash.`,
      };
    case 'FILE_DOWNLOADED':
      return {
        title: `File downloaded in ${folderName}`,
        message: fileName
          ? `${actorEmail} downloaded "${fileName}".`
          : `${actorEmail} downloaded a file.`,
      };
    case 'FILE_PREVIEWED':
      return {
        title: `File previewed in ${folderName}`,
        message: fileName
          ? `${actorEmail} previewed "${fileName}".`
          : `${actorEmail} previewed a file.`,
      };
    default:
      return {
        title: `Activity in ${folderName}`,
        message: `${actorEmail} performed ${action}.`,
      };
  }
}

function toActivityItem(entity: FolderActivityEntity): FolderActivityItem {
  return {
    id: entity.id,
    folderId: entity.folderId,
    fileId: entity.fileId ?? null,
    actorUserId: entity.actorUserId ?? null,
    actorEmail: entity.actorEmail,
    action: entity.action,
    ipAddress: entity.ipAddress ?? null,
    metadata: entity.metadata ?? {},
    createdAt: new Date(entity.createdAt).toISOString(),
  };
}

@Injectable()
export class ActivitiesService {
  constructor(
    @InjectRepository(FolderActivityEntity)
    private readonly activityRepository: Repository<FolderActivityEntity>,
    private readonly notificationsService: NotificationsService,
  ) {}

  async recordActivity(
    folder: TrackableFolderRef,
    input: RecordActivityInput,
  ): Promise<FolderActivityItem | null> {
    if (!folder.trackActivity) {
      return null;
    }

    const normalizedActorEmail = input.actorEmail.trim().toLowerCase();
    const metadata = input.metadata ?? {};

    const entity = this.activityRepository.create({
      folderId: folder.id,
      fileId: input.fileId ?? null,
      actorUserId: input.actorUserId ?? null,
      actorEmail: normalizedActorEmail,
      action: input.action,
      ipAddress: input.ipAddress ? input.ipAddress.slice(0, 64) : null,
      metadata,
    });
    const saved = await this.activityRepository.save(entity);

    const normalizedOwnerEmail = folder.ownerEmail?.trim().toLowerCase();
    const isOwnerActor =
      (input.actorUserId && input.actorUserId === folder.ownerId) ||
      (normalizedOwnerEmail && normalizedActorEmail === normalizedOwnerEmail);

    if (
      normalizedOwnerEmail &&
      !isOwnerActor &&
      OWNER_NOTIFY_ACTIONS.has(input.action)
    ) {
      const { title, message } = describeActivityForOwner(
        folder.name,
        normalizedActorEmail,
        input.action,
        metadata,
      );
      await this.notificationsService.createNotification({
        recipientEmail: normalizedOwnerEmail,
        folderId: folder.id,
        folderName: folder.name,
        type: 'ROOM_ACTIVITY',
        title,
        message,
      });
    }

    return toActivityItem(saved);
  }

  async listFolderActivities(
    folder: Pick<FolderEntity, 'id' | 'trackActivity'>,
    limit = DEFAULT_ACTIVITY_LIMIT,
  ): Promise<FolderActivitiesResult> {
    if (!folder.trackActivity) {
      return {
        trackActivity: false,
        activities: [],
      };
    }

    const parsedLimit = Number.isFinite(limit) ? Math.floor(limit) : DEFAULT_ACTIVITY_LIMIT;
    const take = Math.max(1, Math.min(parsedLimit, MAX_ACTIVITY_LIMIT));

    const rows = await this.activityRepository.find({
      where: { folderId: folder.id },
      order: { createdAt: 'DESC' },
      take,
    });

    return {
      trackActivity: true,
      activities: rows.map(toActivityItem),
    };
  }
}
