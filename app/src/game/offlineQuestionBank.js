import {
  OFFLINE_QUESTION_BANK_PILOT,
  validateQuestionBankPilot,
} from './offlineQuestionBankPilot.js';
import { OFFLINE_QUESTION_BANK_MOVIES } from './offlineQuestionBankMovies.js';
import { OFFLINE_QUESTION_BANK_TV_SERIES } from './offlineQuestionBankTvSeries.js';
import { OFFLINE_QUESTION_BANK_ACTORS } from './offlineQuestionBankActors.js';
import { OFFLINE_QUESTION_BANK_FAMOUS_GAMES } from './offlineQuestionBankFamousGames.js';
import { OFFLINE_QUESTION_BANK_GAME_CHARACTERS } from './offlineQuestionBankGameCharacters.js';
import { OFFLINE_QUESTION_BANK_ESPORTS } from './offlineQuestionBankEsports.js';
import { OFFLINE_QUESTION_BANK_STUDIOS } from './offlineQuestionBankStudios.js';
import { OFFLINE_QUESTION_BANK_GAMING_HISTORY } from './offlineQuestionBankGamingHistory.js';

const BANKS = new Map([
  ['space/solar-system', OFFLINE_QUESTION_BANK_PILOT],
  ['movies-tv/movies', OFFLINE_QUESTION_BANK_MOVIES],
  ['movies-tv/tv-series', OFFLINE_QUESTION_BANK_TV_SERIES],
  ['movies-tv/actors', OFFLINE_QUESTION_BANK_ACTORS],
  ['gaming/famous-games', OFFLINE_QUESTION_BANK_FAMOUS_GAMES],
  ['gaming/game-characters', OFFLINE_QUESTION_BANK_GAME_CHARACTERS],
  ['gaming/esports', OFFLINE_QUESTION_BANK_ESPORTS],
  ['gaming/studios', OFFLINE_QUESTION_BANK_STUDIOS],
  ['gaming/gaming-history', OFFLINE_QUESTION_BANK_GAMING_HISTORY],
]);

function bankKey(categoryId, subcategoryId) {
  return `${categoryId}/${subcategoryId}`;
}

export function listOfflineQuestionBanks() {
  return [...BANKS.values()].map((bank) => ({
    categoryId: bank.categoryId,
    subcategoryId: bank.subcategoryId,
    bankVersion: bank.bankVersion,
    locale: bank.locale,
    questionCount: bank.questions.length,
    mediaCounts: { ...bank.mediaCounts },
  }));
}

export function getOfflineQuestionBank(categoryId, subcategoryId) {
  const bank = BANKS.get(bankKey(categoryId, subcategoryId));
  return bank ? structuredClone(bank) : null;
}

export function validateOfflineQuestionBanks() {
  const errors = [];
  const seenQuestionIds = new Set();

  for (const [key, bank] of BANKS) {
    if (key !== bankKey(bank.categoryId, bank.subcategoryId)) {
      errors.push(`${key}: registry key does not match bank taxonomy.`);
    }
    for (const error of validateQuestionBankPilot(bank)) {
      errors.push(`${key}: ${error}`);
    }
    for (const question of bank.questions) {
      if (seenQuestionIds.has(question.id)) {
        errors.push(`${question.id}: question ID is duplicated across banks.`);
      }
      seenQuestionIds.add(question.id);
    }
  }

  return errors;
}

export function selectOfflineQuestions({
  categoryId,
  subcategoryId,
  count,
  random = Math.random,
} = {}) {
  const bank = BANKS.get(bankKey(categoryId, subcategoryId));
  if (!bank) {
    throw new RangeError(`No offline question bank is available for "${categoryId}/${subcategoryId}".`);
  }
  if (!Number.isInteger(count) || count < 1 || count > bank.questions.length) {
    throw new RangeError(`count must be an integer from 1 to ${bank.questions.length}.`);
  }
  if (typeof random !== 'function') {
    throw new TypeError('random must be a function.');
  }

  const questions = [...bank.questions];
  for (let index = questions.length - 1; index > 0; index -= 1) {
    const value = random();
    if (!Number.isFinite(value) || value < 0 || value >= 1) {
      throw new RangeError('random must return a finite number in the range [0, 1).');
    }
    const swapIndex = Math.floor(value * (index + 1));
    [questions[index], questions[swapIndex]] = [questions[swapIndex], questions[index]];
  }

  return questions.slice(0, count).map((question) => structuredClone(question));
}
