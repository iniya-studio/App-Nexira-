import { BadRequestException } from '@nestjs/common';

const DISPLAY_NAME_PATTERN = /^[\p{L}\p{M}\p{N} ._'’-]+$/u;
const FORBIDDEN_DISPLAY_NAME_CHARACTERS = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/u;

/**
 * Canonical server-side display-name contract shared by every identity entry point.
 * Emoji and non-standard symbols are intentionally excluded; international letters,
 * combining marks, numbers, ordinary spaces, and documented punctuation are accepted.
 */
export function normalizeDisplayName(value: string): string {
  if (typeof value !== 'string') {
    throw new BadRequestException('Display name must be a string');
  }

  const unicodeNormalized = value.normalize('NFC');
  if (Array.from(unicodeNormalized).some((character) => FORBIDDEN_DISPLAY_NAME_CHARACTERS.test(character))) {
    throw new BadRequestException('Display name contains unsupported control or invisible characters');
  }

  const normalized = unicodeNormalized.trim();
  const codePoints = Array.from(normalized);
  if (codePoints.length < 1 || codePoints.length > 40) {
    throw new BadRequestException('Display name must contain 1 to 40 Unicode code points');
  }
  if (!DISPLAY_NAME_PATTERN.test(normalized)) {
    throw new BadRequestException('Display name contains unsupported characters');
  }

  return normalized;
}
