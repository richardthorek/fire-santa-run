import { describe, it, expect, beforeEach } from 'vitest';
import type { Brigade } from '../../storage/types';
import type { Route } from '../../types';
import {
  buildOnboardingSteps,
  dismissOnboarding,
  isOnboardingComplete,
  isOnboardingDismissed,
  onboardingDismissedKey,
  resetOnboardingSessionState,
  shouldShowOnboarding,
} from '../onboarding';

const brigade = (overrides: Partial<Brigade> = {}): Brigade =>
  ({ id: 'b1', slug: 'b1', name: 'Test', location: '', createdAt: '', updatedAt: '', ...overrides }) as Brigade;
const route = (status: Route['status']): Route => ({ id: `r-${status}`, status, waypoints: [] }) as unknown as Route;

describe('onboarding checklist logic', () => {
  beforeEach(() => {
    localStorage.clear();
    resetOnboardingSessionState();
  });

  it('keeps the existing storage key so earlier dismissals still count', () => {
    localStorage.setItem('brigade_onboarding_dismissed_b1', 'true');
    expect(onboardingDismissedKey('b1')).toBe('brigade_onboarding_dismissed_b1');
    expect(isOnboardingDismissed('b1')).toBe(true);
  });

  it('persists a dismissal per brigade', () => {
    dismissOnboarding('b1');
    expect(localStorage.getItem('brigade_onboarding_dismissed_b1')).toBe('true');
    resetOnboardingSessionState(); // simulate a reload: only storage remains
    expect(isOnboardingDismissed('b1')).toBe(true);
    expect(isOnboardingDismissed('b2')).toBe(false);
  });

  it('still honours a dismissal for the session when storage throws', () => {
    const original = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('quota'); };
    try {
      dismissOnboarding('b1');
    } finally {
      localStorage.setItem = original;
    }
    expect(isOnboardingDismissed('b1')).toBe(true);
  });

  it('treats the share step as optional so the checklist can complete', () => {
    const steps = buildOnboardingSteps(brigade({ contact: { email: 'a@b.c' } } as Partial<Brigade>), [route('published')]);
    expect(steps.map((s) => s.id)).toEqual(['profile', 'route', 'share']);
    expect(steps.find((s) => s.id === 'share')?.optional).toBe(true);
    expect(isOnboardingComplete(steps)).toBe(true);
    expect(shouldShowOnboarding('b1', steps)).toBe(false);
  });

  it('shows while a required step is outstanding and not dismissed', () => {
    const steps = buildOnboardingSteps(brigade(), [route('draft')]);
    expect(isOnboardingComplete(steps)).toBe(false);
    expect(shouldShowOnboarding('b1', steps)).toBe(true);
    dismissOnboarding('b1');
    expect(shouldShowOnboarding('b1', steps)).toBe(false);
  });

  it('omits the share step when the brigade has no slug', () => {
    const steps = buildOnboardingSteps(brigade({ slug: '' }), []);
    expect(steps.map((s) => s.id)).toEqual(['profile', 'route']);
  });
});
