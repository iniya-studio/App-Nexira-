import { Test } from '@nestjs/testing';
import { UnauthorizedException, ValidationPipe } from '@nestjs/common';
import type { ExecutionContext, INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import { FriendRequestStatus, PrincipalType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessTokenGuard } from '../identity/access-token.guard';
import type { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { FriendsController } from './friends.controller';
import { FriendsService } from './friends.service';
import { NotificationsController } from '../notifications/notifications.controller';
import { NotificationsService } from '../notifications/notifications.service';
import { SocialRateLimitService } from '../../common/rate-limit/social-rate-limit.service';

describe('Friends and Notifications ownership HTTP/PostgreSQL integration', () => {
  const prisma = new PrismaService();
  const notifications = new NotificationsService(prisma);
  const friends = new FriendsService(prisma, notifications);
  const principals = new Map<string, AuthenticatedPrincipal>();
  const userIds: string[] = [];
  const guestIds: string[] = [];
  let app: INestApplication;
  let baseUrl: string;

  const guard = {
    canActivate(context: ExecutionContext) {
      const request = context.switchToHttp().getRequest<{
        headers: { authorization?: string };
        principal?: AuthenticatedPrincipal;
      }>();
      const authorization = request.headers.authorization;
      const principal = authorization?.startsWith('Bearer ')
        ? principals.get(authorization.slice(7))
        : undefined;
      if (!principal) throw new UnauthorizedException();
      request.principal = principal;
      return true;
    },
  };

  beforeAll(async () => {
    await prisma.$connect();
    const moduleRef = await Test.createTestingModule({
      controllers: [FriendsController, NotificationsController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: FriendsService, useValue: friends },
        { provide: NotificationsService, useValue: notifications },
        { provide: SocialRateLimitService, useValue: { enforce: jest.fn().mockResolvedValue(undefined) } },
      ],
    }).overrideGuard(AccessTokenGuard).useValue(guard).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }));
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    if (userIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      userIds.length = 0;
    }
    if (guestIds.length) {
      await prisma.guestIdentity.deleteMany({ where: { id: { in: guestIds } } });
      guestIds.length = 0;
    }
    principals.clear();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    if (app) await app.close();
    await prisma.$disconnect();
  });

  async function createUser(prefix = 'sec005') {
    const suffix = randomUUID().replace(/-/g, '').slice(0, 20);
    const user = await prisma.user.create({
      data: {
        username: `${prefix}_${suffix}`,
        displayName: `SEC005 ${prefix}`,
      },
    });
    userIds.push(user.id);
    return user;
  }

  async function createGuest() {
    const guest = await prisma.guestIdentity.create({ data: {} });
    guestIds.push(guest.id);
    return guest;
  }

  function tokenFor(principal: AuthenticatedPrincipal) {
    const token = `integration-${randomUUID()}`;
    principals.set(token, principal);
    return token;
  }

  function userToken(userId: string) {
    return tokenFor({
      principalType: PrincipalType.USER,
      principalId: userId,
      sessionId: randomUUID(),
    });
  }

  async function http(
    path: string,
    token: string,
    method = 'GET',
    body?: unknown,
  ) {
    return fetch(`${baseUrl}/api/v1${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) ?? 'null' }),
    });
  }

  async function createNotification(userId: string, dedupeKey = `sec005-${randomUUID()}`) {
    return prisma.notification.create({
      data: {
        userId,
        category: 'SYSTEM',
        type: 'SEC005_INTEGRATION',
        titleKey: 'integration.title',
        bodyKey: 'integration.body',
        dedupeKey,
      },
    });
  }

  async function waitForAdvisoryLockWaiters(lockKey: string, expectedCount: number) {
    const deadline = Date.now() + 5_000;
    let observedCount = 0;

    while (Date.now() < deadline) {
      const rows = await prisma.$queryRaw<Array<{ count: number }>>`
        SELECT COUNT(*)::int AS count
        FROM pg_locks
        WHERE locktype = 'advisory'
          AND NOT granted
          AND classid::bigint = ((hashtext(${lockKey})::bigint >> 32) & 4294967295)
          AND objsubid = 1
          AND objid::bigint = (hashtext(${lockKey})::bigint & 4294967295)
      `;
      observedCount = rows[0]?.count ?? 0;
      if (observedCount >= expectedCount) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    throw new Error(
      `Expected ${expectedCount} PostgreSQL advisory lock waiters for ${lockKey}, observed ${observedCount}`,
    );
  }

  it('denies guest principals on every Friends HTTP endpoint without mutating data', async () => {
    const owner = await createUser();
    const guest = await createGuest();
    const token = tokenFor({
      principalType: PrincipalType.GUEST,
      principalId: guest.id,
      sessionId: randomUUID(),
    });
    const requestId = randomUUID();
    const targetId = owner.id;
    const calls: Array<[string, string, string?, unknown?]> = [
      ['GET', '/friends'],
      ['GET', '/friends/search?q=player'],
      ['GET', '/friends/blocks'],
      ['GET', '/friends/requests'],
      ['POST', '/friends/requests', undefined, { username: owner.username }],
      ['POST', `/friends/requests/${requestId}/accept`],
      ['POST', `/friends/requests/${requestId}/decline`],
      ['POST', `/friends/requests/${requestId}/cancel`],
      ['DELETE', `/friends/${targetId}`],
      ['POST', `/friends/blocks/${targetId}`],
      ['DELETE', `/friends/blocks/${targetId}`],
    ];

    for (const [method, path, , body] of calls) {
      const response = await http(path, token, method, body);
      expect(response.status).toBe(403);
    }
    expect(await prisma.friendRequest.count()).toBe(0);
    expect(await prisma.friendship.count()).toBe(0);
    expect(await prisma.friendBlock.count()).toBe(0);
  });

  it('isolates notification listing, unread counts, read-all, read and delete by owner', async () => {
    const first = await createUser('notify_a');
    const second = await createUser('notify_b');
    const firstToken = userToken(first.id);
    const secondToken = userToken(second.id);
    const firstNotification = await createNotification(first.id);
    const secondNotification = await createNotification(second.id);

    const list = await http('/notifications', firstToken);
    expect(list.status).toBe(200);
    const listBody = await list.json();
    expect(listBody.notifications.map((item: { id: string }) => item.id))
      .toContain(firstNotification.id);
    expect(listBody.notifications.map((item: { id: string }) => item.id))
      .not.toContain(secondNotification.id);
    const secondList = await http('/notifications', secondToken);
    expect((await secondList.json()).notifications.map((item: { id: string }) => item.id))
      .toContain(secondNotification.id);

    const unread = await http('/notifications/unread-count', firstToken);
    expect(await unread.json()).toEqual({ unreadCount: 1 });

    const foreignRead = await http(`/notifications/${secondNotification.id}/read`, firstToken, 'PATCH');
    expect(foreignRead.status).toBe(404);
    const foreignDelete = await http(`/notifications/${secondNotification.id}`, firstToken, 'DELETE');
    expect(foreignDelete.status).toBe(404);
    expect(await prisma.notification.findUnique({ where: { id: secondNotification.id } }))
      .not.toBeNull();

    const readAll = await http('/notifications/read-all', firstToken, 'POST');
    expect(readAll.status).toBe(201);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: firstNotification.id } })).readAt)
      .toBeInstanceOf(Date);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: secondNotification.id } })).readAt)
      .toBeNull();

    const ownDelete = await http(`/notifications/${firstNotification.id}`, firstToken, 'DELETE');
    expect(ownDelete.status).toBe(200);
    expect(await prisma.notification.findUnique({ where: { id: firstNotification.id } })).toBeNull();
    expect(secondToken).toBeTruthy();
  });

  it('prevents a third user from accepting, declining or canceling another pair\'s request', async () => {
    const sender = await createUser('sender');
    const recipient = await createUser('recipient');
    const outsider = await createUser('outsider');
    const request = await prisma.friendRequest.create({
      data: { senderId: sender.id, recipientId: recipient.id },
    });
    const outsiderToken = userToken(outsider.id);

    for (const action of ['accept', 'decline', 'cancel']) {
      const response = await http(
        `/friends/requests/${request.id}/${action}`,
        outsiderToken,
        'POST',
      );
      expect(response.status).toBe(404);
    }
    expect((await prisma.friendRequest.findUniqueOrThrow({ where: { id: request.id } })).status)
      .toBe(FriendRequestStatus.PENDING);
  });

  it('prevents foreign friend removal and foreign unblock operations', async () => {
    const first = await createUser('friend_a');
    const second = await createUser('friend_b');
    const outsider = await createUser('friend_c');
    await prisma.friendship.createMany({
      data: [
        { userId: first.id, friendUserId: second.id },
        { userId: second.id, friendUserId: first.id },
      ],
    });
    await prisma.friendBlock.create({
      data: { blockerId: first.id, blockedId: second.id },
    });
    const outsiderToken = userToken(outsider.id);

    const remove = await http(`/friends/${second.id}`, outsiderToken, 'DELETE');
    const unblock = await http(`/friends/blocks/${second.id}`, outsiderToken, 'DELETE');
    expect(remove.status).toBe(404);
    expect(unblock.status).toBe(404);
    expect(await prisma.friendship.count({
      where: { OR: [
        { userId: first.id, friendUserId: second.id },
        { userId: second.id, friendUserId: first.id },
      ] },
    })).toBe(2);
    expect(await prisma.friendBlock.count({
      where: { blockerId: first.id, blockedId: second.id },
    })).toBe(1);
  });

  it('rolls back a friend request when notification creation fails inside the transaction', async () => {
    const sender = await createUser('rollback_a');
    const recipient = await createUser('rollback_b');
    const token = userToken(sender.id);
    jest.spyOn(notifications, 'createForPrincipal').mockRejectedValueOnce(
      new Error('forced notification persistence failure'),
    );

    const response = await http('/friends/requests', token, 'POST', { username: recipient.username });
    expect(response.status).toBe(500);
    expect(await prisma.friendRequest.count({
      where: { senderId: sender.id, recipientId: recipient.id },
    })).toBe(0);
    expect(await prisma.notification.count({ where: { userId: recipient.id } })).toBe(0);
  });

  it('serializes concurrent duplicate friend requests and emits one notification', async () => {
    const sender = await createUser('dedupe_a');
    const recipient = await createUser('dedupe_b');
    const token = userToken(sender.id);

    const responses = await Promise.all([
      http('/friends/requests', token, 'POST', { username: recipient.username }),
      http('/friends/requests', token, 'POST', { username: recipient.username }),
    ]);
    expect(responses.every((response) => response.status === 201)).toBe(true);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    expect(bodies[0].requestId).toBe(bodies[1].requestId);
    expect(await prisma.friendRequest.count({
      where: { senderId: sender.id, recipientId: recipient.id, status: FriendRequestStatus.PENDING },
    })).toBe(1);
    expect(await prisma.notification.count({
      where: { userId: recipient.id, type: 'FRIEND_REQUEST_RECEIVED' },
    })).toBe(1);
  });

  it('enforces the sender-wide pending request cap under concurrent requests to different recipients', async () => {
    const sender = await createUser('out_quota');
    const recipients = await Promise.all(
      Array.from({ length: 21 }, () => createUser('out_target')),
    );
    await prisma.friendRequest.createMany({
      data: recipients.slice(0, 19).map((recipient) => ({
        senderId: sender.id,
        recipientId: recipient.id,
      })),
    });
    const token = userToken(sender.id);

    const responses = await Promise.all([
      http('/friends/requests', token, 'POST', { username: recipients[19].username }),
      http('/friends/requests', token, 'POST', { username: recipients[20].username }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await prisma.friendRequest.count({
      where: { senderId: sender.id, status: FriendRequestStatus.PENDING },
    })).toBe(20);
  });

  it('enforces the recipient-wide pending request cap under concurrent requests from different senders', async () => {
    const recipient = await createUser('in_quota');
    const senders = await Promise.all(
      Array.from({ length: 101 }, () => createUser('in_sender')),
    );
    await prisma.friendRequest.createMany({
      data: senders.slice(0, 99).map((sender) => ({
        senderId: sender.id,
        recipientId: recipient.id,
      })),
    });

    const responses = await Promise.all([
      http('/friends/requests', userToken(senders[99].id), 'POST', { username: recipient.username }),
      http('/friends/requests', userToken(senders[100].id), 'POST', { username: recipient.username }),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(await prisma.friendRequest.count({
      where: { recipientId: recipient.id, status: FriendRequestStatus.PENDING },
    })).toBe(100);
  });

  it('allows only one concurrent acceptance and creates exactly one friendship pair', async () => {
    const sender = await createUser('accept_a');
    const recipient = await createUser('accept_b');
    const request = await prisma.friendRequest.create({
      data: { senderId: sender.id, recipientId: recipient.id },
    });
    const token = userToken(recipient.id);

    const responses = await Promise.all([
      http(`/friends/requests/${request.id}/accept`, token, 'POST'),
      http(`/friends/requests/${request.id}/accept`, token, 'POST'),
    ]);
    expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
    expect(responses.filter((response) => response.status === 404)).toHaveLength(1);
    expect(await prisma.friendship.count({
      where: { OR: [
        { userId: sender.id, friendUserId: recipient.id },
        { userId: recipient.id, friendUserId: sender.id },
      ] },
    })).toBe(2);
    expect((await prisma.friendRequest.findUniqueOrThrow({ where: { id: request.id } })).status)
      .toBe(FriendRequestStatus.ACCEPTED);
  });

  it.each([
    ['decline', FriendRequestStatus.DECLINED],
    ['cancel', FriendRequestStatus.CANCELED],
  ] as const)(
    'serializes a concurrent accept versus %s for the same request',
    async (competingAction, expectedStatus) => {
      const sender = await createUser('race_sender');
      const recipient = await createUser('race_recipient');
      const request = await prisma.friendRequest.create({
        data: { senderId: sender.id, recipientId: recipient.id },
      });
      const recipientToken = userToken(recipient.id);
      const competingToken = competingAction === 'decline'
        ? recipientToken
        : userToken(sender.id);

      const responses = await Promise.all([
        http(`/friends/requests/${request.id}/accept`, recipientToken, 'POST'),
        http(`/friends/requests/${request.id}/${competingAction}`, competingToken, 'POST'),
      ]);
      expect(responses.filter((response) => response.status === 201)).toHaveLength(1);
      expect(responses.filter((response) => [404, 409].includes(response.status))).toHaveLength(1);

      const finalRequest = await prisma.friendRequest.findUniqueOrThrow({ where: { id: request.id } });
      expect([FriendRequestStatus.ACCEPTED, expectedStatus]).toContain(finalRequest.status);
      const friendshipCount = await prisma.friendship.count({
        where: { OR: [
          { userId: sender.id, friendUserId: recipient.id },
          { userId: recipient.id, friendUserId: sender.id },
        ] },
      });
      expect(friendshipCount).toBe(finalRequest.status === FriendRequestStatus.ACCEPTED ? 2 : 0);
    },
  );

  it('serializes a block racing with acceptance and leaves no blocked friendship', async () => {
    const blocker = await createUser('block_racer');
    const target = await createUser('block_target');
    const request = await prisma.friendRequest.create({
      data: { senderId: target.id, recipientId: blocker.id },
    });
    const blockerToken = userToken(blocker.id);

    const [acceptResponse, blockResponse] = await Promise.all([
      http(`/friends/requests/${request.id}/accept`, blockerToken, 'POST'),
      http(`/friends/blocks/${target.id}`, blockerToken, 'POST'),
    ]);
    expect([201, 404]).toContain(acceptResponse.status);
    expect(blockResponse.status).toBe(201);
    expect(await prisma.friendBlock.count({
      where: { blockerId: blocker.id, blockedId: target.id },
    })).toBe(1);
    expect(await prisma.friendship.count({
      where: { OR: [
        { userId: blocker.id, friendUserId: target.id },
        { userId: target.id, friendUserId: blocker.id },
      ] },
    })).toBe(0);
    const finalRequest = await prisma.friendRequest.findUniqueOrThrow({ where: { id: request.id } });
    expect([
      FriendRequestStatus.ACCEPTED,
      FriendRequestStatus.DECLINED,
    ]).toContain(finalRequest.status);
  });

  it.each([
    ['block then unblock', 'block-first', 0],
    ['unblock then block', 'unblock-first', 1],
  ] as const)(
    'serializes concurrent block/unblock operations in the order queued: %s',
    async (_scenario, firstOperation, expectedFinalBlocks) => {
      const blocker = await createUser('block_unblock_owner');
      const target = await createUser('block_unblock_target');
      const token = userToken(blocker.id);
      const pair = [blocker.id, target.id].sort();
      const lockKey = `nexira:friend-pair:${pair[0]}:${pair[1]}`;

      // Seed stale rows so the block operation must clean both relationship
      // directions and decline the pending request in either execution order.
      await prisma.friendBlock.create({ data: { blockerId: blocker.id, blockedId: target.id } });
      await prisma.friendship.createMany({
        data: [
          { userId: blocker.id, friendUserId: target.id },
          { userId: target.id, friendUserId: blocker.id },
        ],
      });
      const staleRequest = await prisma.friendRequest.create({
        data: { senderId: target.id, recipientId: blocker.id },
      });

      let releaseLock!: () => void;
      let signalLockAcquired!: () => void;
      const lockReleased = new Promise<void>((resolve) => { releaseLock = resolve; });
      const lockAcquired = new Promise<void>((resolve) => { signalLockAcquired = resolve; });
      const lockHolder = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NULL AS locked`;
        signalLockAcquired();
        await lockReleased;
      });
      const pendingRequests: Promise<Response>[] = [];

      try {
        await lockAcquired;

        // Queue the first HTTP operation behind a real PostgreSQL transaction lock.
        pendingRequests.push(firstOperation === 'block-first'
          ? http(`/friends/blocks/${target.id}`, token, 'POST')
          : http(`/friends/blocks/${target.id}`, token, 'DELETE'));
        await waitForAdvisoryLockWaiters(lockKey, 1);

        // Only queue the second operation after PostgreSQL confirms the first is waiting.
        pendingRequests.push(firstOperation === 'block-first'
          ? http(`/friends/blocks/${target.id}`, token, 'DELETE')
          : http(`/friends/blocks/${target.id}`, token, 'POST'));
        await waitForAdvisoryLockWaiters(lockKey, 2);

        releaseLock();
        const [firstResponse, secondResponse] = await Promise.all(pendingRequests);
        const blockResponse = firstOperation === 'block-first' ? firstResponse : secondResponse;
        const unblockResponse = firstOperation === 'block-first' ? secondResponse : firstResponse;
        expect(blockResponse.status).toBe(201);
        expect(unblockResponse.status).toBe(200);

        expect(await prisma.friendBlock.count({
          where: { blockerId: blocker.id, blockedId: target.id },
        })).toBe(expectedFinalBlocks);
        expect(await prisma.friendship.count({
          where: { OR: [
            { userId: blocker.id, friendUserId: target.id },
            { userId: target.id, friendUserId: blocker.id },
          ] },
        })).toBe(0);
        expect((await prisma.friendRequest.findUniqueOrThrow({ where: { id: staleRequest.id } })).status)
          .toBe(FriendRequestStatus.DECLINED);
      } finally {
        releaseLock();
        await Promise.allSettled(pendingRequests);
        await lockHolder;
      }
    },
    15_000,
  );

  it('bounds Friends, Blocks and both pending-request directions with stable keyset cursors', async () => {
    const owner = await createUser('page_social_owner');
    const token = userToken(owner.id);
    const friendUsers = await Promise.all(Array.from({ length: 5 }, () => createUser('page_friend')));
    const blockUsers = await Promise.all(Array.from({ length: 5 }, () => createUser('page_blocked')));
    const incomingSenders = await Promise.all(Array.from({ length: 5 }, () => createUser('page_incoming')));
    const outgoingRecipients = await Promise.all(Array.from({ length: 5 }, () => createUser('page_outgoing')));

    const sharedCreatedAt = new Date(Date.now() - 10_000);
    for (let index = 0; index < 5; index += 1) {
      const createdAt = sharedCreatedAt;
      await prisma.friendship.create({
        data: { userId: owner.id, friendUserId: friendUsers[index].id, createdAt },
      });
      await prisma.friendBlock.create({
        data: { blockerId: owner.id, blockedId: blockUsers[index].id, createdAt },
      });
      await prisma.friendRequest.create({
        data: { senderId: incomingSenders[index].id, recipientId: owner.id, createdAt },
      });
      await prisma.friendRequest.create({
        data: { senderId: owner.id, recipientId: outgoingRecipients[index].id, createdAt },
      });
    }

    const firstFriendsResponse = await http('/friends?limit=2', token);
    expect(firstFriendsResponse.status).toBe(200);
    const firstFriends = await firstFriendsResponse.json();
    expect(firstFriends.friends).toHaveLength(2);
    expect(firstFriends.nextCursor).toBeTruthy();

    const removedFriendId = firstFriends.friends[1].id;
    await prisma.friendship.deleteMany({
      where: { userId: owner.id, friendUserId: removedFriendId },
    });
    const newlyAddedFriend = await createUser('page_new_friend');
    await prisma.friendship.create({
      data: { userId: owner.id, friendUserId: newlyAddedFriend.id, createdAt: new Date(Date.now() + 5_000) },
    });

    expect((await http('/friends?limit=51', token)).status).toBe(400);
    expect((await http('/friends?limit=2&cursor=invalid-cursor', token)).status).toBe(400);

    const secondFriendsResponse = await http(
      `/friends?limit=2&cursor=${encodeURIComponent(firstFriends.nextCursor)}`,
      token,
    );
    const secondFriends = await secondFriendsResponse.json();
    expect(secondFriends.friends).toHaveLength(2);
    expect(secondFriends.friends.map((item: { id: string }) => item.id))
      .not.toContain(removedFriendId);
    expect(secondFriends.friends.map((item: { id: string }) => item.id))
      .not.toContain(newlyAddedFriend.id);
    expect(secondFriends.friends.some((item: { id: string }) =>
      firstFriends.friends.some((first: { id: string }) => first.id === item.id),
    )).toBe(false);

    const firstBlocksResponse = await http('/friends/blocks?limit=2', token);
    const firstBlocks = await firstBlocksResponse.json();
    expect(firstBlocks.blocked).toHaveLength(2);
    expect(firstBlocks.nextCursor).toBeTruthy();
    const secondBlocksResponse = await http(
      `/friends/blocks?limit=2&cursor=${encodeURIComponent(firstBlocks.nextCursor)}`,
      token,
    );
    const secondBlocks = await secondBlocksResponse.json();
    expect(secondBlocks.blocked).toHaveLength(2);
    expect(secondBlocks.blocked.some((item: { id: string }) =>
      firstBlocks.blocked.some((first: { id: string }) => first.id === item.id),
    )).toBe(false);

    const firstRequestsResponse = await http('/friends/requests?limit=2', token);
    const firstRequests = await firstRequestsResponse.json();
    expect(firstRequests.incoming).toHaveLength(2);
    expect(firstRequests.outgoing).toHaveLength(2);
    expect(firstRequests.incomingNextCursor).toBeTruthy();
    expect(firstRequests.outgoingNextCursor).toBeTruthy();

    const incomingPageResponse = await http(
      `/friends/requests?limit=2&direction=incoming&incomingCursor=${encodeURIComponent(firstRequests.incomingNextCursor)}`,
      token,
    );
    const incomingPage = await incomingPageResponse.json();
    expect(incomingPage.incoming).toHaveLength(2);
    expect(incomingPage.outgoing).toHaveLength(0);
    expect(incomingPage.incoming.some((item: { id: string }) =>
      firstRequests.incoming.some((first: { id: string }) => first.id === item.id),
    )).toBe(false);

    const outgoingPageResponse = await http(
      `/friends/requests?limit=2&direction=outgoing&outgoingCursor=${encodeURIComponent(firstRequests.outgoingNextCursor)}`,
      token,
    );
    const outgoingPage = await outgoingPageResponse.json();
    expect(outgoingPage.outgoing).toHaveLength(2);
    expect(outgoingPage.incoming).toHaveLength(0);
    expect(outgoingPage.outgoing.some((item: { id: string }) =>
      firstRequests.outgoing.some((first: { id: string }) => first.id === item.id),
    )).toBe(false);
  });

  it('filters friendships and blocks in the database before bounding friend search results', async () => {
    const owner = await createUser('page_search_owner');
    const candidates = await Promise.all(Array.from({ length: 25 }, () => createUser('sec005_find')));
    await prisma.friendship.createMany({
      data: [
        { userId: owner.id, friendUserId: candidates[0].id },
        { userId: candidates[1].id, friendUserId: owner.id },
      ],
    });
    await prisma.friendBlock.createMany({
      data: [
        { blockerId: owner.id, blockedId: candidates[2].id },
        { blockerId: candidates[3].id, blockedId: owner.id },
      ],
    });

    const response = await http(
      '/friends/search?q=sec005_find',
      userToken(owner.id),
    );
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.users).toHaveLength(20);
    const resultIds = body.users.map((user: { id: string }) => user.id);
    for (const excluded of candidates.slice(0, 4)) {
      expect(resultIds).not.toContain(excluded.id);
    }
    expect(new Set(resultIds).size).toBe(20);
  });

  it('paginates notifications without cross-owner leakage or duplicate cursor rows', async () => {
    const owner = await createUser('page_owner');
    const outsider = await createUser('page_other');
    const token = userToken(owner.id);
    const created = [];
    const sharedCreatedAt = new Date(Date.now() - 10_000);
    for (let index = 0; index < 5; index += 1) {
      created.push(await prisma.notification.create({
        data: {
          userId: owner.id,
          category: 'SYSTEM',
          type: 'SEC005_PAGE',
          titleKey: 'page.title',
          bodyKey: 'page.body',
          createdAt: sharedCreatedAt,
        },
      }));
    }
    await createNotification(outsider.id);

    expect((await http('/notifications?limit=51', token)).status).toBe(400);
    expect((await http('/notifications?limit=2&cursor=invalid-cursor', token)).status).toBe(400);

    const firstResponse = await http('/notifications?limit=2', token);
    expect(firstResponse.status).toBe(200);
    const firstPage = await firstResponse.json();
    expect(firstPage.notifications).toHaveLength(2);
    expect(firstPage.nextCursor).toBeTruthy();

    const deletedAnchorId = firstPage.notifications[1].id;
    await prisma.notification.delete({ where: { id: deletedAnchorId } });
    const insertedAhead = await prisma.notification.create({
      data: {
        userId: owner.id,
        category: 'SYSTEM',
        type: 'SEC005_PAGE_NEW',
        titleKey: 'page.new.title',
        bodyKey: 'page.new.body',
        createdAt: new Date(Date.now() + 5_000),
      },
    });

    const secondResponse = await http(
      `/notifications?limit=2&cursor=${firstPage.nextCursor}`,
      token,
    );
    expect(secondResponse.status).toBe(200);
    const secondPage = await secondResponse.json();
    expect(secondPage.notifications).toHaveLength(2);
    expect(secondPage.notifications.map((item: { id: string }) => item.id)).not.toContain(deletedAnchorId);
    expect(secondPage.notifications.map((item: { id: string }) => item.id)).not.toContain(insertedAhead.id);
    expect(secondPage.notifications.some((item: { id: string }) =>
      firstPage.notifications.some((firstItem: { id: string }) => firstItem.id === item.id),
    )).toBe(false);

    const thirdResponse = await http(
      `/notifications?limit=2&cursor=${secondPage.nextCursor}`,
      token,
    );
    const thirdPage = await thirdResponse.json();
    const allIds = [
      ...firstPage.notifications.map((item: { id: string }) => item.id),
      ...secondPage.notifications.map((item: { id: string }) => item.id),
      ...thirdPage.notifications.map((item: { id: string }) => item.id),
    ];
    expect(new Set(allIds).size).toBe(5);
    expect(allIds).toHaveLength(5);
    expect(allIds).toContain(deletedAnchorId);
    expect(allIds).not.toContain(insertedAhead.id);
    expect(allIds).not.toContain((await prisma.notification.findFirstOrThrow({
      where: { userId: outsider.id },
    })).id);
    expect(created).toHaveLength(5);
  });
});
