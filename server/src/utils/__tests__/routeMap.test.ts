// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import zlib from 'node:zlib';
import { fitMapView, projectToImage, TILE_SIZE, type MapView } from '../mapProjection.js';
import { planTurnArrows, turnArrowShape, type MapStep } from '../routeMapDrawing.js';
import { buildBaseMapRequest, routeMapPoints, MAP_IMAGE_SIZE, BASE_MAP_PADDING } from '../runPlan.js';
import { buildRunPlanPdf, MAP_ARROW_A3, MAP_PIN_A3, type RunPlanTrace } from '../runPlanPdf.js';
import { buildPosterPdf, buildQrPng, POSTER_ARROW_A3, type PosterInput } from '../posterPdf.js';
import { fetchRouteBaseMap } from '../runPlanService.js';
import { makeRunPlanInput } from './runPlanFixtures.js';

type Pt = [number, number];

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function pageCount(pdf: Buffer): number {
  return (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
}

function pdfText(pdf: Buffer): string {
  let text = '';
  for (const [, body] of pdf.toString('latin1').matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content: string;
    try { content = zlib.inflateSync(Buffer.from(body, 'latin1')).toString('latin1'); } catch { continue; }
    for (const tj of content.matchAll(/\[(.*?)\] TJ/g)) {
      for (const hex of tj[1].matchAll(/<([0-9a-fA-F]*)>/g)) text += Buffer.from(hex[1], 'hex').toString('latin1');
      text += '\n';
    }
  }
  return text;
}

describe('Web Mercator projection of the base map', () => {
  it('projects known points to the expected @2x pixels', () => {
    const world: MapView = { centre: [0, 0], zoom: 0, width: 512, height: 512, scale: 2 };
    expect(projectToImage(world, [0, 0])).toEqual([512, 512]);
    const [x, y] = projectToImage(world, [90, 0]);
    expect(x).toBeCloseTo(768, 6);
    expect(y).toBeCloseTo(512, 6);
    // The top edge of the Mercator world is about 85.0511 N.
    expect(projectToImage(world, [-180, 85.0511287798])[0]).toBeCloseTo(0, 6);
    expect(projectToImage(world, [-180, 85.0511287798])[1]).toBeCloseTo(0, 4);
  });

  it('puts a point one logical pixel east of the centre two image pixels right at zoom 15', () => {
    const view: MapView = { centre: [149.438, -35.26], zoom: 15, width: 980, height: 1280, scale: 2 };
    const onePx = 360 / (TILE_SIZE * 2 ** 15);
    const [x, y] = projectToImage(view, [149.438 + onePx, -35.26]);
    expect(x).toBeCloseTo(980 + 2, 6);
    expect(y).toBeCloseTo(1280, 6);
  });

  it('fits the route at the largest zoom that keeps it inside the padding', () => {
    const points = routeMapPoints(makeRunPlanInput(40, 158));
    const view = fitMapView(points, MAP_IMAGE_SIZE, BASE_MAP_PADDING)!;
    const inside = (v: MapView) => points.every(p => {
      const [x, y] = projectToImage(v, p).map(n => n / v.scale);
      return x >= BASE_MAP_PADDING - 0.5 && x <= v.width - BASE_MAP_PADDING + 0.5 && y >= BASE_MAP_PADDING - 0.5 && y <= v.height - BASE_MAP_PADDING + 0.5;
    });
    expect(inside(view)).toBe(true);
    expect(inside({ ...view, zoom: view.zoom + 0.02 })).toBe(false);
  });

  it('asks Mapbox for a plain base map at that centre and zoom, well under the URL limit', () => {
    const request = buildBaseMapRequest(routeMapPoints(makeRunPlanInput(40, 158)), 'pk.test-token')!;
    const { centre, zoom } = request.view;
    expect(request.url).toContain(`/styles/v1/mapbox/streets-v12/static/${centre[0]},${centre[1]},${zoom},0/980x1280@2x?`);
    expect(request.url).not.toMatch(/path-|pin-|geojson|\/auto\//);
    expect(request.url.length).toBeLessThan(8192);
  });
});

describe('turn arrows', () => {
  // A plain plane: 1e-5 degrees = 1 point, north up.
  const project = ([lng, lat]: Pt): Pt => [(lng - 149) * 1e5, (-35 - lat) * 1e5 + 1000];
  const east = (n: number, from: Pt): Pt[] => Array.from({ length: n }, (_, i) => [from[0] + i * 0.00005, from[1]]);
  const bounds = { x: -1e6, y: -1e6, width: 2e6, height: 2e6 };

  function arrowFor(geometry: Pt[], step: MapStep) {
    return planTurnArrows({ geometry, steps: [step], project, size: 22, pins: [], bounds }).arrows[0];
  }

  it('points north after a left turn from an eastbound street', () => {
    const corner: Pt = [149.001, -35.001];
    const geometry = [...east(20, [149.0, -35.001]), corner, ...Array.from({ length: 20 }, (_, i) => [corner[0], corner[1] + (i + 1) * 0.00005] as Pt)];
    const arrow = arrowFor(geometry, { type: 'turn', modifier: 'left', location: corner });
    expect(arrow.dir[0]).toBeCloseTo(0, 3);
    expect(arrow.dir[1]).toBeCloseTo(-1, 3); // up the page
    // It comes in from the left (the west) and bends up.
    expect(arrow.shaft[0][0]).toBeLessThan(project(corner)[0]);
  });

  it('points south after a right turn from an eastbound street', () => {
    const corner: Pt = [149.001, -35.001];
    const geometry = [...east(20, [149.0, -35.001]), corner, ...Array.from({ length: 20 }, (_, i) => [corner[0], corner[1] - (i + 1) * 0.00005] as Pt)];
    const arrow = arrowFor(geometry, { type: 'turn', modifier: 'right', location: corner });
    expect(arrow.dir[0]).toBeCloseTo(0, 3);
    expect(arrow.dir[1]).toBeCloseTo(1, 3); // down the page
  });

  it('uses the modifier when the route has no line', () => {
    const steps: MapStep[] = [
      { type: 'turn', modifier: 'straight', location: [149.0, -35.001] },
      { type: 'turn', modifier: 'left', location: [149.001, -35.001] },
    ];
    const { arrows } = planTurnArrows({ geometry: [], steps, project, size: 22, pins: [], bounds });
    // The first has nothing before it; the second arrives eastbound and turns left (north).
    expect(arrows).toHaveLength(1);
    expect(arrows[0].dir[1]).toBeCloseTo(-1, 6);
  });

  it('draws a U-turn as a hairpin pointing back the way the truck came', () => {
    const shape = turnArrowShape([100, 100], [1, 0], [-1, 0], 22, 'uturn', 1);
    expect(shape.kind).toBe('uturn');
    expect(shape.dir).toEqual([-1, -0]);
    // Turning right on paper (y down) puts the return leg below the approach.
    expect(shape.tip[1]).toBeGreaterThan(shape.shaft[0][1]);
  });

  it('leaves out an arrow that would cover a stop pin, and keeps arrows apart', () => {
    const corner: Pt = [149.001, -35.001];
    const geometry = [...east(20, [149.0, -35.001]), corner, ...Array.from({ length: 20 }, (_, i) => [corner[0], corner[1] + (i + 1) * 0.00005] as Pt)];
    const step: MapStep = { type: 'turn', modifier: 'left', location: corner };
    const [px, py] = project(corner);
    const blocked = planTurnArrows({ geometry, steps: [step], project, size: 22, pins: [{ cx: px + 5, cy: py - 5, r: 10 }], bounds });
    expect(blocked.arrows).toHaveLength(0);
    expect(blocked.skipped).toBe(1);
    const twice = planTurnArrows({ geometry, steps: [step, step], project, size: 22, pins: [], bounds });
    expect(twice.arrows).toHaveLength(1);
  });

  it('is at least 14 pt long on A4 in both PDFs', () => {
    expect(MAP_ARROW_A3 * Math.SQRT1_2).toBeGreaterThanOrEqual(14);
    expect(POSTER_ARROW_A3 * Math.SQRT1_2).toBeGreaterThanOrEqual(14);
  });
});

describe('run plan map arrows', () => {
  it('draws turn arrows on the page 1 map, inside it and clear of every pin', async () => {
    const input = makeRunPlanInput(40, 158, { town: true });
    const view = buildBaseMapRequest(routeMapPoints(input), 'pk.test-token')!.view;
    const trace = {} as RunPlanTrace;
    await buildRunPlanPdf(input, { image: PNG, view }, { trace });
    const map = trace.items.find(i => i.kind === 'map')!;
    const arrows = trace.items.filter(i => i.kind === 'map-arrow');
    expect(arrows.length).toBeGreaterThan(10);
    const turnSteps = input.steps.filter(s => s.location && s.type !== 'arrive' && s.type !== 'depart').length;
    expect(arrows.length + (trace.skippedArrows ?? 0)).toBe(turnSteps);
    const fit = map.width / view.width;
    const pins = input.stops.map(s => {
      const [x, y] = projectToImage(view, s.coordinates);
      // Stop markers are circles centred on the stop, as on the poster.
      return [map.x + (x / 2) * fit, map.y + (y / 2) * fit];
    });
    for (const a of arrows) {
      expect(a.page).toBe(0);
      expect(a.x).toBeGreaterThanOrEqual(map.x);
      expect(a.y).toBeGreaterThanOrEqual(map.y);
      expect(a.x + a.width).toBeLessThanOrEqual(map.x + map.width);
      expect(a.y + a.height).toBeLessThanOrEqual(map.y + map.height);
      for (const [cx, cy] of pins) {
        // The arrow's box centre is never inside a pin.
        expect(Math.hypot(a.x + a.width / 2 - cx, a.y + a.height / 2 - cy)).toBeGreaterThan(MAP_PIN_A3 / 2);
      }
    }
  });

  it('keeps the "Map not available" fallback when there is no map', async () => {
    const trace = {} as RunPlanTrace;
    const pdf = await buildRunPlanPdf(makeRunPlanInput(5, 8), null, { trace });
    expect(trace.items.some(i => i.kind === 'map-placeholder')).toBe(true);
    expect(trace.items.some(i => i.kind === 'map-arrow')).toBe(false);
    expect(pdfText(pdf)).toContain('Map not available');
  });
});

describe('poster map page', () => {
  function posterInput(map: PosterInput['map']): PosterInput {
    const plan = makeRunPlanInput(40, 158);
    const start = Date.UTC(2026, 11, 24, 6, 0);
    return {
      brigadeName: 'Bungendore Rural Fire Brigade',
      brigadeLocation: 'Bungendore NSW',
      routeName: plan.name,
      dayLabel: 'Thursday 24 December',
      timeLabel: '5:00 pm AEDT',
      zoneLabel: 'AEDT',
      timeZone: 'Australia/Sydney',
      shareUrl: 'https://santa.example.org/track/route_1',
      stops: plan.stops.map((s, i) => ({ name: s.name, arrival: start + i * 4 * 60_000, coordinates: s.coordinates })),
      geometry: plan.geometry!.coordinates,
      steps: plan.steps,
      map,
    };
  }
  const view = buildBaseMapRequest(routeMapPoints(makeRunPlanInput(40, 158)), 'pk.test-token')!.view;

  it('adds a second page with the map when a map is returned', async () => {
    for (const size of ['A3', 'A4'] as const) {
      const input = posterInput({ image: PNG, view });
      const pdf = await buildPosterPdf(input, await buildQrPng(input.shareUrl), size);
      expect(pageCount(pdf)).toBe(2);
      const text = pdfText(pdf);
      expect(text).toContain("Santa's route");
      expect(text).toContain('Powered by Fire Santa Run');
      expect(text).not.toContain('Map not available');
    }
  });

  it('is the one poster page, with no map wording, when the map is null or unreadable', async () => {
    for (const map of [null, { image: Buffer.from('not an image'), view }]) {
      const input = posterInput(map);
      const pdf = await buildPosterPdf(input, await buildQrPng(input.shareUrl));
      expect(pageCount(pdf)).toBe(1);
      const text = pdfText(pdf);
      expect(text).not.toContain("Santa's route");
      expect(text).not.toContain('Map not available');
    }
  });
});

describe('fetching the base map', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('returns the image with its view, and never logs the token or the URL', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(url); return new Response(PNG, { status: 200 }); }));
    const map = await fetchRouteBaseMap(makeRunPlanInput(40, 158), { MAPBOX_TOKEN: 'pk.secret-token' });
    expect(map?.image.equals(PNG)).toBe(true);
    expect(urls[0]).toContain(`${map!.view.centre[0]},${map!.view.centre[1]},${map!.view.zoom},0/`);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })));
    expect(await fetchRouteBaseMap(makeRunPlanInput(40, 158), { MAPBOX_TOKEN: 'pk.secret-token' })).toBeNull();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('pk.secret-token');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('api.mapbox.com');
    expect(await fetchRouteBaseMap(makeRunPlanInput(40, 158), {})).toBeNull();
  });
});
