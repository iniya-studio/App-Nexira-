import { PrincipalType, Prisma } from '@prisma/client';
import { lockPrincipal } from './principal-lock';

describe('lockPrincipal', () => {
  it('uses one stable lock key for a guest across every match engine', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
    const tx = { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient;

    await lockPrincipal(tx, PrincipalType.GUEST, 'guest-123');

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const [template, lockKey] = queryRaw.mock.calls[0];
    expect(template.join('')).toContain('pg_advisory_xact_lock(hashtext(');
    expect(lockKey).toBe('nexira:principal:GUEST:guest-123');
  });

  it('keeps registered users in a separate principal namespace', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
    const tx = { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient;

    await lockPrincipal(tx, PrincipalType.USER, 'user-123');

    expect(queryRaw.mock.calls[0][1]).toBe('nexira:principal:USER:user-123');
  });
});
