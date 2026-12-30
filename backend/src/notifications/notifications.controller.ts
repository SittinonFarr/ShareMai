import {
  Controller,
  Get,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  RequestWithUserAuth,
  UserJwtGuard,
} from '../common/guards/user-jwt.guard';
import {
  InboxListResult,
  MarkAllReadResult,
  MarkNotificationReadResult,
  NotificationsService,
} from './notifications.service';

@Controller('notifications')
@UseGuards(UserJwtGuard)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  async listNotifications(
    @Req() req: RequestWithUserAuth,
  ): Promise<InboxListResult> {
    return this.notificationsService.listForUser(req.user!.email);
  }

  @Patch('read-all')
  async markAllAsRead(
    @Req() req: RequestWithUserAuth,
  ): Promise<MarkAllReadResult> {
    return this.notificationsService.markAllAsRead(req.user!.email);
  }

  @Patch(':id/read')
  async markAsRead(
    @Req() req: RequestWithUserAuth,
    @Param('id', new ParseUUIDPipe({ errorHttpStatusCode: HttpStatus.NOT_FOUND }))
    id: string,
  ): Promise<MarkNotificationReadResult> {
    return this.notificationsService.markAsRead(req.user!.email, id);
  }
}
