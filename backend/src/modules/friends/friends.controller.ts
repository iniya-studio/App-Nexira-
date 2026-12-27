import { BadRequestException, Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../identity/access-token.guard';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { CreateFriendRequestDto } from './dto/create-friend-request.dto';
import { FriendsService } from './friends.service';
import { SocialRateLimitService } from '../../common/rate-limit/social-rate-limit.service';

type PrincipalRequest = { principal: AuthenticatedPrincipal; ip?: string };

function parsePageLimit(value?: string): number {
  const limit = value === undefined ? 30 : Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new BadRequestException('limit must be between 1 and 50');
  }
  return limit;
}

@Controller('friends')
@UseGuards(AccessTokenGuard)
export class FriendsController {
  constructor(
    private readonly friends: FriendsService,
    private readonly rateLimit: SocialRateLimitService,
  ) {}

  @Get()
  async list(
    @Req() request: PrincipalRequest,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    await this.rateLimit.enforce('friends.list', request.principal, 60, 60);
    return this.friends.list(request.principal, { limit: parsePageLimit(limit), cursor });
  }

  @Get('search')
  async search(@Req() request: PrincipalRequest, @Query('q') query?: string) {
    await this.rateLimit.enforce('friends.search', request.principal, 20, 60, request.ip, { maxAttempts: 60, windowSeconds: 60 });
    return this.friends.search(request.principal, query ?? '');
  }

  @Get('blocks')
  async blocks(
    @Req() request: PrincipalRequest,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    await this.rateLimit.enforce('friends.blocks', request.principal, 60, 60);
    return this.friends.listBlocks(request.principal, { limit: parsePageLimit(limit), cursor });
  }

  @Get('requests')
  async requests(
    @Req() request: PrincipalRequest,
    @Query('limit') limit?: string,
    @Query('incomingCursor') incomingCursor?: string,
    @Query('outgoingCursor') outgoingCursor?: string,
    @Query('direction') direction?: string,
  ) {
    await this.rateLimit.enforce('friends.requests', request.principal, 60, 60);
    if (direction !== undefined && !['incoming', 'outgoing'].includes(direction)) {
      throw new BadRequestException('direction must be incoming or outgoing');
    }
    return this.friends.requests(request.principal, {
      limit: parsePageLimit(limit), incomingCursor, outgoingCursor,
      ...(direction === undefined ? {} : { direction: direction as 'incoming' | 'outgoing' }),
    });
  }

  @Post('requests')
  async sendRequest(@Req() request: PrincipalRequest, @Body() body: CreateFriendRequestDto) {
    await this.rateLimit.enforce('friends.send_request', request.principal, 5, 900, request.ip, { maxAttempts: 30, windowSeconds: 900 });
    return this.friends.sendRequest(request.principal, body.username);
  }

  @Post('requests/:requestId/accept')
  async accept(
    @Req() request: PrincipalRequest,
    @Param('requestId', new ParseUUIDPipe()) requestId: string,
  ) {
    await this.rateLimit.enforce('friends.accept_request', request.principal, 20, 60);
    return this.friends.acceptRequest(request.principal, requestId);
  }

  @Post('requests/:requestId/decline')
  async decline(
    @Req() request: PrincipalRequest,
    @Param('requestId', new ParseUUIDPipe()) requestId: string,
  ) {
    await this.rateLimit.enforce('friends.decline_request', request.principal, 20, 60);
    return this.friends.declineRequest(request.principal, requestId);
  }

  @Post('requests/:requestId/cancel')
  async cancel(
    @Req() request: PrincipalRequest,
    @Param('requestId', new ParseUUIDPipe()) requestId: string,
  ) {
    await this.rateLimit.enforce('friends.cancel_request', request.principal, 20, 60);
    return this.friends.cancelRequest(request.principal, requestId);
  }

  @Delete(':friendId')
  async remove(
    @Req() request: PrincipalRequest,
    @Param('friendId', new ParseUUIDPipe()) friendId: string,
  ) {
    await this.rateLimit.enforce('friends.remove', request.principal, 10, 60);
    return this.friends.removeFriend(request.principal, friendId);
  }

  @Post('blocks/:userId')
  async block(
    @Req() request: PrincipalRequest,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    await this.rateLimit.enforce('friends.block', request.principal, 10, 60);
    return this.friends.block(request.principal, userId);
  }

  @Delete('blocks/:userId')
  async unblock(
    @Req() request: PrincipalRequest,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    await this.rateLimit.enforce('friends.unblock', request.principal, 10, 60);
    return this.friends.unblock(request.principal, userId);
  }
}
