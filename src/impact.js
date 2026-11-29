/**
 * Transparent impact table. Every number is a RANGE with a stated confidence and evidence basis.
 * We deliberately avoid false precision and fear-based framing.
 */
export const IMPACT = {
  purifier: {
    personal: 'A properly sized HEPA purifier in a closed room can cut indoor PM2.5 by roughly 40-80%.',
    collective: 'No effect on outdoor air; it protects the people in that room.',
    confidence: 'High',
    evidence: 'Controlled studies of HEPA filtration. Real results depend on sizing (CADR), leaks and run time.',
  },
  diy_filter: {
    personal: 'A box fan with a MERV 13 filter (Corsi-Rosenthal box) can cut PM2.5 in a small room by roughly 30-70%.',
    collective: 'No effect on outdoor air; it protects the people in that room.',
    confidence: 'Medium',
    evidence: 'Published test results of Corsi-Rosenthal boxes; performance varies with build quality.',
  },
  seal_room: {
    personal: 'Closing windows and sealing gaps in one "clean room" often lowers indoor PM2.5 by roughly 10-40% versus leaky rooms.',
    collective: 'None directly. It is a free first step while you arrange better filtration.',
    confidence: 'Medium',
    evidence: 'Indoor/outdoor ratio studies; leaky buildings benefit most.',
  },
  ventilate_smart: {
    personal: 'Airing the home in the cleanest window instead of at peak hours helps keep indoor levels lower for the rest of the day.',
    collective: 'None directly.',
    confidence: 'Medium',
    evidence: "Winter PM2.5 usually peaks in early morning and late evening; today's hourly forecast shows your best window.",
  },
  mask: {
    personal: 'A well-fitted N95/FFP2 filters at least 94-95% of fine particles; real-world protection depends heavily on fit and can drop sharply with leaks.',
    collective: 'None. A mask protects only the wearer.',
    confidence: 'Medium',
    evidence: 'Filter ratings are lab-tested at 94-95%+; fit studies show wide real-world variation. Cloth and loose surgical masks give limited protection.',
  },
  reduce_exertion: {
    personal: 'Hard exercise can raise breathing rate several times above resting, so you inhale several times more particles. Moving it indoors or to a cleaner window lowers your dose.',
    collective: 'None directly.',
    confidence: 'High',
    evidence: 'Respiratory physiology; widely reflected in WHO and EPA guidance.',
  },
  cooking_fuel: {
    personal: 'Moving from biomass or kerosene to LPG, PNG or electric cooking typically removes most cooking-related indoor PM2.5 (often more than half of household exposure where biomass is used).',
    collective: 'Fewer neighbourhood smoke sources. Effect grows with the number of households that switch.',
    confidence: 'Medium',
    evidence: 'WHO household air pollution guidelines; magnitude varies by home and stove.',
  },
  cooking_ventilate: {
    personal: 'Running an exhaust fan and using lids can cut cooking-related PM2.5 peaks by roughly 20-60%.',
    collective: 'Small. It moves some emissions outdoors, so combine with cleaner fuel where possible.',
    confidence: 'Medium',
    evidence: 'Kitchen ventilation studies; depends on fan capture and window use.',
  },
  commute_shift: {
    personal: 'Your own exposure may rise or fall depending on route, so prefer lower-traffic roads and indoor transit waiting areas.',
    collective: 'Each avoided petrol-car trip saves roughly 0.12-0.20 kg CO2 per km plus some local NOx and particles.',
    confidence: 'Medium',
    evidence: 'Typical passenger-car emission factors; CO2 is a climate gas, while local smog depends on NOx and particles.',
  },
  no_burning: {
    personal: 'Avoiding burning near your home removes a direct source of fine particles and toxic gases.',
    collective: 'A single burning pile can visibly worsen air for a whole street. Stopping it is one of the highest-leverage community actions.',
    confidence: 'High',
    evidence: 'Open burning is a well-documented source of PM2.5 and toxic gases.',
  },
  damp_clean: {
    personal: 'Damp-mopping and wet-wiping stops settled dust from being kicked back into the air. The effect is modest but free.',
    collective: 'None directly.',
    confidence: 'Low',
    evidence: 'Indoor dust resuspension studies; small effect on PM2.5 specifically.',
  },
  school: {
    personal: "Skipping outdoor PE and assemblies at peak pollution cuts children's dose when their lungs are most vulnerable.",
    collective: 'Sets a local norm; school policies reach many families at once.',
    confidence: 'Medium',
    evidence: 'Children breathe more air per kilogram of body weight; schools in several cities follow AQI-based activity rules.',
  },
  community: {
    personal: "Indirect: cleaner shared surroundings reduce everyone's exposure over time.",
    collective: 'Dust control, no-burning rules and carpool drives target shared sources. Impact grows with participation.',
    confidence: 'Medium',
    evidence: 'City-level action plans; results depend on enforcement and uptake.',
  },
  co_safety: {
    personal: 'Prevents carbon monoxide poisoning, which can be fatal in a closed room with burning fuel.',
    collective: 'None directly.',
    confidence: 'High',
    evidence: 'Standard safety guidance from health authorities.',
  },
};

/**
 * Calculate CO2 saved by skipping car trips, returned as an estimated low/high range.
 * @param {number} km - Distance in kilometers
 * @param {number} [trips=1] - Number of avoided car trips
 * @param {number} [households=1] - Number of participating households
 * @returns {{ lowKg: number, highKg: number }}
 */
export function carTripSavings(km, trips = 1, households = 1) {
  for (const [name, v] of [['km', km], ['trips', trips], ['households', households]]) {
    if (!Number.isFinite(v) || v < 0) throw new RangeError(`${name} must be a non-negative number`);
  }
  const total = km * trips * households;
  return { lowKg: round1(total * 0.12), highKg: round1(total * 0.2) };
}

function round1(n) {
  return Math.round(n * 10) / 10;
}
