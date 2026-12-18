import { BadRequestException, ParseUUIDPipe } from '@nestjs/common';
import { SessionController } from './session.controller';
import { SessionService } from './session.service';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { PrincipalType } from '@prisma/client';

describe('SessionController session management routes', () => {
  const principal: AuthenticatedPrincipal = {
    principalType: PrincipalType.USER,
    principalId: '4a4b9f1a-0d0e-4e31-9e90-6a4e0a1b2c3d',
    sessionId: '6b2b7c8d-4e5f-4a6b-8c9d-0e1f2a3b4c5d',
  };
  const sessions = {
    listSessions: jest.fn(),
    logout: jest.fn(),
    logoutAll: jest.fn(),
    revokeSession: jest.fn(),
    refresh: jest.fn(),
  };
  let controller: SessionController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new SessionController(sessions as unknown as SessionService);
  });

  it('passes the authenticated principal and trusted request IP to session listing', async () => {
    sessions.listSessions.mockResolvedValue({ sessions: [] });
    await expect(controller.list({ principal }, '203.0.113.20')).resolves.toEqual({ sessions: [] });
    expect(sessions.listSessions).toHaveBeenCalledWith(principal, '203.0.113.20');
  });

  it('passes the authenticated principal and trusted request IP to logout', async () => {
    sessions.logout.mockResolvedValue({ success: true });
    await expect(controller.logout({ principal }, '203.0.113.21')).resolves.toEqual({ success: true });
    expect(sessions.logout).toHaveBeenCalledWith(principal, '203.0.113.21');
  });

  it('passes the authenticated principal and trusted request IP to logout-all', async () => {
    sessions.logoutAll.mockResolvedValue({ success: true, revokedSessions: 2 });
    await expect(controller.logoutAll({ principal }, '203.0.113.22')).resolves.toEqual({ success: true, revokedSessions: 2 });
    expect(sessions.logoutAll).toHaveBeenCalledWith(principal, '203.0.113.22');
  });

  it('passes the session identifier and trusted request IP to revoke', async () => {
    const sessionId = 'c0d3a7e4-8f21-4b6c-9d0a-1e2f3a4b5c6d';
    sessions.revokeSession.mockResolvedValue({ success: true, revoked: true });
    await expect(controller.revoke({ principal }, sessionId, '203.0.113.23')).resolves.toEqual({ success: true, revoked: true });
    expect(sessions.revokeSession).toHaveBeenCalledWith(principal, sessionId, '203.0.113.23');
  });
  it('rejects malformed session identifiers with the UUID validation pipe', async () => {
    const pipe = new ParseUUIDPipe({ version: '4' });
    await expect(pipe.transform('not-a-uuid', { type: 'param', data: 'sessionId', metatype: String }))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});
