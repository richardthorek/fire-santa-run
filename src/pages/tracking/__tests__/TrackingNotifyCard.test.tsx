// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TrackingNotifyCard } from '../TrackingNotifyCard';

const base = {
  demo: false,
  currentLocation: null,
  pushPublicKey: 'key',
  pushEnv: 'supported' as const,
  notifyError: null,
  turningOff: false,
  onNotifyMe: vi.fn(),
  onTurnOff: vi.fn(),
};

describe('TrackingNotifyCard', () => {
  it('offers Notify me before subscribing', () => {
    render(<TrackingNotifyCard {...base} notifyState="idle" />);
    expect(screen.getByRole('button', { name: /notify me/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /turn off/i })).toBeNull();
  });

  it('offers Turn off after subscribing and calls onTurnOff', () => {
    const onTurnOff = vi.fn();
    render(<TrackingNotifyCard {...base} notifyState="done" onTurnOff={onTurnOff} />);
    expect(screen.getByText(/on the list/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /turn off alerts for this run/i }));
    expect(onTurnOff).toHaveBeenCalledOnce();
  });

  it('disables Turn off while the request is in flight', () => {
    render(<TrackingNotifyCard {...base} notifyState="done" turningOff />);
    expect((screen.getByRole('button', { name: /turning off/i }) as HTMLButtonElement).disabled).toBe(true);
  });
});
