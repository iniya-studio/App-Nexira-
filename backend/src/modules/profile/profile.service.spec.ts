import { ConfigService } from '@nestjs/config';
import { MatchStatus, PrincipalType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SharedRateLimitService } from '../../common/rate-limit/shared-rate-limit.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { ProfileService } from './profile.service';
describe('ProfileService', () => {
  const user: AuthenticatedPrincipal = { principalType: PrincipalType.USER, principalId: 'user-1', sessionId: 's1' };
  const guest: AuthenticatedPrincipal = { principalType: PrincipalType.GUEST, principalId: 'guest-123456', sessionId: 's2' };
  const prisma = {
    user: { findFirst: jest.fn(), updateMany: jest.fn() },
    guestIdentity: { findFirst: jest.fn(), updateMany: jest.fn() },
    matchParticipant: { findMany: jest.fn() },
  };
  const values: Record<string, string> = {
    PROFILE_UPDATE_PRINCIPAL_MAX_ATTEMPTS: '10',
    PROFILE_UPDATE_PRINCIPAL_WINDOW_SECONDS: '900',
  };
  const config = { get: jest.fn((key: string) => values[key]) } as unknown as ConfigService;
  const sharedRateLimit = { consume: jest.fn() };
  let service: ProfileService;
  beforeEach(() => {
    jest.clearAllMocks();
    sharedRateLimit.consume.mockResolvedValue({ allowed: true, retryAfterSeconds: 60 });
    service = new ProfileService(
      prisma as unknown as PrismaService,
      config,
      sharedRateLimit as unknown as SharedRateLimitService,
    );
  });
  it('returns registered profile and finalized match statistics from server records', async () => {
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1', username: 'player_1', displayName: 'Player One', preferredLanguage: 'en', createdAt: new Date(),
    });
    prisma.matchParticipant.findMany.mockResolvedValue([
      { id: 'p1', match: { result: { winnerParticipantId: 'p1' } } },
      { id: 'p2', match: { result: { winnerParticipantId: 'p1' } } },
    ]);
    const result = await service.getMyProfile(user);
    expect(result.statistics).toEqual({ matchesPlayed: 2, wins: 1, losses: 1, draws: 0, availability: 'AVAILABLE' });
    expect(JSON.stringify(result)).not.toContain('email');
    expect(prisma.matchParticipant.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', match: { is: { status: MatchStatus.COMPLETED, result: { isNot: null } } } },
    }));
  });
  it('returns a deterministic guest name and finalized match statistics', async () => {
    prisma.guestIdentity.findFirst.mockResolvedValue({ id: guest.principalId, displayName: null, createdAt: new Date() });
    prisma.matchParticipant.findMany.mockResolvedValue([
      { id: 'p1', match: { result: { winnerParticipantId: 'p1' } } },
      { id: 'p2', match: { result: { winnerParticipantId: 'p1' } } },
      { id: 'p3', match: { result: { winnerParticipantId: null } } },
    ]);
    const result = await service.getMyProfile(guest);
    expect(result.profile.displayName).toBe('Player-guest1');
    expect(result.statistics).toEqual({ matchesPlayed: 3, wins: 1, losses: 1, draws: 1, availability: 'AVAILABLE' });
  });
  it('normalizes and persists a registered display name', async () => {
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1', username: 'player_1', displayName: 'Café', preferredLanguage: 'en', createdAt: new Date(),
    });
    prisma.matchParticipant.findMany.mockResolvedValue([]);
    const result = await service.updateMyProfile(user, { displayName: 'Cafe\u0301' });
    expect(prisma.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { displayName: 'Café' } }));
    expect(result.profile.displayName).toBe('Café');
  });
  it('rejects control and invisible characters without persisting a profile name', async () => {
    await expect(service.updateMyProfile(user, { displayName: 'Bad\u202EName' }))
      .rejects.toThrow('Display name contains unsupported control or invisible characters');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('accepts RTL names through the shared validator', async () => {
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1', username: 'player_1', displayName: 'میلاد', preferredLanguage: 'en', createdAt: new Date(),
    });
    prisma.matchParticipant.findMany.mockResolvedValue([]);
    await service.updateMyProfile(user, { displayName: ' میلاد ' });
    expect(prisma.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { displayName: 'میلاد' },
    }));
  });

  it('canonicalizes a registered profile locale before persistence', async () => {
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1', username: 'player_1', displayName: 'Player One', preferredLanguage: 'fa', createdAt: new Date(),
    });
    prisma.matchParticipant.findMany.mockResolvedValue([]);
    await service.updateMyProfile(user, { preferredLanguage: 'FA' });
    expect(prisma.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { preferredLanguage: 'fa' },
    }));
  });
  it('rejects guest language mutation', async () => {
    await expect(service.updateMyProfile(guest, { preferredLanguage: 'fa' })).rejects.toThrow(
      'Guest language is a device preference until account conversion',
    );
    expect(prisma.guestIdentity.updateMany).not.toHaveBeenCalled();
  });
  it('rejects empty updates', async () => {
    await expect(service.updateMyProfile(user, {})).rejects.toThrow('At least one supported profile field is required');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('uses a stable principal-scoped shared limiter for USER and GUEST without using profile payload data', async () => {
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1', username: 'player_1', displayName: 'Updated', preferredLanguage: 'en', createdAt: new Date(),
    });
    prisma.guestIdentity.updateMany.mockResolvedValue({ count: 1 });
    prisma.guestIdentity.findFirst.mockResolvedValue({
      id: guest.principalId, displayName: 'Guest Updated', createdAt: new Date(),
    });
    prisma.matchParticipant.findMany.mockResolvedValue([]);

    await service.updateMyProfile(user, { displayName: 'Updated' });
    await service.updateMyProfile(guest, { displayName: 'Guest Updated' });

    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(
      1, 'profile.update.principal', 'USER:user-1', 10, 900,
    );
    expect(sharedRateLimit.consume).toHaveBeenNthCalledWith(
      2, 'profile.update.principal', 'GUEST:guest-123456', 10, 900,
    );
  });

  it('returns HTTP 429 with retryAfterSeconds and performs no profile write when limited', async () => {
    sharedRateLimit.consume.mockResolvedValue({ allowed: false, retryAfterSeconds: 43 });
    await expect(service.updateMyProfile(user, { displayName: 'Blocked' })).rejects.toMatchObject({
      status: 429,
      response: expect.objectContaining({ retryAfterSeconds: 43 }),
    });
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(prisma.guestIdentity.updateMany).not.toHaveBeenCalled();
  });

  it('fails closed when the shared PostgreSQL rate limiter fails', async () => {
    sharedRateLimit.consume.mockRejectedValue(new Error('PostgreSQL unavailable'));
    await expect(service.updateMyProfile(user, { displayName: 'Must not persist' }))
      .rejects.toThrow('PostgreSQL unavailable');
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(prisma.guestIdentity.updateMany).not.toHaveBeenCalled();
  });

  it('uses the configured profile threshold and window', async () => {
    values.PROFILE_UPDATE_PRINCIPAL_MAX_ATTEMPTS = '7';
    values.PROFILE_UPDATE_PRINCIPAL_WINDOW_SECONDS = '600';
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1', username: 'player_1', displayName: 'Configured', preferredLanguage: 'en', createdAt: new Date(),
    });
    prisma.matchParticipant.findMany.mockResolvedValue([]);
    await service.updateMyProfile(user, { displayName: 'Configured' });
    expect(sharedRateLimit.consume).toHaveBeenCalledWith(
      'profile.update.principal', 'USER:user-1', 7, 600,
    );
    values.PROFILE_UPDATE_PRINCIPAL_MAX_ATTEMPTS = '10';
    values.PROFILE_UPDATE_PRINCIPAL_WINDOW_SECONDS = '900';
  });

});
