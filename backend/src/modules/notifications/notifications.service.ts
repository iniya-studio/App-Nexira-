import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, PrincipalType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { decodeKeysetCursor, encodeKeysetCursor, keysetCursorFilter } from '../../common/pagination/keyset-cursor';

type NotificationOwnerType = 'USER' | 'GUEST';
type NotificationInput = {
  category: 'MATCH' | 'FRIENDS' | 'REWARDS' | 'SYSTEM';
  type: string;
  titleKey: string;
  bodyKey: string;
  payload?: Prisma.InputJsonValue;
  dedupeKey?: string;
};

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async createForPrincipal(
    tx: Prisma.TransactionClient,
    principalType: NotificationOwnerType,
    principalId: string,
    input: NotificationInput,
  ): Promise<void> {
    await tx.notification.createMany({
      data: [{
        ...(principalType === 'USER'
          ? { userId: principalId, guestIdentityId: null }
          : { userId: null, guestIdentityId: principalId }),
        category: input.category,
        type: input.type,
        titleKey: input.titleKey,
        bodyKey: input.bodyKey,
        ...(input.payload === undefined ? {} : { payload: input.payload }),
        ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
      }],
      skipDuplicates: true,
    });
  }

  async createSystemNotification(
    tx: Prisma.TransactionClient,
    principalType: NotificationOwnerType,
    principalId: string,
    input: Omit<NotificationInput, 'category'>,
  ): Promise<void> {
    await this.createForPrincipal(tx, principalType, principalId, {
      ...input,
      category: 'SYSTEM',
    });
  }

  async list(
    principal: AuthenticatedPrincipal,
    options: { unreadOnly?: boolean; limit?: number; cursor?: string } = {},
  ) {
    const limit = Math.min(50, Math.max(1, options.limit ?? 30));
    const cursor = decodeKeysetCursor(options.cursor);
    const owner = this.ownerWhere(principal);
    const cursorFilter = keysetCursorFilter(cursor);
    const where: Prisma.NotificationWhereInput = {
      ...owner,
      ...(options.unreadOnly ? { readAt: null } : {}),
      ...(cursorFilter ? { AND: [cursorFilter] } : {}),
    };
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        ...(options.cursor ? { cursor: { id: options.cursor }, skip: 1 } : {}),
      }),
      this.prisma.notification.count({ where: { ...owner, readAt: null } }),
    ]);
    const hasMore = rows.length > limit;
    const notifications = hasMore ? rows.slice(0, limit) : rows;
    return {
      notifications,
      unreadCount,
      nextCursor: hasMore && notifications.length > 0
        ? encodeKeysetCursor({
            createdAt: notifications[notifications.length - 1].createdAt,
            id: notifications[notifications.length - 1].id,
          })
        : null,
    };
  }

  async getUnreadCount(principal: AuthenticatedPrincipal) {
    const unreadCount = await this.prisma.notification.count({
      where: { ...this.ownerWhere(principal), readAt: null },
    });
    return { unreadCount };
  }

  async markRead(principal: AuthenticatedPrincipal, notificationId: string) {
    const owner = this.ownerWhere(principal);
    await this.prisma.notification.updateMany({
      where: { id: notificationId, ...owner, readAt: null },
      data: { readAt: new Date() },
    });
    const notification = await this.prisma.notification.findFirst({
      where: { id: notificationId, ...owner },
    });
    if (!notification) throw new NotFoundException('Notification not found');
    return notification;
  }

  async markAllRead(principal: AuthenticatedPrincipal) {
    const result = await this.prisma.notification.updateMany({
      where: { ...this.ownerWhere(principal), readAt: null },
      data: { readAt: new Date() },
    });
    return { updatedCount: result.count };
  }

  async remove(principal: AuthenticatedPrincipal, notificationId: string) {
    const result = await this.prisma.notification.deleteMany({
      where: { id: notificationId, ...this.ownerWhere(principal) },
    });
    if (result.count !== 1) throw new NotFoundException('Notification not found');
    return { deleted: true };
  }

  private ownerWhere(principal: AuthenticatedPrincipal): Prisma.NotificationWhereInput {
    return principal.principalType === PrincipalType.USER
      ? { userId: principal.principalId, guestIdentityId: null }
      : { guestIdentityId: principal.principalId, userId: null };
  }
}
