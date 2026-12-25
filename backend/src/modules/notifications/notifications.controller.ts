import { BadRequestException, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../identity/access-token.guard';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { NotificationsService } from './notifications.service';
import { SocialRateLimitService } from '../../common/rate-limit/social-rate-limit.service';

type PrincipalRequest = { principal: AuthenticatedPrincipal };

@Controller('notifications')
@UseGuards(AccessTokenGuard)
export class NotificationsController {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly rateLimit: SocialRateLimitService,
  ) {}

  @Get()
  async list(
    @Req() request: PrincipalRequest,
    @Query('unreadOnly') unreadOnly?: string,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    await this.rateLimit.enforce('notifications.list', request.principal, 30, 60);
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
  async getUnreadCount(@Req() request: PrincipalRequest) {
    await this.rateLimit.enforce('notifications.unread-count', request.principal, 30, 60);
    return this.notifications.getUnreadCount(request.principal);
  }

  @Patch(':notificationId/read')
  async markRead(
    @Req() request: PrincipalRequest,
    @Param('notificationId', new ParseUUIDPipe()) notificationId: string,
  ) {
    await this.rateLimit.enforce('notifications.mark-read', request.principal, 60, 60);
    return this.notifications.markRead(request.principal, notificationId);
  }

  @Post('read-all')
  async markAllRead(@Req() request: PrincipalRequest) {
    await this.rateLimit.enforce('notifications.read-all', request.principal, 10, 60);
    return this.notifications.markAllRead(request.principal);
  }

  @Delete(':notificationId')
  async remove(
    @Req() request: PrincipalRequest,
    @Param('notificationId', new ParseUUIDPipe()) notificationId: string,
  ) {
    await this.rateLimit.enforce('notifications.delete', request.principal, 20, 60);
    return this.notifications.remove(request.principal, notificationId);
  }
}
