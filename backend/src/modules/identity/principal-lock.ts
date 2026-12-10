import { PrincipalType, Prisma } from '@prisma/client';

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
