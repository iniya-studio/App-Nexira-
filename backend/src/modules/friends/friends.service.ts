import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { FriendRequestStatus, PrincipalType, UserStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { NotificationsService } from '../notifications/notifications.service';
import { decodeKeysetCursor, encodeKeysetCursor, keysetCursorFilter } from '../../common/pagination/keyset-cursor';

const USER_CARD = { id: true, username: true, displayName: true } as const;

@Injectable()
export class FriendsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(principal: AuthenticatedPrincipal, options: { limit?: number; cursor?: string } = {}) {
    const userId = this.requireUser(principal);
    const limit = Math.min(50, Math.max(1, options.limit ?? 30));
    const cursor = decodeKeysetCursor(options.cursor);
    const cursorFilter = keysetCursorFilter(cursor);
    const rows = await this.prisma.friendship.findMany({
      where: { userId, ...(cursorFilter ? { AND: [cursorFilter] } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { friend: { select: USER_CARD } },
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      friends: page.map(({ friend, createdAt }) => ({ ...friend, since: createdAt })),
      nextCursor: hasMore && page.length > 0
        ? encodeKeysetCursor({ createdAt: page[page.length - 1].createdAt, id: page[page.length - 1].id })
        : null,
    };
  }

  async search(principal: AuthenticatedPrincipal, rawQuery: string) {
    const userId = this.requireUser(principal);
    const query = typeof rawQuery === 'string' ? rawQuery.trim().replace(/^@/, '') : '';
    if (query.length < 2 || query.length > 32) {
      throw new BadRequestException('Search query must contain 2 to 32 characters');
    }
    const users = await this.prisma.user.findMany({
      where: {
        status: UserStatus.ACTIVE,
        id: { not: userId },
        OR: [
          { username: { contains: query, mode: 'insensitive' } },
          { displayName: { contains: query, mode: 'insensitive' } },
        ],
        AND: [
          { friendships: { none: { friendUserId: userId } } },
          { friendOf: { none: { userId } } },
          { sentFriendBlocks: { none: { blockedId: userId } } },
          { receivedFriendBlocks: { none: { blockerId: userId } } },
        ],
      },
      orderBy: [{ username: 'asc' }, { id: 'asc' }],
      take: 20,
      select: USER_CARD,
    });
    return { users };
  }

  async listBlocks(principal: AuthenticatedPrincipal, options: { limit?: number; cursor?: string } = {}) {
    const blockerId = this.requireUser(principal);
    const limit = Math.min(50, Math.max(1, options.limit ?? 30));
    const cursor = decodeKeysetCursor(options.cursor);
    const cursorFilter = keysetCursorFilter(cursor);
    const rows = await this.prisma.friendBlock.findMany({
      where: { blockerId, ...(cursorFilter ? { AND: [cursorFilter] } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: { blocked: { select: USER_CARD } },
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return {
      blocked: page.map(({ blocked, createdAt }) => ({ ...blocked, since: createdAt })),
      nextCursor: hasMore && page.length > 0
        ? encodeKeysetCursor({ createdAt: page[page.length - 1].createdAt, id: page[page.length - 1].id })
        : null,
    };
  }

  async requests(
    principal: AuthenticatedPrincipal,
    options: { limit?: number; incomingCursor?: string; outgoingCursor?: string; direction?: 'incoming' | 'outgoing' } = {},
  ) {
    const userId = this.requireUser(principal);
    const limit = Math.min(50, Math.max(1, options.limit ?? 30));
    const incomingCursor = decodeKeysetCursor(options.incomingCursor);
    const outgoingCursor = decodeKeysetCursor(options.outgoingCursor);
    const incomingFilter = keysetCursorFilter(incomingCursor);
    const outgoingFilter = keysetCursorFilter(outgoingCursor);
    const [incomingRows, outgoingRows] = await Promise.all([
      options.direction === 'outgoing' ? Promise.resolve([]) : this.prisma.friendRequest.findMany({
        where: {
          recipientId: userId,
          status: FriendRequestStatus.PENDING,
          ...(incomingFilter ? { AND: [incomingFilter] } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        include: { sender: { select: USER_CARD } },
      }),
      options.direction === 'incoming' ? Promise.resolve([]) : this.prisma.friendRequest.findMany({
        where: {
          senderId: userId,
          status: FriendRequestStatus.PENDING,
          ...(outgoingFilter ? { AND: [outgoingFilter] } : {}),
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        include: { recipient: { select: USER_CARD } },
      }),
    ]);
    const incomingHasMore = incomingRows.length > limit;
    const outgoingHasMore = outgoingRows.length > limit;
    const incoming = incomingHasMore ? incomingRows.slice(0, limit) : incomingRows;
    const outgoing = outgoingHasMore ? outgoingRows.slice(0, limit) : outgoingRows;
    return {
      incoming: incoming.map(({ sender, ...request }) => ({ ...request, user: sender })),
      outgoing: outgoing.map(({ recipient, ...request }) => ({ ...request, user: recipient })),
      incomingNextCursor: incomingHasMore && incoming.length > 0
        ? encodeKeysetCursor({ createdAt: incoming[incoming.length - 1].createdAt, id: incoming[incoming.length - 1].id })
        : null,
      outgoingNextCursor: outgoingHasMore && outgoing.length > 0
        ? encodeKeysetCursor({ createdAt: outgoing[outgoing.length - 1].createdAt, id: outgoing[outgoing.length - 1].id })
        : null,
    };
  }

  async sendRequest(principal: AuthenticatedPrincipal, rawUsername: string) {
    const senderId = this.requireUser(principal);
    const username = rawUsername.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,32}$/.test(username)) throw new BadRequestException('Username is invalid');
    const recipient = await this.prisma.user.findFirst({
      where: { username, status: UserStatus.ACTIVE },
      select: USER_CARD,
    });
    if (!recipient) throw new NotFoundException('Player not found');
    if (recipient.id === senderId) throw new BadRequestException('You cannot add yourself');

    return this.prisma.$transaction(async (tx) => {
      // Serialize every send involving either owner before checking global
      // outgoing/incoming quotas. Stable ordering prevents owner-lock deadlocks.
      const quotaOwnerIds = [senderId, recipient.id].sort();
      for (const ownerId of quotaOwnerIds) {
        const quotaLockKey = `nexira:friend-quota:${ownerId}`;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${quotaLockKey})) IS NULL AS locked`;
      }

      // Keep pair-level serialization for request/block/friendship transitions.
      const pair = [senderId, recipient.id].sort();
      const lockKey = `nexira:friend-pair:${pair[0]}:${pair[1]}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NULL AS locked`;
      const blocked = await tx.friendBlock.findFirst({
        where: { OR: [
          { blockerId: senderId, blockedId: recipient.id },
          { blockerId: recipient.id, blockedId: senderId },
        ] },
        select: { id: true },
      });
      if (blocked) throw new ForbiddenException('Friend requests are unavailable for this player');
      const friendship = await tx.friendship.findFirst({
        where: { userId: senderId, friendUserId: recipient.id }, select: { id: true },
      });
      if (friendship) return { status: 'ALREADY_FRIENDS' as const };
      const reversePending = await tx.friendRequest.findFirst({
        where: { senderId: recipient.id, recipientId: senderId, status: FriendRequestStatus.PENDING },
        select: { id: true },
      });
      if (reversePending) return { status: 'INCOMING_REQUEST' as const, requestId: reversePending.id };
      const pendingCount = await tx.friendRequest.count({
        where: { senderId, status: FriendRequestStatus.PENDING },
      });
      if (pendingCount >= 20) throw new ConflictException('Too many pending friend requests');
      const existing = await tx.friendRequest.findUnique({
        where: { senderId_recipientId: { senderId, recipientId: recipient.id } },
        select: { id: true, status: true },
      });
      if (existing?.status === FriendRequestStatus.PENDING) {
        return { status: 'ALREADY_PENDING' as const, requestId: existing.id };
      }
      const incomingPendingCount = await tx.friendRequest.count({
        where: { recipientId: recipient.id, status: FriendRequestStatus.PENDING },
      });
      if (incomingPendingCount >= 100) throw new ConflictException('This player has too many pending friend requests');
      const request = existing
        ? await tx.friendRequest.update({
            where: { id: existing.id },
            data: { status: FriendRequestStatus.PENDING, createdAt: new Date(), respondedAt: null },
          })
        : await tx.friendRequest.create({ data: { senderId, recipientId: recipient.id } });
      const sender = await tx.user.findUnique({ where: { id: senderId }, select: USER_CARD });
      await this.notifications.createForPrincipal(tx, 'USER', recipient.id, {
        category: 'FRIENDS',
        type: 'FRIEND_REQUEST_RECEIVED',
        titleKey: 'friends.request.title',
        bodyKey: 'friends.request.body',
        payload: {
          requestId: request.id,
          actorUserId: senderId,
          actorUsername: sender?.username ?? '',
          actorDisplayName: sender?.displayName ?? '',
        },
        dedupeKey: `friend-request:${request.id}:${request.createdAt.getTime()}`,
      });
      return { status: 'REQUEST_SENT' as const, requestId: request.id };
    });
  }

  async acceptRequest(principal: AuthenticatedPrincipal, requestId: string) {
    const recipientId = this.requireUser(principal);
    return this.prisma.$transaction(async (tx) => {
      const initial = await tx.friendRequest.findFirst({
        where: { id: requestId, recipientId, status: FriendRequestStatus.PENDING },
        select: { senderId: true },
      });
      if (!initial) throw new NotFoundException('Friend request not found');
      const pair = [recipientId, initial.senderId].sort();
      const lockKey = `nexira:friend-pair:${pair[0]}:${pair[1]}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NULL AS locked`;
      const request = await tx.friendRequest.findFirst({
        where: { id: requestId, recipientId, status: FriendRequestStatus.PENDING },
        include: { sender: { select: USER_CARD } },
      });
      if (!request) throw new NotFoundException('Friend request not found');
      const updated = await tx.friendRequest.updateMany({
        where: { id: requestId, recipientId, status: FriendRequestStatus.PENDING },
        data: { status: FriendRequestStatus.ACCEPTED, respondedAt: new Date() },
      });
      if (updated.count !== 1) throw new ConflictException('Friend request has already been handled');
      await tx.friendship.createMany({
        data: [
          { userId: recipientId, friendUserId: request.senderId },
          { userId: request.senderId, friendUserId: recipientId },
        ],
        skipDuplicates: true,
      });
      const recipient = await tx.user.findUnique({ where: { id: recipientId }, select: USER_CARD });
      await this.notifications.createForPrincipal(tx, 'USER', request.senderId, {
        category: 'FRIENDS',
        type: 'FRIEND_REQUEST_ACCEPTED',
        titleKey: 'friends.accepted.title',
        bodyKey: 'friends.accepted.body',
        payload: {
          friendUserId: recipientId,
          actorUsername: recipient?.username ?? '',
          actorDisplayName: recipient?.displayName ?? '',
        },
        dedupeKey: `friend-accepted:${request.id}:v1`,
      });
      return { status: 'ACCEPTED' as const, friend: recipient };
    });
  }

  async declineRequest(principal: AuthenticatedPrincipal, requestId: string) {
    const userId = this.requireUser(principal);
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.friendRequest.findFirst({
        where: { id: requestId, recipientId: userId, status: FriendRequestStatus.PENDING },
        select: { senderId: true },
      });
      if (!request) throw new NotFoundException('Incoming friend request not found');
      const pair = [userId, request.senderId].sort();
      const lockKey = `nexira:friend-pair:${pair[0]}:${pair[1]}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NULL AS locked`;
      const result = await tx.friendRequest.updateMany({
        where: { id: requestId, recipientId: userId, status: FriendRequestStatus.PENDING },
        data: { status: FriendRequestStatus.DECLINED, respondedAt: new Date() },
      });
      if (result.count !== 1) throw new ConflictException('Friend request has already been handled');
      return { status: 'DECLINED' as const };
    });
  }

  async cancelRequest(principal: AuthenticatedPrincipal, requestId: string) {
    const userId = this.requireUser(principal);
    return this.prisma.$transaction(async (tx) => {
      const request = await tx.friendRequest.findFirst({
        where: { id: requestId, senderId: userId, status: FriendRequestStatus.PENDING },
        select: { recipientId: true },
      });
      if (!request) throw new NotFoundException('Outgoing friend request not found');
      const pair = [userId, request.recipientId].sort();
      const lockKey = `nexira:friend-pair:${pair[0]}:${pair[1]}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NULL AS locked`;
      const result = await tx.friendRequest.updateMany({
        where: { id: requestId, senderId: userId, status: FriendRequestStatus.PENDING },
        data: { status: FriendRequestStatus.CANCELED, respondedAt: new Date() },
      });
      if (result.count !== 1) throw new ConflictException('Friend request has already been handled');
      return { status: 'CANCELED' as const };
    });
  }

  async removeFriend(principal: AuthenticatedPrincipal, friendId: string) {
    const userId = this.requireUser(principal);
    if (userId === friendId) throw new BadRequestException('Invalid friend');
    await this.prisma.$transaction(async (tx) => {
      const pair = [userId, friendId].sort();
      const lockKey = `nexira:friend-pair:${pair[0]}:${pair[1]}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NULL AS locked`;
      const deleted = await tx.friendship.deleteMany({
        where: { OR: [
          { userId, friendUserId: friendId },
          { userId: friendId, friendUserId: userId },
        ] },
      });
      if (deleted.count === 0) throw new NotFoundException('Friend not found');
    });
    return { removed: true };
  }

  async block(principal: AuthenticatedPrincipal, blockedId: string) {
    const blockerId = this.requireUser(principal);
    if (blockerId === blockedId) throw new BadRequestException('You cannot block yourself');
    await this.prisma.$transaction(async (tx) => {
      const pair = [blockerId, blockedId].sort();
      const lockKey = `nexira:friend-pair:${pair[0]}:${pair[1]}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NULL AS locked`;
      const target = await tx.user.findFirst({
        where: { id: blockedId, status: UserStatus.ACTIVE }, select: { id: true },
      });
      if (!target) throw new NotFoundException('Player not found');
      await tx.friendBlock.createMany({ data: [{ blockerId, blockedId }], skipDuplicates: true });
      await tx.friendship.deleteMany({ where: { OR: [
        { userId: blockerId, friendUserId: blockedId },
        { userId: blockedId, friendUserId: blockerId },
      ] } });
      await tx.friendRequest.updateMany({
        where: { status: FriendRequestStatus.PENDING, OR: [
          { senderId: blockerId, recipientId: blockedId },
          { senderId: blockedId, recipientId: blockerId },
        ] },
        data: { status: FriendRequestStatus.DECLINED, respondedAt: new Date() },
      });
    });
    return { blocked: true };
  }

  async unblock(principal: AuthenticatedPrincipal, blockedId: string) {
    const blockerId = this.requireUser(principal);
    await this.prisma.$transaction(async (tx) => {
      // Use the same ordered pair lock as block/request/friendship transitions.
      // This makes concurrent block/unblock operations linearizable per user pair.
      const pair = [blockerId, blockedId].sort();
      const lockKey = `nexira:friend-pair:${pair[0]}:${pair[1]}`;
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NULL AS locked`;
      const result = await tx.friendBlock.deleteMany({ where: { blockerId, blockedId } });
      if (result.count !== 1) throw new NotFoundException('Blocked player not found');
    });
    return { unblocked: true };
  }

  private requireUser(principal: AuthenticatedPrincipal): string {
    if (principal.principalType !== PrincipalType.USER) {
      throw new ForbiddenException('Create a NEXIRA account to use friends');
    }
    return principal.principalId;
  }
}
