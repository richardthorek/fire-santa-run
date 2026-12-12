/**
 * Getting-started checklist logic for the organiser dashboard.
 *
 * Kept out of the component so the dismiss persistence and the completion
 * rule can be unit-tested without rendering.
 */

import type { Brigade } from '../storage/types';
import type { Route } from '../types';
import { uiPreferences } from './uiPreferences';

export interface OnboardingStep {
  id: 'profile' | 'route' | 'share';
  label: string;
  done: boolean;
  /** Optional steps are suggestions: they never block the checklist from completing. */
  optional: boolean;
  cta: { label: string; to: string };
}

/** Storage key for the per-brigade dismissed flag (unchanged so earlier dismissals still count). */
export function onboardingDismissedKey(brigadeId: string): string {
  return `brigade_onboarding_dismissed_${brigadeId}`;
}

// Fallback for browsers where localStorage throws (some private modes): the
// dismissal then lasts for the rest of the session instead of not at all.
const dismissedThisSession = new Set<string>();

export function isOnboardingDismissed(brigadeId: string): boolean {
  return dismissedThisSession.has(brigadeId) || uiPreferences.get(onboardingDismissedKey(brigadeId)) === 'true';
}

export function dismissOnboarding(brigadeId: string): void {
  dismissedThisSession.add(brigadeId);
  uiPreferences.set(onboardingDismissedKey(brigadeId), 'true');
}

/** Test helper: forget in-memory dismissals. */
export function resetOnboardingSessionState(): void {
  dismissedThisSession.clear();
}

export function buildOnboardingSteps(brigade: Brigade, routes: Route[]): OnboardingStep[] {
  const profileComplete = Boolean(brigade.logo || brigade.contact?.email || brigade.contact?.website);
  const hasRoute = routes.some(
    (r) => r.status === 'published' || r.status === 'active' || r.status === 'completed',
  );

  const steps: OnboardingStep[] = [
    {
      id: 'profile',
      label: 'Set up your brigade profile (logo, contact details)',
      done: profileComplete,
      optional: false,
      cta: { label: 'Open settings', to: `/dashboard/${brigade.id}/settings` },
    },
    {
      id: 'route',
      label: 'Create and publish your first Santa run route',
      done: hasRoute,
      optional: false,
      cta: { label: 'Create route', to: '/routes/new' },
    },
  ];

  // Only offer the "view your page" link once the brigade has a slug — an
  // empty slug would otherwise link to `/brigade/` (the list page). Sharing
  // can't be detected, so it is a suggestion rather than a required step.
  if (brigade.slug) {
    steps.push({
      id: 'share',
      label: 'Share your brigade page with your community',
      done: false,
      optional: true,
      cta: { label: 'View your page', to: `/brigade/${brigade.slug}` },
    });
  }

  return steps;
}

/** All required steps are done. */
export function isOnboardingComplete(steps: OnboardingStep[]): boolean {
  return steps.filter((s) => !s.optional).every((s) => s.done);
}

/** The checklist shows only while it is neither dismissed nor complete. */
export function shouldShowOnboarding(brigadeId: string, steps: OnboardingStep[]): boolean {
  return !isOnboardingDismissed(brigadeId) && !isOnboardingComplete(steps);
}
