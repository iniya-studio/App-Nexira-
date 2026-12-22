import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthModule } from './modules/auth/auth.module';
import { AccountModule } from './modules/account/account.module';
import { CompanionModule } from './modules/companion/companion.module';
import { HealthModule } from './modules/health/health.module';
import { GuestIdentityModule } from './modules/guest-identity/guest-identity.module';
import { IdentityModule } from './modules/identity/identity.module';
import { MatchModule } from './modules/match/match.module';
import { QuickBattleModule } from './modules/quick-battle/quick-battle.module';
import { MatchmakingModule } from './modules/matchmaking/matchmaking.module';
import { ProgressionModule } from './modules/progression/progression.module';
import { ProfileModule } from './modules/profile/profile.module';
import { FriendsModule } from './modules/friends/friends.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { SessionModule } from './modules/session/session.module';
import { PrismaModule } from './prisma/prisma.module';
import { SharedRateLimitModule } from './common/rate-limit/shared-rate-limit.module';
import { AiObservabilityModule } from './observability/ai-observability.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    PrismaModule,
    SharedRateLimitModule,
    AiObservabilityModule,
    IdentityModule,
    SessionModule,
    GuestIdentityModule,
    AuthModule,
    AccountModule,
    CompanionModule,
    MatchModule,
    QuickBattleModule,
    MatchmakingModule,
    ProgressionModule,
    ProfileModule,
    FriendsModule,
    NotificationsModule,
    HealthModule,
  ],
})
export class AppModule {}
