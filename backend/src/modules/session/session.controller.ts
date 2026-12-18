import { Body, Controller, Delete, Get, Ip, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../identity/access-token.guard';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { RefreshSessionDto } from './refresh-session.dto';
import { SessionService } from './session.service';

type PrincipalRequest = { principal: AuthenticatedPrincipal };

@Controller('sessions')
export class SessionController {
  constructor(private readonly sessions: SessionService) {}

  @Post('refresh')
  refresh(@Body() body: RefreshSessionDto, @Ip() ip: string) {
    return this.sessions.refresh(body.refreshToken, body.idempotencyKey, ip);
  }

  @UseGuards(AccessTokenGuard)
  @Get()
  list(@Req() request: PrincipalRequest, @Ip() ip: string) {
    return this.sessions.listSessions(request.principal, ip);
  }

  @UseGuards(AccessTokenGuard)
  @Post('logout-all')
  logoutAll(@Req() request: PrincipalRequest, @Ip() ip: string) {
    return this.sessions.logoutAll(request.principal, ip);
  }

  @UseGuards(AccessTokenGuard)
  @Delete(':sessionId')
  revoke(
    @Req() request: PrincipalRequest,
    @Param('sessionId', new ParseUUIDPipe({ version: '4' })) sessionId: string,
    @Ip() ip: string,
  ) {
    return this.sessions.revokeSession(request.principal, sessionId, ip);
  }

  @UseGuards(AccessTokenGuard)
  @Post('logout')
  logout(@Req() request: PrincipalRequest, @Ip() ip: string) {
    return this.sessions.logout(request.principal, ip);
  }
}
