import { pm25ToAqi } from './aqi.js';
import { IMPACT } from './impact.js';

const pad = (h) => `${String(h).padStart(2, '0')}:00`;

/**
 * Lowest and highest 2-hour PM2.5 windows between 06:00 and 21:00.
 * @param {Array<{hour: number, pm25: number}>} [forecast]
 * @returns {{ best: {label: string, avgPm25: number} | null, worst: {label: string, avgPm25: number} | null }}
 */
export function findWindows(forecast) {
  const usable = (forecast || [])
    .filter((p) => Number.isFinite(p.hour) && Number.isFinite(p.pm25) && p.hour >= 6 && p.hour <= 21)
    .sort((a, b) => a.hour - b.hour);
  let best = null;
  let worst = null;
  for (let i = 0; i < usable.length - 1; i++) {
    if (usable[i + 1].hour !== usable[i].hour + 1) continue;
    const avg = (usable[i].pm25 + usable[i + 1].pm25) / 2;
    const win = { label: `${pad(usable[i].hour)}-${pad(usable[i].hour + 2)}`, avgPm25: Math.round(avg) };
    if (!best || avg < best.avgPm25) best = win;
    if (!worst || avg > worst.avgPm25) worst = win;
  }
  return { best, worst };
}

/**
 * Returns true if the household includes any sensitive group member.
 * @param {{ children?: number, seniors?: number, respiratory?: boolean, heart?: boolean, pregnant?: boolean }} h
 * @returns {boolean}
 */
export function isSensitive(h) {
  return h.children > 0 || h.seniors > 0 || h.respiratory || h.heart || h.pregnant;
}

function addIndoorActions(add, level, home, best) {
  if (level >= 2) {
    if (home.hasPurifier) {
      add('purifier', 95, 'Run your purifier in the room where you spend the most time',
        'Keep doors and windows closed, use auto or high mode, and put it in the bedroom at night. Check that the filter is not overdue.', 'Free');
    } else if (home.budget === 'premium') {
      add('purifier', 92, 'Get a HEPA purifier sized to your main room',
        'Choose a CADR of about two-thirds of the room area in square feet (or 5 air changes per hour). Avoid ozone-emitting "ionisers".', 'Premium');
    } else if (home.budget === 'low') {
      add('diy_filter', 90, 'Build a Corsi-Rosenthal box filter',
        'Tape four MERV 13 filters to a box fan to form a cube. Use only a fan in good condition, run it attended in occupied rooms, and keep cords clear of foot traffic.', 'Under about 1500 INR');
    }
    add('seal_room', home.hasPurifier ? 60 : 88, 'Make one room your clean room',
      'Close windows and doors, seal gaps with draught strips or damp towels, and keep the family there during peak hours.', 'Free');
  }
  if (level >= 1) {
    const when = best ? `Today the cleanest window looks like ${best.label} (about ${best.avgPm25} ug/m3).` : 'Air out briefly around midday rather than early morning or late evening.';
    add('ventilate_smart', 70, 'Air out the home only in the cleanest window', `${when} Open windows for 10-15 minutes, then close them.`, 'Free');
    add('damp_clean', 30, 'Clean with a damp cloth, not a dry broom', 'Wet-wipe surfaces and damp-mop floors to keep settled dust down.', 'Free');
  }
}

function addOutdoorActions(add, level, sensitive, household, best) {
  if (level >= 2) {
    const exercise = sensitive
      ? 'Move exercise indoors and keep walks short. Children and seniors should avoid outdoor play during peak hours.'
      : (best ? `If you exercise outdoors, do it in the ${best.label} window and keep intensity moderate.` : 'Prefer indoor exercise or keep intensity moderate.');
    add('reduce_exertion', level >= 4 ? 93 : 80, 'Shift or soften outdoor exercise', exercise, 'Free');
  }
  if (level >= 3) {
    add('mask', level >= 4 ? 91 : 75, 'Wear a fitted N95/FFP2 if you must go out',
      'Pick a model that seals around nose and chin and check for leaks. Cloth and loose surgical masks give limited protection. Young children usually cannot get a good fit, so prefer keeping them indoors; do not force masks on babies or toddlers.', 'About 50-150 INR each');
  }
  if (household.children > 0 && level >= 3) {
    add('school', 85, 'Ask the school to move outdoor activity indoors on bad-air days',
      'Request AQI-based rules for PE, assemblies and queues. A short written message from several parents is more effective.', 'Free');
  }
}

