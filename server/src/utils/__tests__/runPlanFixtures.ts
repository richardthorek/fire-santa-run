/**
 * Test runs shaped like a real brigade run (Bungendore 2026: 40 stops, 158
 * turn-by-turn steps), for the run plan PDF tests and print checks.
 */
import type { RunPlanInput } from '../runPlan.js';

const STREETS = [
  'Gibraltar Street', 'Malbon Street', 'Ellendon Street', 'Turallo Terrace', 'Majara Street',
  'Butmaroo Street', 'Molonglo Street', 'Rutledge Street', 'Tarago Road', 'Kings Highway',
  'Trucking Yard Lane', 'Bungendore Road', 'Birchfield Place', 'Elmslea Drive', 'Mick Sherd Oval Road',
];
const MOVES = ['Turn left onto', 'Turn right onto', 'Continue onto', 'Bear left onto', 'At the roundabout, take the 2nd exit onto'];

/**
 * A street-grid route around Bungendore: right-angle blocks with many points per
 * block, so an even thinning would cut corners and Douglas-Peucker must keep them.
 */
export function gridGeometry(blocks: number, pointsPerBlock = 40): [number, number][] {
  const out: [number, number][] = [];
  let lng = 149.4380;
  let lat = -35.2600;
  const block = 0.00045; // about 40 m, so a 158-step run spans a small town (about 3 km)
  for (let b = 0; b < blocks; b += 1) {
    const dir = b % 4; // east, north, east, south: a zig-zag across town
    for (let p = 0; p < pointsPerBlock; p += 1) {
      // A gentle wobble of about 2 m, as real road geometry has.
      const wobble = 0.00002 * Math.sin((p / pointsPerBlock) * Math.PI * 3);
      const along = dir === 0 || dir === 2;
      out.push([Number((lng + (along ? 0 : wobble)).toFixed(6)), Number((lat + (along ? wobble : 0)).toFixed(6))]);
      if (dir === 0 || dir === 2) lng += block / pointsPerBlock;
      else if (dir === 1) lat += (block / pointsPerBlock) * (b % 8 === 1 ? 1 : -0.6);
      else lat -= (block / pointsPerBlock) * 0.5;
    }
  }
  out.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  return out;
}

/** Turns as Mapbox saves them: [instruction prefix, maneuver type, modifier]. */
const TURNS: Array<[string, string, string]> = [
  ['Turn left onto', 'turn', 'left'],
  ['Turn right onto', 'turn', 'right'],
  ['Continue onto', 'new name', 'straight'],
  ['Bear left onto', 'turn', 'slight left'],
  ['At the roundabout, take the 2nd exit onto', 'roundabout', 'straight'],
  ['Turn sharp right onto', 'turn', 'sharp right'],
  ['Make a U-turn and continue on', 'turn', 'uturn'],
  ['At the roundabout, take the 1st exit onto', 'roundabout', 'left'],
];
const HEADINGS = ['north', 'east', 'south', 'west', 'northeast', 'southwest'];

/**
 * A route that covers a town rather than a strip: a serpentine of 80 m blocks,
 * 12 to a row, each row one block north of the last, so the run fills a square
 * of about 1 km and the printed map has room for turn arrows between the stops.
 */
