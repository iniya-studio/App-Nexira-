const HARDWARE_BACK_DESTINATIONS = Object.freeze({
  categories: 'home',
  friends: 'profile',
  language: 'settings',
  matchmaking: 'categories',
  modes: 'home',
  profile: 'home',
  rankings: 'home',
  notifications: 'home',
  settings: 'home',
  store: 'home',
  subcategories: 'categories',
});

export function getHardwareBackDestination(screen) {
  return HARDWARE_BACK_DESTINATIONS[screen] ?? 'home';
}
