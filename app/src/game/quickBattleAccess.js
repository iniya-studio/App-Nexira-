export function canAccessQuickBattle(sessionStatus) {
  return sessionStatus === 'authenticated';
}
