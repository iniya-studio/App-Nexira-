import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { AuthenticatedPrincipal } from '../../modules/identity/authenticated-principal';
import { SharedRateLimitService } from './shared-rate-limit.service';

type IpLimit = { maxAttempts: number; windowSeconds: number };

@Injectable()
export class SocialRateLimitService {
  constructor(private readonly sharedRateLimit: SharedRateLimitService) {}

  async enforce(
    scope: string,
    principal: AuthenticatedPrincipal,
    maxAttempts: number,
    windowSeconds: number,
    ip?: string,
    ipLimit?: IpLimit,
  ): Promise<void> {
    const subject = `${principal.principalType}:${principal.principalId}`;
    const principalDecision = await this.sharedRateLimit.consume(
      `social.${scope}.principal`, subject, maxAttempts, windowSeconds,
    );
    if (!principalDecision.allowed) {
      throw new HttpException({
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: 'Too many requests',
        retryAfterSeconds: principalDecision.retryAfterSeconds,
      }, HttpStatus.TOO_MANY_REQUESTS);
    }

    if (!ipLimit) return;
    if (typeof ip !== 'string' || ip.trim().length === 0) {
      throw new Error('Trusted request IP is required for this rate-limited operation');
    }
    const ipDecision = await this.sharedRateLimit.consume(
      `social.${scope}.ip`, ip, ipLimit.maxAttempts, ipLimit.windowSeconds,
    );
    if (!ipDecision.allowed) {
      throw new HttpException({
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: 'Too many requests',
        retryAfterSeconds: ipDecision.retryAfterSeconds,
      }, HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
