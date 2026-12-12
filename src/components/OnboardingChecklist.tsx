/**
 * OnboardingChecklist — compact, collapsible getting-started card for new
 * brigade admins, shown below the routes list on the Dashboard.
 *
 * Hidden once every required step is done or once dismissed. The dismissed
 * flag is stored per brigade (see utils/onboarding.ts) and is read on every
 * render, so it is honoured after a reload and when the brigade changes.
 */

import { useState, useCallback, useId } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, X } from 'lucide-react';
import type { Brigade } from '../storage/types';
import type { Route } from '../types';
import { buildOnboardingSteps, dismissOnboarding, shouldShowOnboarding } from '../utils/onboarding';
import './OnboardingChecklist.css';

export interface OnboardingChecklistProps {
  brigade: Brigade;
  routes: Route[];
  /** Start expanded (e.g. for a brand-new brigade with no routes). Defaults to collapsed. */
  defaultExpanded?: boolean;
}

export function OnboardingChecklist({ brigade, routes, defaultExpanded = false }: OnboardingChecklistProps) {
  // Bumped after a dismiss so the component re-renders and re-reads storage.
  const [, setDismissTick] = useState(0);
  const [expanded, setExpanded] = useState(defaultExpanded);
  const panelId = useId();

  const handleDismiss = useCallback(() => {
    dismissOnboarding(brigade.id);
    setDismissTick((n) => n + 1);
  }, [brigade.id]);

  const steps = buildOnboardingSteps(brigade, routes);
  if (!shouldShowOnboarding(brigade.id, steps)) return null;

  const required = steps.filter((s) => !s.optional);
  const completedCount = required.filter((s) => s.done).length;

  return (
    <section className="onb" aria-label="Getting started checklist">
      <div className="onb__header">
        <button
          type="button"
          className="onb__toggle"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded((v) => !v)}
        >
          <span className="onb__emoji" aria-hidden="true">🎄</span>
          <span className="onb__heading">
            <span className="onb__title">Getting started</span>
            <span className="onb__subtitle">
              {completedCount} of {required.length} steps complete
            </span>
          </span>
          <ChevronDown
            size={20}
            aria-hidden="true"
            className={`onb__chevron ${expanded ? 'onb__chevron--open' : ''}`}
          />
        </button>
        <button
          type="button"
          className="onb__dismiss"
          onClick={handleDismiss}
          aria-label="Dismiss getting started checklist"
          title="Hide this checklist"
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div
        className="onb__progress-bar"
        role="progressbar"
        aria-label="Getting started progress"
        aria-valuenow={completedCount}
        aria-valuemin={0}
        aria-valuemax={required.length}
      >
        <div
          className="onb__progress-fill"
          style={{ width: `${(completedCount / Math.max(required.length, 1)) * 100}%` }}
        />
      </div>

      <ol className="onb__steps" id={panelId} hidden={!expanded}>
          {steps.map((step) => (
            <li key={step.id} className={`onb__step ${step.done ? 'onb__step--done' : ''}`}>
              <span className="onb__step-icon" aria-hidden="true">
                {step.done ? '✅' : step.optional ? '💡' : '⬜'}
              </span>
              <span className="onb__step-label">
                {step.label}
                {step.optional && <span className="onb__optional"> (optional)</span>}
                <span className="sr-only">{step.done ? ' (done)' : ' (to do)'}</span>
              </span>
              {!step.done && (
                <Link to={step.cta.to} className="onb__step-cta">
                  {step.cta.label} →
                </Link>
              )}
            </li>
          ))}
      </ol>
    </section>
  );
}
