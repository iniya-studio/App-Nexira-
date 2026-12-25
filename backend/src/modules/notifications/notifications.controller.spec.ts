import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { SocialRateLimitService } from '../../common/rate-limit/social-rate-limit.service';

describe('NotificationsController rate-limit policy', () => {
  const principal = {
    principalType: 'USER', principalId: 'principal-1', sessionId: 'session-1',
  } as AuthenticatedPrincipal;
  const request = { principal };
  const notifications = {
    list: jest.fn(), getUnreadCount: jest.fn(), markRead: jest.fn(),
    markAllRead: jest.fn(), remove: jest.fn(),
  } as unknown as NotificationsService;
  const rateLimit = { enforce: jest.fn().mockResolvedValue(undefined) };
  const controller = new NotificationsController(
    notifications, rateLimit as unknown as SocialRateLimitService,
  );
  const notificationId = '00000000-0000-4000-8000-000000000002';

  beforeEach(() => rateLimit.enforce.mockClear());

  it('applies the approved principal policy to all 5 endpoints', async () => {
    await controller.list(request);
    await controller.getUnreadCount(request);
    await controller.markRead(request, notificationId);
    await controller.markAllRead(request);
    await controller.remove(request, notificationId);

    expect(rateLimit.enforce.mock.calls).toEqual([
      ['notifications.list', principal, 30, 60],
      ['notifications.unread_count', principal, 30, 60],
      ['notifications.mark_read', principal, 60, 60],
      ['notifications.read_all', principal, 10, 60],
      ['notifications.delete', principal, 20, 60],
    ]);
  });
});
