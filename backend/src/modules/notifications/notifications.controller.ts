import { BadRequestException, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../identity/access-token.guard';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { NotificationsService } from './notifications.service';

type PrincipalRequest = { principal: AuthenticatedPrincipal };

@Controller('notifications')
@UseGuards(AccessTokenGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @Req() request: PrincipalRequest,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    if (unreadOnly !== undefined && !['true', 'false'].includes(unreadOnly)) {
      throw new BadRequestException('unreadOnly must be true or false');
    }
    const parsedLimit = limit === undefined ? 30 : Number(limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50) {
      throw new BadRequestException('limit must be between 1 and 50');
    }
    return this.notifications.list(request.principal, {
      unreadOnly: unreadOnly === 'true',
      limit: parsedLimit,
      cursor,
    });
  }

  @Get('unread-count')
  getUnreadCount(@Req() request: PrincipalRequest) {
    return this.notifications.getUnreadCount(request.principal);
  }

  @Patch(':notificationId/read')
  markRead(
    @Req() request: PrincipalRequest,
    @Param('notificationId', new ParseUUIDPipe()) notificationId: string,
  ) {
    return this.notifications.markRead(request.principal, notificationId);
  }

  @Post('read-all')
  markAllRead(@Req() request: PrincipalRequest) {
    return this.notifications.markAllRead(request.principal);
  }

  @Delete(':notificationId')
  remove(
    @Req() request: PrincipalRequest,
    @Param('notificationId', new ParseUUIDPipe()) notificationId: string,
  ) {
    return this.notifications.remove(request.principal, notificationId);
  }
}
