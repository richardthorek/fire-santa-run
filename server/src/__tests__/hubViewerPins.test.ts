/**
 * Waiting-spot fan-out: only authenticated connections (the navigator's
 * broadcaster socket and the signed-in overview's editor socket) receive the
 * k-anonymous cells. Anonymous public viewers never receive viewer-pins, and
 * nobody ever receives a pin id.
 */
import { describe, it, expect } from 'vitest';
import type { WebSocket } from 'ws';
import { hub } from '../realtime/hub.js';

function fakeSocket() {
  const sent: string[] = [];
  const ws = { readyState: 1, send: (data: string) => sent.push(data) } as unknown as WebSocket;
  const pinMessages = () => sent.map((s) => JSON.parse(s)).filter((m) => m.type === 'viewer-pins');
  return { ws, sent, pinMessages };
}

describe('hub viewer-pins fan-out', () => {
  it('sends cells (no ids) to the navigator and the signed-in overview, never to public viewers', () => {
    const routeId = 'route-pins-1';
    const viewer = fakeSocket();
    const navigator = fakeSocket();
    const overview = fakeSocket();
    hub.add(routeId, 'viewer', viewer.ws);
    hub.add(routeId, 'broadcaster', navigator.ws);
    hub.add(routeId, 'editor', overview.ws);

    hub.setViewerPin(routeId, 'secret-pin-a', 151.2091, -33.8691);
    hub.setViewerPin(routeId, 'secret-pin-b', 151.2092, -33.8692);
    // Two people only: the cell is withheld.
    expect(navigator.pinMessages().at(-1).cells).toEqual([]);

    hub.setViewerPin(routeId, 'secret-pin-c', 151.2093, -33.8693);
    const expected = [{ lng: 151.209, lat: -33.869, count: 3 }];
    expect(navigator.pinMessages().at(-1).cells).toEqual(expected);
    expect(overview.pinMessages().at(-1).cells).toEqual(expected);
    expect(overview.pinMessages().at(-1).total).toBe(3);

    expect(viewer.pinMessages()).toEqual([]);
    expect(viewer.sent.join('')).not.toContain('secret-pin');
    expect(navigator.sent.join('')).not.toContain('secret-pin');
    expect(overview.sent.join('')).not.toContain('secret-pin');

    hub.remove(routeId, 'viewer', viewer.ws);
    hub.remove(routeId, 'broadcaster', navigator.ws);
    hub.remove(routeId, 'editor', overview.ws);
  });

  it('replays the current cells to an authenticated socket on join, but not to a viewer', () => {
    const routeId = 'route-pins-2';
    const keepAlive = fakeSocket();
    hub.add(routeId, 'broadcaster', keepAlive.ws);
    for (const id of ['a', 'b', 'c']) hub.setViewerPin(routeId, id, 150.0001, -34.0001);

    const lateViewer = fakeSocket();
    const lateOverview = fakeSocket();
    hub.add(routeId, 'viewer', lateViewer.ws);
    hub.add(routeId, 'editor', lateOverview.ws);

    expect(lateViewer.pinMessages()).toEqual([]);
    expect(lateOverview.pinMessages().at(-1).cells).toEqual([{ lng: 150, lat: -34, count: 3 }]);

    hub.remove(routeId, 'viewer', lateViewer.ws);
    hub.remove(routeId, 'editor', lateOverview.ws);
    hub.remove(routeId, 'broadcaster', keepAlive.ws);
  });
});
