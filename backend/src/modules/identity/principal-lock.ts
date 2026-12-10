import { UnauthorizedException } from '@nestjs/common';
import { GuestIdentityStatus, PrincipalType, Prisma } from '@prisma/client';
import { AuthenticatedPrincipal } from './authenticated-principal';

/**
 * Cross-engine identity mutex. Match creation and guest conversion must use
 * this exact transaction-scoped advisory lock for the same principal.
 */
export async function lockPrincipal(
  tx: Prisma.TransactionClient,
  principalType: PrincipalType,
  principalId: string,
): Promise<void> {
  const lockKey = `nexira:principal:${principalType}:${principalId}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})) IS NULL AS locked`;
}

/**
 * Non-blocking variant for matchmaking candidate discovery. Enqueue already
 * owns its category bucket lock; waiting for another principal here could
 * form a bucket -> candidate-principal -> bucket deadlock cycle.
 */
export async function tryLockPrincipal(
  tx: Prisma.TransactionClient,
  principalType: PrincipalType,
  principalId: string,
): Promise<boolean> {
  const lockKey = `nexira:principal:${principalType}:${principalId}`;
  const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`
    SELECT pg_try_advisory_xact_lock(hashtext(${lockKey})) AS locked
  `;
  return rows[0]?.locked === true;
}

/**
 * Revalidate a guest after acquiring the shared principal mutex. A request may
 * have passed its access-token guard before a concurrent conversion committed.
 */
export async function assertActiveGuestPrincipal(
  tx: Prisma.TransactionClient,
  principal: AuthenticatedPrincipal,
): Promise<void> {
  if (principal.principalType !== PrincipalType.GUEST) return;
  const guest = await tx.guestIdentity.findFirst({
    where: {
      id: principal.principalId,
      status: GuestIdentityStatus.ACTIVE,
      convertedToUserId: null,
    },
    select: { id: true },
  });
  if (!guest) {
    throw new UnauthorizedException('Guest identity is no longer active');
  }
}
