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

export function makeRunPlanInput(stopCount: number, stepCount: number, opts: { longInstructions?: boolean; notes?: boolean } = {}): RunPlanInput {
  const geometry = gridGeometry(Math.max(8, Math.round(stepCount * 0.9)));
  const stops = Array.from({ length: stopCount }, (_, i) => {
    const point = geometry[Math.min(geometry.length - 1, Math.round((i / Math.max(1, stopCount - 1)) * (geometry.length - 1)))];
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
  const steps = Array.from({ length: stepCount }, (_, i) => {
    const street = STREETS[(i * 3) % STREETS.length];
    const base = `${MOVES[i % MOVES.length]} ${street}`;
    const instruction = opts.longInstructions
      ? `${base}, then keep to the left lane past the community hall and the playground while watching for children on the footpath near stop ${Math.floor(i / 3) + 1}`
      : base;
    // Some saved steps already carry their number; the PDF must print it once.
    return { instruction: i % 10 === 0 ? `${i + 1}. ${instruction}` : instruction, distance: 80 + ((i * 137) % 1900) };
  });
  return {
    name: '2026 Bungendore Santa Run',
    brigadeName: 'Bungendore Rural Fire Brigade',
    date: 'Saturday 19 December 2026',
    startTime: '5:30 pm',
    timeZoneLabel: 'Sydney time',
    timeZone: 'Australia/Sydney',
    distanceMetres: 23_400,
    durationSeconds: 3 * 3600 + 10 * 60,
    stops,
    geometry: { coordinates: geometry },
    steps,
  };
}
