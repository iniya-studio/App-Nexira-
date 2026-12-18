import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MatchStatus, PrincipalType, Prisma, UserStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SharedRateLimitService } from '../../common/rate-limit/shared-rate-limit.service';
import { isEnabledLocale, normalizeLocaleCode } from '../../common/localization/locale-registry';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { UpdateProfileDto } from './dto/update-profile.dto';

@Injectable()
export class ProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly sharedRateLimit: SharedRateLimitService,
  ) {}

  async getMyProfile(principal: AuthenticatedPrincipal) {
    if (principal.principalType === PrincipalType.USER) {
      const user = await this.prisma.user.findFirst({
        where: { id: principal.principalId, status: UserStatus.ACTIVE },
        select: { id: true, username: true, displayName: true, preferredLanguage: true, createdAt: true },
      });
      if (!user) throw new NotFoundException('Profile not found');
      return {
        principalType: PrincipalType.USER,
        profile: { displayName: user.displayName, username: user.username, preferredLanguage: user.preferredLanguage, createdAt: user.createdAt },
        statistics: await this.getMatchStatistics({ userId: user.id }),
      };
    }

    const guest = await this.prisma.guestIdentity.findFirst({
      where: { id: principal.principalId, status: 'ACTIVE' },
      select: { id: true, displayName: true, createdAt: true },
    });
    if (!guest) throw new NotFoundException('Profile not found');
    return {
      principalType: PrincipalType.GUEST,
      profile: {
        displayName: guest.displayName ?? this.guestFallback(guest.id),
        username: null,
        preferredLanguage: null,
        createdAt: guest.createdAt,
      },
      statistics: await this.getMatchStatistics({ guestIdentityId: guest.id }),
    };
  }

  async updateMyProfile(principal: AuthenticatedPrincipal, input: UpdateProfileDto) {
    const limit = await this.sharedRateLimit.consume(
      'profile.update.principal',
      `${principal.principalType}:${principal.principalId}`,
      this.positiveInteger('PROFILE_UPDATE_PRINCIPAL_MAX_ATTEMPTS', 10),
      this.positiveInteger('PROFILE_UPDATE_PRINCIPAL_WINDOW_SECONDS', 900),
    );
    if (!limit.allowed) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Too many profile update requests',
          retryAfterSeconds: limit.retryAfterSeconds,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (input.displayName === undefined && input.preferredLanguage === undefined) {
      throw new BadRequestException('At least one supported profile field is required');
    }
    const displayName = input.displayName === undefined ? undefined : this.normalizeDisplayName(input.displayName);
    const preferredLanguage = input.preferredLanguage === undefined ? undefined : normalizeLocaleCode(input.preferredLanguage);
    if (preferredLanguage !== undefined && !isEnabledLocale(preferredLanguage)) {
      throw new BadRequestException('Unsupported profile language');
    }
    if (principal.principalType === PrincipalType.USER) {
      const result = await this.prisma.user.updateMany({
        where: { id: principal.principalId, status: UserStatus.ACTIVE },
        data: {
          ...(displayName === undefined ? {} : { displayName }),
          ...(preferredLanguage === undefined ? {} : { preferredLanguage }),
        },
      });
      if (result.count !== 1) throw new NotFoundException('Profile not found');
    } else {
      if (input.preferredLanguage !== undefined) {
        throw new BadRequestException('Guest language is a device preference until account conversion');
      }
      const result = await this.prisma.guestIdentity.updateMany({
        where: { id: principal.principalId, status: 'ACTIVE' },
        data: { displayName },
      });
      if (result.count !== 1) throw new NotFoundException('Profile not found');
    }
    return this.getMyProfile(principal);
  }

  private async getMatchStatistics(owner: { userId?: string; guestIdentityId?: string }) {
    const where: Prisma.MatchParticipantWhereInput = {
      ...(owner.userId ? { userId: owner.userId } : { guestIdentityId: owner.guestIdentityId }),
      match: { is: { status: MatchStatus.COMPLETED, result: { isNot: null } } },
    };
    const participants = await this.prisma.matchParticipant.findMany({
      where,
      select: { id: true, match: { select: { result: { select: { winnerParticipantId: true } } } } },
    });
    let wins = 0;
    let losses = 0;
    let draws = 0;
    for (const participant of participants) {
      const winnerId = participant.match.result?.winnerParticipantId ?? null;
      if (winnerId === null) draws += 1;
      else if (winnerId === participant.id) wins += 1;
      else losses += 1;
    }
    return { matchesPlayed: participants.length, wins, losses, draws, availability: 'AVAILABLE' as const };
  }

  private positiveInteger(key: string, fallback: number): number {
    const raw = this.config.get<string>(key);
    const value = raw === undefined || raw === '' ? fallback : Number(raw);
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${key} must be a positive integer`);
    return value;
  }

  private normalizeDisplayName(value: string): string {
    const normalized = value.normalize('NFC').trim();
    const codePoints = Array.from(normalized);
    if (codePoints.length < 1 || codePoints.length > 40) {
      throw new BadRequestException('Display name must contain 1 to 40 Unicode code points');
    }
    const hasUnsupportedCharacters = codePoints.some((character) => {
      const point = character.codePointAt(0) ?? 0;
      return point <= 0x1f || (point >= 0x7f && point <= 0x9f)
        || (point >= 0x200b && point <= 0x200f) || (point >= 0x202a && point <= 0x202e)
        || point === 0x2060 || (point >= 0x2066 && point <= 0x2069) || point === 0xfeff;
    });
    if (hasUnsupportedCharacters) {
      throw new BadRequestException('Display name contains unsupported invisible or control characters');
    }
    return normalized;
  }

  private guestFallback(id: string): string {
    return `Player-${id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6)}`;
  }
}
