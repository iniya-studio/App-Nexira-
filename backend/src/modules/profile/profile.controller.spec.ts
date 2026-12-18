import { AccessTokenGuard } from '../identity/access-token.guard';
import { AuthenticatedPrincipal } from '../identity/authenticated-principal';
import { PrincipalType } from '@prisma/client';
import { ProfileController } from './profile.controller';
import { ProfileService } from './profile.service';

describe('ProfileController', () => {
  const principal: AuthenticatedPrincipal = {
    principalType: PrincipalType.USER,
    principalId: 'user-1',
    sessionId: 'session-1',
  };
  const profiles = {
    getMyProfile: jest.fn(),
    updateMyProfile: jest.fn(),
  };
  let controller: ProfileController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new ProfileController(profiles as unknown as ProfileService);
  });

  it('keeps the profile routes behind AccessTokenGuard', () => {
    const guards = Reflect.getMetadata('__guards__', ProfileController) as unknown[];
    expect(guards).toContain(AccessTokenGuard);
  });

  it('forwards the authenticated principal and DTO to the profile service', async () => {
    const body = { displayName: 'Updated Name' };
    profiles.updateMyProfile.mockResolvedValue({ profile: { displayName: 'Updated Name' } });
    await expect(controller.updateMyProfile({ principal }, body)).resolves.toEqual({
      profile: { displayName: 'Updated Name' },
    });
    expect(profiles.updateMyProfile).toHaveBeenCalledWith(principal, body);
  });
});
