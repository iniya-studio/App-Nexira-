import { getCategoryById } from './categoryCatalog.js';

export function xpForNextLevel(level) {
  return 100 + Math.max(0, level - 1) * 40;
}

export function remainingTime(timeLimit, elapsedSeconds) {
  return Math.max(0, timeLimit - Math.max(0, elapsedSeconds));
}

export function categoryById(categoryId) {
  return getCategoryById(categoryId);
}
