import { BadRequestException } from '@nestjs/common';

export type KeysetCursor = {
  createdAt: Date;
  id: string;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function encodeKeysetCursor(value: KeysetCursor): string {
  return Buffer.from(JSON.stringify({
    createdAt: value.createdAt.toISOString(),
    id: value.id,
  })).toString('base64url');
}

export function decodeKeysetCursor(cursor?: string): KeysetCursor | undefined {
  if (!cursor) return undefined;
  try {
    if (cursor.length > 512) throw new Error('Cursor is too long');
    const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      createdAt?: unknown;
      id?: unknown;
    };
    if (typeof decoded.createdAt !== 'string' || typeof decoded.id !== 'string'
      || !UUID_PATTERN.test(decoded.id)) {
      throw new Error('Cursor payload is invalid');
    }
    const createdAt = new Date(decoded.createdAt);
    if (!Number.isFinite(createdAt.getTime()) || createdAt.toISOString() !== decoded.createdAt) {
      throw new Error('Cursor timestamp is invalid');
    }
    return { createdAt, id: decoded.id };
  } catch {
    throw new BadRequestException('Pagination cursor is invalid');
  }
}

export function keysetCursorFilter(cursor?: KeysetCursor) {
  return cursor ? {
    OR: [
      { createdAt: { lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { lt: cursor.id } },
    ],
  } : undefined;
}