export function townGeometry(blocks: number, pointsPerBlock = 20): [number, number][] {
  const out: [number, number][] = [];
  let lng = 149.4300;
  let lat = -35.2700;
  const blockLng = 0.00088; // about 80 m at this latitude
  const blockLat = 0.00072; // about 80 m
  const perRow = 12;
  let row = 0;
  let inRow = 0;
  for (let b = 0; b < blocks; b += 1) {
    const north = inRow === perRow;
    const dLng = north ? 0 : (row % 2 === 0 ? blockLng : -blockLng);
    const dLat = north ? blockLat : 0;
    for (let p = 0; p < pointsPerBlock; p += 1) {
      out.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
      lng += dLng / pointsPerBlock;
      lat += dLat / pointsPerBlock;
    }
    if (north) { row += 1; inRow = 0; } else inRow += 1;
  }
  out.push([Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  return out;
}

export function makeRunPlanInput(
  stopCount: number,
  stepCount: number,
  opts: { longInstructions?: boolean; notes?: boolean; legacySteps?: boolean; town?: boolean } = {},
): RunPlanInput {
  const blocks = Math.max(8, Math.round(stepCount * 0.9));
  const geometry = opts.town ? townGeometry(blocks) : gridGeometry(blocks);
  const stopIndex = (i: number) => Math.min(geometry.length - 1, Math.round((i / Math.max(1, stopCount - 1)) * (geometry.length - 1)));
  const stops = Array.from({ length: stopCount }, (_, i) => {
    const point = geometry[stopIndex(i)];
    const minutes = 17 * 60 + 30 + i * 4;
    const hour = Math.floor(minutes / 60);
    return {
      name: i === 0 ? 'Bungendore Fire Station (start)' : `${STREETS[i % STREETS.length].split(' ')[0]} stop ${i + 1}`,
      address: `${10 + i} ${STREETS[i % STREETS.length]}, Bungendore NSW 2621`,
      coordinates: point,
      plannedTime: `${hour > 12 ? hour - 12 : hour}:${String(minutes % 60).padStart(2, '0')} pm`,
      notes: opts.notes && i % 7 === 3 ? 'Gate code 4471. Park on the verge, not the driveway. Lolly bag for the twins.' : undefined,
    };
  });
  const legs = stopCount - 1;
  // Mapbox shape: each leg is "depart", some turns, then "arrive" at the next
  // stop. Legacy steps (and runs with too few steps) are plain turns only.
  const shaped = !opts.legacySteps && legs > 0 && stepCount >= legs * 2;
  const plan: Array<{ text: string; type?: string; modifier?: string; leg: number; at?: [number, number] }> = [];
  if (shaped) {
    const base = Math.floor(stepCount / legs);
    const extra = stepCount - base * legs;
    for (let leg = 0; leg < legs; leg += 1) {
      const n = base + (leg < extra ? 1 : 0);
      const street = STREETS[(leg * 2) % STREETS.length];
      plan.push({ text: `Head ${HEADINGS[leg % HEADINGS.length]} on ${street}`, type: 'depart', leg });
      // Each turn happens on the route line, spread evenly through the leg.
      const g0 = stopIndex(leg);
      const g1 = stopIndex(leg + 1);
      for (let t = 0; t < n - 2; t += 1) {
        const [move, type, modifier] = TURNS[(leg * 3 + t) % TURNS.length];
        const at = geometry[Math.round(g0 + ((t + 1) / (n - 1)) * (g1 - g0))];
        plan.push({ text: `${move} ${STREETS[(leg * 3 + t + 1) % STREETS.length]}`, type, modifier, leg, at });
      }
      plan.push({ text: `Your destination is on the ${leg % 2 ? 'left' : 'right'}`, type: 'arrive', modifier: leg % 2 ? 'left' : 'right', leg });
    }
  } else {
    for (let i = 0; i < stepCount; i += 1) plan.push({ text: `${MOVES[i % MOVES.length]} ${STREETS[(i * 3) % STREETS.length]}`, leg: -1 });
  }
  const steps = plan.map((p, i) => {
    const instruction = opts.longInstructions && p.type !== 'arrive'
      ? `${p.text}, then keep to the left lane past the community hall and the playground while watching for children on the footpath near stop ${Math.floor(i / 3) + 1}`
      : p.text;
    return {
      // Some saved steps already carry their number; the PDF must print it once.
      instruction: i % 10 === 0 ? `${i + 1}. ${instruction}` : instruction,
      distance: p.type === 'arrive' ? 0 : 80 + ((i * 137) % 1900),
      ...(p.type ? { type: p.type, modifier: p.modifier, location: p.type === 'arrive' ? stops[p.leg + 1].coordinates : p.at } : {}),
    };
  });
  return {
    name: 'Christmas Eve - Bungendore',
    brigadeName: 'Bungendore Rural Fire Brigade',
    date: 'Saturday 19 December 2026',
    startTime: '5:30 pm',
    timeZoneLabel: 'AEDT',
    timeZone: 'Australia/Sydney',
    distanceMetres: 24_500,
    durationSeconds: 3 * 3600 + 10 * 60,
    stops,
    geometry: { coordinates: geometry },
    steps,
  };
}
