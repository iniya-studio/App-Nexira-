import { Module } from '@nestjs/common';
import { MatchRateLimitService } from '../../common/rate-limit/match-rate-limit.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { QUESTION_GENERATOR } from '../match/question-generator.port';
import { OpenAiResponsesQuestionGeneratorAdapter } from '../match/openai-responses-question-generator.adapter';
import { FREE_TEXT_ANSWER_JUDGE } from '../match/answer-judge.port';
import { OpenAiResponsesAnswerJudgeAdapter } from '../match/openai-responses-answer-judge.adapter';
import { QuickBattleController } from './quick-battle.controller';
import { QuickBattleQuestionGenerationWorker } from './quick-battle-question-generation.worker';
import { QuickBattleService } from './quick-battle.service';
import { QuickBattleWeeklyReadService } from './quick-battle-weekly-read.service';
import { QuickBattleRoundPublicationWorker } from './quick-battle-round-publication.worker';
import { QuickBattleAnswerJudgeWorker } from './quick-battle-answer-judge.worker';
import { QuickBattleRoundFinalizationWorker } from './quick-battle-round-finalization.worker';
import { QuickBattleResultFinalizationWorker } from './quick-battle-result-finalization.worker';
import { QuickBattleWeeklyIngestionWorker } from './quick-battle-weekly-ingestion.worker';
import { QuickBattleWeeklyEventClosureWorker } from './quick-battle-weekly-event-closure.worker';

@Module({
  imports: [NotificationsModule],
  controllers: [QuickBattleController],
  providers: [
    QuickBattleService,
    QuickBattleWeeklyReadService,
    MatchRateLimitService,
    QuickBattleQuestionGenerationWorker,
    QuickBattleRoundPublicationWorker,
    QuickBattleAnswerJudgeWorker,
    QuickBattleRoundFinalizationWorker,
    QuickBattleResultFinalizationWorker,
    QuickBattleWeeklyIngestionWorker,
    QuickBattleWeeklyEventClosureWorker,
    { provide: QUESTION_GENERATOR, useClass: OpenAiResponsesQuestionGeneratorAdapter },
    { provide: FREE_TEXT_ANSWER_JUDGE, useClass: OpenAiResponsesAnswerJudgeAdapter },
  ],
  exports: [QuickBattleService],
})
export class QuickBattleModule {}
