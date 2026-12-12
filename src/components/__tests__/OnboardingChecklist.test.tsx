import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { OnboardingChecklist } from '../OnboardingChecklist';
import { resetOnboardingSessionState } from '../../utils/onboarding';
import type { Brigade } from '../../storage/types';
import type { Route } from '../../types';

const brigade = (id: string, overrides: Partial<Brigade> = {}): Brigade =>
  ({ id, slug: id, name: 'Test', location: '', createdAt: '', updatedAt: '', ...overrides }) as Brigade;

function renderChecklist(b: Brigade, routes: Route[] = []) {
  return render(
    <MemoryRouter>
      <OnboardingChecklist brigade={b} routes={routes} />
    </MemoryRouter>,
  );
}

const card = () => screen.queryByRole('region', { name: 'Getting started checklist' });

describe('OnboardingChecklist', () => {
  beforeEach(() => {
    localStorage.clear();
    resetOnboardingSessionState();
  });
  afterEach(cleanup);

  it('stays dismissed after a reload (remount with only storage left)', () => {
    const first = renderChecklist(brigade('b1'));
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss getting started checklist' }));
    expect(card()).toBeNull();
    first.unmount();

    resetOnboardingSessionState();
    renderChecklist(brigade('b1'));
    expect(card()).toBeNull();
  });

  it('re-reads the dismissed flag when the brigade changes after mount', () => {
    localStorage.setItem('brigade_onboarding_dismissed_real', 'true');
    const view = renderChecklist(brigade('placeholder'));
    expect(card()).not.toBeNull();
    view.rerender(
      <MemoryRouter>
        <OnboardingChecklist brigade={brigade('real')} routes={[]} />
      </MemoryRouter>,
    );
    expect(card()).toBeNull();
  });

  it('hides itself once every required step is done', () => {
    const done = brigade('b1', { logo: 'logo.png' });
    renderChecklist(done, [{ id: 'r', status: 'published', waypoints: [] } as unknown as Route]);
    expect(card()).toBeNull();
  });

  it('is collapsed by default and expands to show the steps', () => {
    renderChecklist(brigade('b1'));
    const toggle = screen.getByRole('button', { name: /Getting started/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const steps = () => screen.getByText(/Create and publish your first/).closest('ol') as HTMLOListElement;
    expect(steps().hidden).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(steps().hidden).toBe(false);
  });
});