function addCookingAndCommuteActions(add, home, commute, worst) {
  if (['biomass', 'kerosene'].includes(home.cooking)) {
    add('cooking_fuel', 89, 'Plan a switch from biomass or kerosene to a cleaner fuel',
      'Look at LPG/PNG connection schemes or an induction hob for daily boiling. Even partial switching helps. Until then, cook with doors or windows open away from the sleeping area.', 'Varies; check local subsidies');
  } else {
    add('cooking_ventilate', 55, 'Use the exhaust fan and lids when cooking',
      'Run the chimney or exhaust fan during and 10 minutes after cooking, and use lids to cut smoke and steam.', 'Free');
  }

  if (commute.mode === 'car') {
    add('commute_shift', 72, 'Swap some car trips for transit, carpooling or trip-chaining',
      'Start with one or two days a week. Combine errands into a single trip and share school or office runs with neighbours.', 'Often saves money');
  } else if (commute.mode === 'two_wheeler') {
    add('commute_shift', 72, 'Choose lower-traffic roads and think about a transit day',
      'Avoid the busiest corridors in peak hours. A well-fitted N95 matters most on two-wheelers. Consider transit one or two days a week.', 'Free to low');
  } else if (commute.mode === 'walk' || commute.mode === 'bike') {
    add('commute_shift', 66, 'Keep your clean commute, and shift it to calmer roads and hours',
      worst ? `Avoid ${worst.label} when possible and use side streets away from heavy traffic.` : 'Use side streets away from heavy traffic and avoid early-morning and late-evening peaks.', 'Free');
  } else {
    add('commute_shift', 50, 'Wait for buses and trains in covered or indoor areas',
      'Stand away from idling vehicles and wear a fitted N95 on very bad days.', 'Free');
  }
}

/**
 * Builds a ranked, fully explained plan. Pure function: no I/O, so it is easy to test.
 * @param {object} opts
 * @param {number} opts.pm25 - Current PM2.5 concentration in ug/m3
 * @param {'india' | 'us'} [opts.standard='india'] - AQI standard
 * @param {object} opts.household - Household sensitivity flags and counts
 * @param {object} opts.home - Home cooking fuel, purifier ownership, and budget
 * @param {object} opts.commute - Primary commute mode
 * @param {Array<{hour: number, pm25: number}>} [opts.forecast] - Hourly PM2.5 forecast
 * @returns {object} Ranked action plan with AQI summary, windows, and health note
 */
export function buildPlan({ pm25, standard = 'india', household, home, commute, forecast }) {
  const aqi = pm25ToAqi(pm25, standard);
  const sensitive = isSensitive(household);
  // Sensitive groups get advice one level more cautious (capped at 5).
  const level = Math.min(5, aqi.severity + (sensitive ? 1 : 0));
  const { best, worst } = findWindows(forecast);
  const assumptions = [];
  if (!best) assumptions.push('No hourly forecast available, so time-of-day advice is generic (winter peaks are typically early morning and late evening).');
  if (sensitive) assumptions.push('Your household includes a sensitive group, so advice is one level more cautious than the general-population category.');

  const candidates = [];
  const add = (id, priority, title, steps, cost) => candidates.push({ id, priority, title, steps, cost, ...IMPACT[id] });

  addIndoorActions(add, level, home, best);
  addOutdoorActions(add, level, sensitive, household, best);
  addCookingAndCommuteActions(add, home, commute, worst);

  // Always relevant
  add('no_burning', 78, 'Do not burn waste, leaves or wood near your home',
    'Report open burning to your municipal helpline. Use municipal waste collection and compost garden waste.', 'Free');
  add('co_safety', level >= 3 ? 94 : 40, 'Never run a charcoal, wood or gas heater in a closed room',
    'Use an electric heater or extra layers instead. Carbon monoxide has no smell and can be deadly in a sealed room.', 'Free');
  add('community', level >= 2 ? 45 : 25, 'Start one shared action with your building or school',
    'Ideas: a no-burning pledge, water sprinkling for dust, a carpool WhatsApp group, or a shared air quality monitor.', 'Free');

  candidates.sort((a, b) => b.priority - a.priority);
  const actions = candidates.map(({ priority, ...rest }) => rest);

  const protocol = level >= 4
    ? 'Stay-indoors protocol: keep windows closed, run filtration, avoid outdoor exercise, limit trips, and wear a fitted N95/FFP2 if you must go out.'
    : null;

  return {
    standard: aqi.standardName,
    pm25: Math.round(pm25 * 10) / 10,
    aqi: aqi.aqi,
    category: aqi.category,
    severity: aqi.severity,
    adviceLevel: level,
    summary: `${aqi.standardName} ${aqi.aqi} (${aqi.category}), PM2.5 about ${Math.round(pm25)} ug/m3.${sensitive ? ' Advice is tuned for a sensitive household.' : ''}`,
    protocol,
    bestWindow: best,
    worstWindow: worst,
    doToday: actions.slice(0, 3),
    moreIdeas: actions.slice(3),
    assumptions,
    healthNote: 'Seek medical care urgently for chest pain, severe breathlessness, wheezing not relieved by your usual medicine, fainting or blue lips. This tool offers general guidance, not diagnosis.',
  };
}
