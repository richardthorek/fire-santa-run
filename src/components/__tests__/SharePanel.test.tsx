import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SharePanel } from '../SharePanel';
import type { Route } from '../../types';

const route = {
  id: 'r1',
  name: 'Northside Santa Run',
  date: '2026-12-24',
  startTime: '19:30',
  timeZone: 'Australia/Sydney',
  shareableLink: 'https://santa.example/track/r1',
} as unknown as Route;

describe('SharePanel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    // @ts-expect-error test cleanup of an optional browser API
    delete navigator.share;
  });

  it('hides the poster for families and shows it for organisers', () => {
    const { unmount } = render(<SharePanel route={route} />);
    expect(screen.queryByText(/Poster/)).toBeNull();
    unmount();
    render(<SharePanel route={route} audience="organiser" />);
    expect(screen.getByText(/Poster/)).toBeTruthy();
  });

  it('falls back to copying the message and announces it to screen readers', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<SharePanel route={route} />);
    fireEvent.click(screen.getByRole('button', { name: /copy message to share/i }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Message copied!'));
    expect(writeText.mock.calls[0][0]).toMatch(/7:30\s?pm AEDT/i);
    expect(writeText.mock.calls[0][0]).not.toContain('Sydney');
  });

  it('uses the native share sheet when available', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { share });
    render(<SharePanel route={route} />);
    fireEvent.click(screen.getByRole('button', { name: /^share$/i }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0][0].text).toContain('https://santa.example/track/r1');
  });
});
