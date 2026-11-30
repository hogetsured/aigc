export const ONBOARDING_STORAGE_KEY = 'liji-zhijing:onboarding:v1'
export const GESTURE_HINT_STORAGE_KEY = 'liji-zhijing:gesture-hint:v1'

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>
const defaultStorage = (): StorageLike => window.localStorage

export function hasCompletedOnboarding(getStorage: () => StorageLike = defaultStorage): boolean {
  try { return getStorage().getItem(ONBOARDING_STORAGE_KEY) === '1' }
  catch { return false }
}

export function markOnboardingCompleted(getStorage: () => StorageLike = defaultStorage): void {
  try { getStorage().setItem(ONBOARDING_STORAGE_KEY, '1') }
  catch { /* Ignore blocked or full storage in embedded webviews. */ }
}

export function hasSeenGestureHint(getStorage: () => StorageLike = defaultStorage): boolean {
  try { return getStorage().getItem(GESTURE_HINT_STORAGE_KEY) === '1' }
  catch { return false }
}

export function markGestureHintSeen(getStorage: () => StorageLike = defaultStorage): void {
  try { getStorage().setItem(GESTURE_HINT_STORAGE_KEY, '1') }
  catch { /* Ignore blocked or full storage in embedded webviews. */ }
}
