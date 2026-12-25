import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { FriendsService } from './friends.service';
import { FriendsController } from './friends.controller';
import { SocialRateLimitService } from '../../common/rate-limit/social-rate-limit.service';

describe('FriendsController rate-limit policy', () => {
  const principal = {
    principalType: 'USER', principalId: 'principal-1', sessionId: 'session-1',
  } as AuthenticatedPrincipal;
  const request = { principal, ip: '203.0.113.20' };
  const friends = {
    list: jest.fn(), search: jest.fn(), listBlocks: jest.fn(), requests: jest.fn(),
    sendRequest: jest.fn(), acceptRequest: jest.fn(), declineRequest: jest.fn(),
    cancelRequest: jest.fn(), removeFriend: jest.fn(), block: jest.fn(), unblock: jest.fn(),
  } as unknown as FriendsService;
  const rateLimit = { enforce: jest.fn().mockResolvedValue(undefined) };
  const controller = new FriendsController(friends, rateLimit as unknown as SocialRateLimitService);
  const requestId = '00000000-0000-4000-8000-000000000001';

  beforeEach(() => rateLimit.enforce.mockClear());

  it('applies the approved independent principal/IP policy to all 11 endpoints', async () => {
    await controller.list(request);
    await controller.search(request, 'player');
    await controller.blocks(request);
    await controller.requests(request);
    await controller.sendRequest(request, { username: 'player_1' });
    await controller.accept(request, requestId);
    await controller.decline(request, requestId);
    await controller.cancel(request, requestId);
    await controller.remove(request, requestId);
    await controller.block(request, requestId);
    await controller.unblock(request, requestId);

    expect(rateLimit.enforce.mock.calls).toEqual([
      ['friends.list', principal, 60, 60],
      ['friends.search', principal, 20, 60, request.ip, { maxAttempts: 60, windowSeconds: 60 }],
      ['friends.blocks', principal, 60, 60],
      ['friends.requests', principal, 60, 60],
      ['friends.send_request', principal, 5, 900, request.ip, { maxAttempts: 30, windowSeconds: 900 }],
      ['friends.accept_request', principal, 20, 60],
      ['friends.decline_request', principal, 20, 60],
      ['friends.cancel_request', principal, 20, 60],
      ['friends.remove', principal, 10, 60],
      ['friends.block', principal, 10, 60],
      ['friends.unblock', principal, 10, 60],
    ]);
  });
});
