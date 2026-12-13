/**
 * Waiting-spot fan-out: the navigator and public viewers both receive the
 * k-anonymous cells; nobody ever receives a pin id or a lone viewer's spot.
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
  it('sends cells (no ids) to viewers and the navigator once a cell reaches 3', () => {
    const routeId = 'route-pins-1';
    const viewer = fakeSocket();
    const navigator = fakeSocket();
    hub.add(routeId, 'viewer', viewer.ws);
    hub.add(routeId, 'broadcaster', navigator.ws);

    hub.setViewerPin(routeId, 'secret-pin-a', 151.2091, -33.8691);
    hub.setViewerPin(routeId, 'secret-pin-b', 151.2092, -33.8692);
    // Two people only: the cell is withheld from everyone.
    expect(viewer.pinMessages().at(-1).cells).toEqual([]);
    expect(viewer.pinMessages().at(-1).total).toBe(0);

    hub.setViewerPin(routeId, 'secret-pin-c', 151.2093, -33.8693);
    const lastViewer = viewer.pinMessages().at(-1);
    expect(lastViewer.cells).toEqual([{ lng: 151.209, lat: -33.869, count: 3 }]);
    expect(lastViewer.total).toBe(3);
    expect(navigator.pinMessages().at(-1).cells).toEqual(lastViewer.cells);
    expect(viewer.sent.join('')).not.toContain('secret-pin');

    hub.remove(routeId, 'viewer', viewer.ws);
    hub.remove(routeId, 'broadcaster', navigator.ws);
  });

  it('gives a viewer only the visible-cell total, never the raw count of sharers', () => {
    const routeId = 'route-pins-2';
    const navigator = fakeSocket();
    hub.add(routeId, 'broadcaster', navigator.ws);
    for (const id of ['a', 'b', 'c']) hub.setViewerPin(routeId, id, 150.0001, -34.0001);
    hub.setViewerPin(routeId, 'lonely', 149.5, -35.5); // a cell of one

    const late = fakeSocket();
    hub.add(routeId, 'viewer', late.ws); // replay on join
    const msg = late.pinMessages().at(-1);
    expect(msg.cells).toEqual([{ lng: 150, lat: -34, count: 3 }]);
    expect(msg.total).toBe(3);
    expect(navigator.pinMessages().at(-1).total).toBe(4);

    hub.remove(routeId, 'viewer', late.ws);
    hub.remove(routeId, 'broadcaster', navigator.ws);
  });
});
