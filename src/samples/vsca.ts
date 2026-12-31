// The two plans the app offers to start from: VPSR's Ferrari 296 GT3 #77 (GTD PRO) at
// the VSCA Roar Before the 24 and the 24 Hours of Daytona, 2027. Rules, green flag times
// and drivers come from the VSCA 2027 regulations; the car figures are estimates until
// practice replaces them, and the plan lists them so the app can say so.
import { applyVsca, newDriver, newPlan, type Plan } from '../model';

/** Car figures that are guesses, not measured: shown on the Overview until confirmed */
export const VSCA_ESTIMATES = ['lap time', 'fuel per lap', 'tank size', 'pit lane loss', 'refuel rate', 'tyre change time', 'in-sim time of day'];

const team = () => [
  { ...newDriver(0, 'Tomás Silva'), id: 'tomas' },
  { ...newDriver(1, 'Miguel Pinto'), id: 'miguel' },
  { ...newDriver(2, 'Luís Cunha'), id: 'luis' },
];

function vscaDaytona(id: string, name: string, greenUtc: string, durationMin: number, notes: Partial<Plan['notes']>, driverIds?: string[]): Plan {
  const base = newPlan('team');
  const green = Date.parse(greenUtc);
  const offsetMin = 30;
  const plan: Plan = {
    ...base,
    id,
    name,
    eventKind: 'league',
    event: {
      sessionStart: new Date(green - offsetMin * 60_000).toISOString(),
      greenFlagOffsetMin: offsetMin,
      durationMin,
      // VSCA posts the in-sim start time in the Race Center: the real race's 13:40 for now
      simStart: '13:40',
      track: 'Daytona International Speedway (Road Course)',
      car: 'Ferrari 296 GT3 #77 (GTD PRO)',
    },
    // Estimates: replace with the Practice tab's numbers ("Use in the plan")
    baseLapTime: 107,
    fuel: { ...base.fuel, tankL: 104, perLapL: 3.15 },
    pit: { stopSec: 69, tireSec: 25, tiresByDefault: true, laneLossSec: 34, fillRate: 3 },
    drivers: team().filter((d) => !driverIds || driverIds.includes(d.id)).map((d, i) => ({ ...newDriver(i, d.name), id: d.id })),
    stints: [],
    notes: { ...base.notes, ...notes },
    estimates: [...VSCA_ESTIMATES],
  };
  return applyVsca(plan);
}

/** Roar Before the 24: 9 Jan 2027, green flag 16:00 GMT, 2h40, exactly 2 drivers (Tomás and Luís; qualifier not decided) */
export const roarPlan = (): Plan =>
  vscaDaytona('vsca-2027-roar', 'VSCA Roar Before the 24 · Daytona 2h40', '2027-01-09T16:00:00Z', 160, {
    registeringDrivers: 'Tomás Silva and Luís Cunha.',
    qualifyingDriver: '',
    goals: 'The finishing order sets the grid for the 24 Hours of Daytona.',
    general:
      'VSCA 2027: 0:10 to 1:55 in the car per driver (missing it puts us last in class). The qualifier must start. Fuel and tyres together (IMSA). No fast repairs, dynamic weather. Drive-through at 10x incidents, 1x off per 15 clean minutes.',
  }, ['tomas', 'luis']);

/** 24 Hours of Daytona: 16 Jan 2027, green flag 15:00 GMT, 3 to 5 drivers */
export const daytona24Plan = (): Plan =>
  vscaDaytona('vsca-2027-daytona-24', 'VSCA 24 Hours of Daytona', '2027-01-16T15:00:00Z', 1440, {
    qualifyingDriver: '',
    goals: 'Endurance Cup points at 6h, 12h, 18h and the finish. Grid from the Roar result.',
    practice: 'Optional 1 hour free practice before the race server opens.',
    general:
      'VSCA 2027: 2:00 to 13:00 in the car per driver (missing it puts us last in class). The starting driver follows the Race Briefing for this event. Fuel and tyres together (IMSA). No fast repairs, dynamic weather. Drive-through at 10x incidents, 1x off per 15 clean minutes.',
  });
