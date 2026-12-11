const ONBOARDING_DONE_KEY = 'sw_onboarding_completed';

export function isOnboardingDismissed(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_DONE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markOnboardingDismissed(): void {
  try {
    localStorage.setItem(ONBOARDING_DONE_KEY, 'true');
  } catch {
    // 忽略存储限制
  }
}
