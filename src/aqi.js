/**
 * PM2.5 -> AQI conversion and categorisation.
 * Each row: [upperConcentration (ug/m3), aqiLow, aqiHigh, label].
 * The lower concentration bound is the previous row's upper bound (0 for the first row).
 * Sources: CPCB National AQI (India) and US EPA AQI (2024 PM2.5 breakpoints).
 */
export const STANDARDS = {
  india: {
    name: 'India NAQI',
    rows: [
      [30, 0, 50, 'Good'],
      [60, 51, 100, 'Satisfactory'],
      [90, 101, 200, 'Moderate'],
      [120, 201, 300, 'Poor'],
      [250, 301, 400, 'Very Poor'],
      [500, 401, 500, 'Severe'],
    ],
  },
  us: {
    name: 'US EPA AQI',
    rows: [
      [9, 0, 50, 'Good'],
      [35.4, 51, 100, 'Moderate'],
      [55.4, 101, 150, 'Unhealthy for Sensitive Groups'],
      [125.4, 151, 200, 'Unhealthy'],
      [225.4, 201, 300, 'Very Unhealthy'],
      [500.4, 301, 500, 'Hazardous'],
    ],
  },
};

/**
 * @param {number} pm25 concentration in ug/m3
 * @param {'india'|'us'} standard
 * @returns {{aqi:number, category:string, severity:number, standardName:string}}
 *  severity is 0 (best) .. 5 (worst) and drives the advice logic.
 */
export function pm25ToAqi(pm25, standard = 'india') {
  const table = STANDARDS[standard];
  if (!table) throw new RangeError(`Unknown AQI standard: ${standard}`);
  if (typeof pm25 !== 'number' || !Number.isFinite(pm25) || pm25 < 0) {
    throw new RangeError('pm25 must be a non-negative finite number');
  }
  const capped = Math.min(pm25, table.rows[table.rows.length - 1][0]);
  let lower = 0;
  for (let i = 0; i < table.rows.length; i++) {
    const [upper, aqiLow, aqiHigh, label] = table.rows[i];
    if (capped <= upper) {
      const span = upper - lower;
      const aqi = span === 0 ? aqiHigh : aqiLow + ((capped - lower) / span) * (aqiHigh - aqiLow);
      return { aqi: Math.round(aqi), category: label, severity: i, standardName: table.name };
    }
    lower = upper;
  }
  throw new Error('AQI lookup failed');
}
