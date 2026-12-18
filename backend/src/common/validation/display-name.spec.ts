import { BadRequestException } from '@nestjs/common';
import { normalizeDisplayName } from './display-name';

describe('normalizeDisplayName', () => {
  it('trims surrounding whitespace and normalizes to Unicode NFC', () => {
    expect(normalizeDisplayName('  Cafe\u0301  ')).toBe('Café');
  });

  it('accepts international RTL letters, marks, numbers, spaces and documented punctuation', () => {
    expect(normalizeDisplayName('میلاد ۱۲۳ - Player_1')).toBe('میلاد ۱۲۳ - Player_1');
    expect(normalizeDisplayName('שלום')).toBe('שלום');
  });

  it('counts Unicode code points rather than UTF-16 code units', () => {
    const fortyDeseretLetters = '𐐀'.repeat(40);
    expect(Array.from(normalizeDisplayName(fortyDeseretLetters))).toHaveLength(40);
    expect(() => normalizeDisplayName('𐐀'.repeat(41))).toThrow(BadRequestException);
  });

  it('accepts the exact 40-character boundary and rejects 41', () => {
    expect(normalizeDisplayName('A'.repeat(40))).toBe('A'.repeat(40));
    expect(() => normalizeDisplayName('A'.repeat(41))).toThrow(BadRequestException);
  });

  it.each(['', '   ', '\t', '\n', 'A\nB', 'A\u0000B', 'A\u200BB', 'A\u202EB', 'A\u2066B', 'A\uFEFFB', '😀', 'A😀B'])(
    'rejects empty, control, invisible, bidi, emoji or unsupported symbols: %p',
    (value) => {
      expect(() => normalizeDisplayName(value)).toThrow(BadRequestException);
    },
  );

  it('rejects malformed UTF-16 surrogate sequences', () => {
    expect(() => normalizeDisplayName('A\uD800B')).toThrow(BadRequestException);
  });
});
