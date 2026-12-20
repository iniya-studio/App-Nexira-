import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import type { INestApplication, ExecutionContext } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import { MatchController } from './match.controller';
import { MatchService } from './match.service';
import { AccessTokenGuard } from '../identity/access-token.guard';
import type { AuthenticatedPrincipal } from '../identity/authenticated-principal';

describe('MatchController 1vAI creation HTTP contract', () => {
  let app: INestApplication;
  let baseUrl: string;
  const principal: AuthenticatedPrincipal = {
    principalType: 'GUEST',
    principalId: 'guest-match-http-test',
    sessionId: 'guest-match-session-http-test',
  };
  const matches = {
    createAiMatch: jest.fn().mockResolvedValue({
      id: 'match-http-test',
      mode: 'ONE_V_AI',
      status: 'WAITING',
      roundsTarget: 10,
    }),
  };
  const guard = {
    canActivate: jest.fn((context: ExecutionContext) => {
      context.switchToHttp().getRequest().principal = principal;
      return true;
    }),
  };

  beforeAll(async () => {
    const builder = Test.createTestingModule({
      controllers: [MatchController],
      providers: [{ provide: MatchService, useValue: matches }],
    });
    const moduleRef = await builder.overrideGuard(AccessTokenGuard).useValue(guard).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }));
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    matches.createAiMatch.mockResolvedValue({
      id: 'match-http-test',
      mode: 'ONE_V_AI',
      status: 'WAITING',
      roundsTarget: 10,
    });
  });

  async function createMatch(body: Record<string, unknown>) {
    return fetch(`${baseUrl}/api/v1/matches/ai`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-access-token',
      },
      body: JSON.stringify(body),
    });
  }

  it('rejects a request without category before invoking MatchService', async () => {
    const response = await createMatch({ subcategoryId: 'physics', language: 'en' });
    expect(response.status).toBe(400);
    expect(matches.createAiMatch).not.toHaveBeenCalled();
  });

  it('rejects a request without subcategory before invoking MatchService', async () => {
    const response = await createMatch({ category: 'science', language: 'en' });
    expect(response.status).toBe(400);
    expect(matches.createAiMatch).not.toHaveBeenCalled();
  });

  it.each([
    [{ category: '', subcategoryId: 'physics' }],
    [{ category: 'science', subcategoryId: '   ' }],
    [{ category: 'science', subcategoryId: 'not a valid id' }],
  ])('rejects empty or malformed category selections', async (body) => {
    const response = await createMatch(body);
    expect(response.status).toBe(400);
    expect(matches.createAiMatch).not.toHaveBeenCalled();
  });

  it('accepts a valid category and subcategory and forwards the validated DTO', async () => {
    const body = { category: 'science', subcategoryId: 'physics', language: 'fa' };
    const response = await createMatch(body);

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id: 'match-http-test', mode: 'ONE_V_AI' });
    expect(guard.canActivate).toHaveBeenCalledTimes(1);
    expect(matches.createAiMatch).toHaveBeenCalledWith(principal, body);
  });
});
