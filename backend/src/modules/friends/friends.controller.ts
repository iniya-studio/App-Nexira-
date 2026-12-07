import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../identity/access-token.guard';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { CreateFriendRequestDto } from './dto/create-friend-request.dto';
import { FriendsService } from './friends.service';

type PrincipalRequest = { principal: AuthenticatedPrincipal };

@Controller('friends')
@UseGuards(AccessTokenGuard)
export class FriendsController {
  constructor(private readonly friends: FriendsService) {}

  @Get()
  list(@Req() request: PrincipalRequest) {
    return this.friends.list(request.principal);
  }

  @Get('search')
  search(@Req() request: PrincipalRequest, @Query('q') query?: string) {
    return this.friends.search(request.principal, query ?? '');
  }

  @Get('blocks')
  blocks(@Req() request: PrincipalRequest) {
    return this.friends.listBlocks(request.principal);
  }

  @Get('requests')
  requests(@Req() request: PrincipalRequest) {
    return this.friends.requests(request.principal);
  }

  @Post('requests')
  sendRequest(@Req() request: PrincipalRequest, @Body() body: CreateFriendRequestDto) {
    return this.friends.sendRequest(request.principal, body.username);
  }

  @Post('requests/:requestId/accept')
  accept(
    @Req() request: PrincipalRequest,
    @Param('requestId', new ParseUUIDPipe()) requestId: string,
  ) {
    return this.friends.acceptRequest(request.principal, requestId);
  }

  @Post('requests/:requestId/decline')
  decline(
    @Req() request: PrincipalRequest,
    @Param('requestId', new ParseUUIDPipe()) requestId: string,
  ) {
    return this.friends.declineRequest(request.principal, requestId);
  }

  @Post('requests/:requestId/cancel')
  cancel(
    @Req() request: PrincipalRequest,
    @Param('requestId', new ParseUUIDPipe()) requestId: string,
  ) {
    return this.friends.cancelRequest(request.principal, requestId);
  }

  @Delete(':friendId')
  remove(
    @Req() request: PrincipalRequest,
    @Param('friendId', new ParseUUIDPipe()) friendId: string,
  ) {
    return this.friends.removeFriend(request.principal, friendId);
  }

  @Post('blocks/:userId')
  block(
    @Req() request: PrincipalRequest,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    return this.friends.block(request.principal, userId);
  }

  @Delete('blocks/:userId')
  unblock(
    @Req() request: PrincipalRequest,
    @Param('userId', new ParseUUIDPipe()) userId: string,
  ) {
    return this.friends.unblock(request.principal, userId);
  }
}
