'use strict';

/**
 * CleanAir Companion — desktop dashboard controller.
 * No inline scripts/styles and no innerHTML: all DOM is built with textContent.
 * Live data: Open-Meteo (geocoding, air quality, weather). No API key needed.
 */

const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';

/* ---------- tiny helpers ---------- */
function el(tag, text, cls, attrs) {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = text;
  if (cls) n.className = cls;
  if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
  return n;
}
function sv(tag, attrs, parent, text) {
  const n = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (text !== undefined) n.textContent = text;
  if (parent) parent.appendChild(n);
  return n;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const store = {
  get(k, d) { try { const v = localStorage.getItem('cleanair_' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('cleanair_' + k, JSON.stringify(v)); } catch { /* ignore */ } },
  wipe() { try { Object.keys(localStorage).filter((k) => k.startsWith('cleanair_')).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ } },
};
const fmt1 = (n) => Number(n).toFixed(1);
const hr12 = (h) => { const hh = ((h % 24) + 24) % 24; return `${hh % 12 || 12} ${hh >= 12 ? 'PM' : 'AM'}`; };

/* ---------- AQI maths ---------- */
const INDIA_ROWS = [[30, 0, 50, 'Good'], [60, 51, 100, 'Satisfactory'], [90, 101, 200, 'Moderate'], [120, 201, 300, 'Poor'], [250, 301, 400, 'Very Poor'], [500, 401, 500, 'Severe']];
const US_ROWS = [[9, 0, 50, 'Good'], [35.4, 51, 100, 'Moderate'], [55.4, 101, 150, 'Unhealthy for Sensitive Groups'], [125.4, 151, 200, 'Unhealthy'], [225.4, 201, 300, 'Very Unhealthy'], [500.4, 301, 500, 'Hazardous']];
function calcAqi(pm25, standard) {
  const rows = standard === 'us' ? US_ROWS : INDIA_ROWS;
  const p = Math.max(0, Math.min(pm25, rows[rows.length - 1][0]));
  let lower = 0;
  for (let i = 0; i < rows.length; i++) {
    const [upper, lo, hi, label] = rows[i];
    if (p <= upper) {
      const span = upper - lower;
      return { aqi: Math.round(span === 0 ? hi : lo + ((p - lower) / span) * (hi - lo)), category: label, severity: i };
    }
    lower = upper;
  }
  return { aqi: 500, category: rows[5][3], severity: 5 };
}
const SEV_COLORS = ['#10b981', '#84cc16', '#f59e0b', '#f97316', '#ef4444', '#b91c1c'];
const cigs = (pm) => pm / 22; // Berkeley Earth rule of thumb

/* ---------- weather codes ---------- */
const WLAB = { clear: ['Clear & sunny', '☀️'], night: ['Clear night', '🌙'], fog: ['Fog', '🌫️'], rain: ['Rain', '🌧️'], snow: ['Snow', '❄️'], storm: ['Thunderstorm', '⛈️'] };
function wmo(code, isDay) {
  let cond = 'clear', label = null, emoji = null;
  if (code === 1 || code === 2) { label = 'Partly cloudy'; emoji = isDay ? '⛅' : '☁️'; }
  else if (code === 3) { label = 'Overcast'; emoji = '☁️'; }
  else if (code === 45 || code === 48) cond = 'fog';
  else if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) cond = 'rain';
  else if ((code >= 71 && code <= 77) || code === 85 || code === 86) cond = 'snow';
  else if (code >= 95) cond = 'storm';
  if (cond === 'clear' && !isDay) cond = 'night';
  const base = WLAB[cond];
  return { cond, label: label || base[0], emoji: emoji || base[1] };
}

/* ---------- state ---------- */
const DEFAULT_PROFILE = { children: 0, seniors: 0, respiratory: false, heart: false, pregnant: false, cooking: 'lpg', commute: 'transit', budget: 'low', hasPurifier: false };
const S = {
  place: store.get('place', { name: 'Pune, Maharashtra, India', short: 'Pune', lat: 18.5204, lon: 73.8567 }),
  std: store.get('std', 'india'),
  profile: Object.assign({}, DEFAULT_PROFILE, store.get('profile', {})),
  selected: new Set(store.get('selected', [])),
  log: store.get('log', {}),
  live: null, sim: null, lastSev: null, lastAqi: null, mapSel: 0, mapZoom: 10, watchTimer: null, lastFetch: Date.now(), isSample: true,
  chat: [],
};

function sampleLive() {
  const hourly = [];
  const now = new Date();
  for (let i = 0; i < 24; i++) {
    const d = new Date(now.getTime() + i * 3600e3);
    const h = d.getHours();
    const pm = 38 + 22 * Math.cos(((h - 7) / 24) * 2 * Math.PI) ** 2 - 8 * Math.sin(((h - 14) / 24) * 2 * Math.PI);
    const t = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(h).padStart(2, '0')}:00`;
    hourly.push({ t, pm: Math.max(8, pm) });
  }
  const daily = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d, i) => ({ day: d, code: [0, 2, 3, 61, 0][i], max: 28 - i, min: 14 - i }));
  return { pm25: 38, pm10: 70, no2: 24, o3: 48, temp: 24, hum: 48, wind: 14, code: 0, isDay: true, blh: 900, hourly, daily, grid: [], time: '' };
}

/* ---------- derived view ---------- */
function view() {
  const L = S.live;
  const sim = S.sim;
  const pm25 = sim ? sim.pm25 : L.pm25;
  const isDay = sim ? sim.weather !== 'night' : L.isDay;
  const w = sim ? { cond: sim.weather, label: WLAB[sim.weather][0], emoji: WLAB[sim.weather][1] } : wmo(L.code, L.isDay);
  const a = calcAqi(pm25, S.std);
  const factor = sim ? pm25 / Math.max(1, L.pm25) : 1;
  const hours = L.hourly.map((h) => ({ t: h.t, pm: h.pm * factor }));
  return Object.assign({ pm25, isDay, w, hours, L, sim: !!sim }, a);
}
const isSensitive = (p) => p.children > 0 || p.seniors > 0 || p.respiratory || p.heart || p.pregnant;
function riskLabel(sev, sens) {
  return ['Low', 'Low', 'Elevated', 'High', 'Very high', 'Severe'][clamp(sev + (sens ? 1 : 0), 0, 5)];
}

/* ---------- windows & trap ---------- */
function pickWindows(hrs) {
  if (hrs.length < 3) return null;
  let best = null, worst = null, bestAny = null;
  for (let i = 0; i < hrs.length - 1; i++) {
    const avg = (hrs[i].pm + hrs[i + 1].pm) / 2;
    const h = +hrs[i].t.slice(11, 13);
    if (h >= 6 && h <= 20 && (!best || avg < best.avg)) best = { i, avg, t: hrs[i].t };
    if (!bestAny || avg < bestAny.avg) bestAny = { i, avg, t: hrs[i].t };
    if (!worst || avg > worst.avg) worst = { i, avg, t: hrs[i].t };
  }
  best = best || bestAny;
  const d0 = hrs[0].t.slice(0, 10);
  const lab = (o) => { const h = +o.t.slice(11, 13); return `${hr12(h)}–${hr12(h + 2)}${o.t.slice(0, 10) === d0 ? '' : ' (tomorrow)'}`; };
  const dayAvg = hrs.reduce((s, h) => s + h.pm, 0) / hrs.length;
  best.label = lab(best); worst.label = lab(worst);
  return { best, worst, dayAvg, shift: clamp(best.avg / Math.max(1, dayAvg), 0.4, 1) };
}
function trapIndex(wind, hum, blh) {
  let s = 0;
  if (blh != null) s += blh < 350 ? 2 : blh < 800 ? 1 : 0;
  s += wind < 6 ? 2 : wind < 12 ? 1 : 0;
  if (hum >= 80) s += 1;
  const f = s / (blh != null ? 5 : 3);
  const parts = [`wind ${Math.round(wind)} km/h`, `humidity ${Math.round(hum)}%`];
  if (blh != null) parts.push(`mixing layer about ${Math.round(blh)} m`);
  const tail = ` (${parts.join(', ')}).`;
  if (f >= 0.6) return { level: 'high', label: 'High smog-trap risk', text: 'Calm, damp, shallow air is trapping smoke and fine particles near the ground' + tail };
  if (f >= 0.3) return { level: 'moderate', label: 'Moderate smog-trap risk', text: 'Some air movement, but particles can still linger in local pockets' + tail };
  return { level: 'low', label: 'Good dispersion', text: 'Breezy, well-mixed air is helping disperse pollutants' + tail };
}

/* ---------- exposure model & actions ---------- */
const BAND = { free: 0, low: 1, premium: 2 };
function baseParams(p, W) {
  return {
    commuteH: p.commute === 'wfh' ? 0 : 1.5,
    cf: { transit: 1, car: 0.7, two_wheeler: 1.2, bike: 1.2, walk: 1.15, wfh: 1 }[p.commute] || 1,
    leisureH: 1, leisureShift: 1,
    ratio: p.hasPurifier ? 0.35 : 0.6,
    add: { biomass: 60, kerosene: 25, lpg: 8, png: 4, electric: 2 }[p.cooking] || 8,
    mask: false,
    shift: W ? W.shift : 1,
  };
}
function exposure(par, pm) {
  const indoorH = 24 - par.commuteH - par.leisureH;
  const m = par.mask ? 0.4 : 1;
  const tot = indoorH * (par.ratio * pm + par.add) + par.commuteH * pm * par.cf * m + par.leisureH * pm * par.leisureShift * m;
  return tot / 24;
}
const ACTIONS = [
  { id: 'n95', title: 'Wear a fitted N95 / FFP2 on your commute and outdoors', cat: 'Outdoors', band: 'low', cost: [60, 150], conf: 'High if fitted',
    steps: 'Use an N95, FFP2 or KN95 (not a cloth or surgical mask). Press the nose strip, check there are no gaps (beards leak), and reuse only while clean and dry.',
    why: 'A well-fitted N95 filters at least 95% of fine particles; real-world protection is nearer 50–80% because of leaks.',
    col: 1, colText: 'Mostly a private benefit.', applies: (p, V) => V.pm25 >= 30, mut: (q) => { q.mask = true; } },
  { id: 'seal', title: 'Seal leaks and keep windows shut at the dirtiest hours', cat: 'Indoors', band: 'free', cost: [0, 200], conf: 'High',
    steps: 'Close windows and vents in the polluted hours, roll a towel along door gaps, close the chimney flue and keep the bedroom closed as your clean room.',
    why: 'Closed rooms keep out roughly 20–50% of outdoor fine particles, and more with weatherstripping.',
    col: 0, colText: 'Private benefit.', applies: () => true, mut: (q) => { q.ratio *= 0.8; } },
  { id: 'purifier', title: 'Buy a HEPA purifier sized for your main room', cat: 'Indoors', band: 'premium', cost: [6000, 15000], conf: 'High',
    steps: 'Pick a HEPA purifier whose CADR suits the room (see the sizer in the What-if lab). Run it in the bedroom with doors closed, high speed for the first hour.',
    why: 'In a closed room a correctly sized HEPA purifier typically cuts indoor PM2.5 by 50–80%.',
    col: 0, colText: 'Private benefit, but a shared "clean room" can help elders next door.', applies: (p) => !p.hasPurifier, mut: (q) => { q.ratio *= 0.5; } },
  { id: 'diy', title: 'Build a Corsi-Rosenthal box (DIY purifier)', cat: 'Indoors', band: 'low', cost: [1500, 2500], conf: 'Medium–High',
    steps: 'Tape four MERV-13 (or HEPA-grade) furnace filters into a cube with a box fan on top, airflow upward. Run it on low or medium in the room you use most.',
    why: 'Independent tests show these boxes can match commercial purifiers on airflow per rupee; filters need replacing every few months.',
    col: 2, colText: 'Easy to build together at a community workshop.', applies: (p) => !p.hasPurifier, mut: (q) => { q.ratio *= 0.6; } },
  { id: 'purifierRun', title: 'Get more from your purifier', cat: 'Indoors', band: 'free', cost: [0, 0], conf: 'Medium',
    steps: 'Run it in the bedroom with doors and windows shut, high speed for the first hour, then auto. Clean the pre-filter monthly and replace HEPA on schedule.',
    why: 'Purifiers only help if the room is closed and the filter is fresh.',
    col: 0, colText: 'Private benefit.', applies: (p) => p.hasPurifier, mut: (q) => { q.ratio *= 0.85; } },
  { id: 'timeOutdoor', title: 'Move outdoor time to the cleanest window', cat: 'Routine', band: 'free', cost: [0, 0], conf: 'Medium',
    steps: 'Schedule walks, school pickups and play for the cleanest 2-hour window shown today. Avoid early morning and late evening when smog traps pollutants.',
    why: 'PM2.5 can differ by 2–3× between the best and worst hours of the day in winter.',
    col: 0, colText: 'Private benefit.', applies: () => true, mut: (q, c) => { q.leisureShift = c.shift; } },
  { id: 'kidsIndoor', title: 'Keep vigorous play, PE and long walks indoors on smoggy days', cat: 'Family', band: 'free', cost: [0, 0], conf: 'Medium', sensitive: true,
    steps: 'On Moderate-or-worse days swap running games for indoor play, ask the school to move PE inside, and keep the inhaler or medicines close.',
    why: 'Hard breathing multiplies how much fine particulate gets deep into the lungs, and children and elders are more vulnerable.',
    col: 3, colText: 'Ask your school or society to adopt an AQI-based outdoor-activity rule.', applies: (p) => p.children > 0 || p.seniors > 0 || p.respiratory || p.heart, mut: (q) => { q.leisureH *= 0.4; } },
  { id: 'cookVent', title: 'Vent cooking smoke every time', cat: 'Kitchen', band: 'free', cost: [0, 0], conf: 'Medium–High',
    steps: 'Run the chimney or exhaust fan on high (or crack a window with a fan blowing outward) while cooking and for 15 minutes after. Use lids and a pressure cooker, and keep children out of the kitchen.',
    why: 'Cooking is often the biggest indoor source. Extraction cuts kitchen PM2.5 substantially, especially for biomass and kerosene.',
    col: 1, colText: 'Less smoke leaks to neighbours.', applies: (p) => p.cooking !== 'electric', mut: (q) => { q.add *= 0.55; } },
  { id: 'cookSwitch', title: 'Switch to LPG, PNG or an induction hob', cat: 'Kitchen', band: 'premium', cost: [2500, 6000], conf: 'High',
    steps: 'Move away from wood, dung, crop waste or kerosene. Check whether local clean-cooking schemes or subsidies apply to your household before you buy.',
    why: 'Clean fuels can cut household cooking particulate by an order of magnitude compared with open biomass fires.',
    col: 6, colText: 'Smoke from many chimneys adds up on winter nights, so each switch helps the whole lane.', applies: (p) => p.cooking === 'biomass' || p.cooking === 'kerosene', mut: (q) => { q.add = 2; } },
  { id: 'wetClean', title: 'Wet-mop and skip incense, mosquito coils and candles', cat: 'Indoors', band: 'free', cost: [0, 0], conf: 'Medium',
    steps: 'Damp-mop or use a HEPA vacuum instead of sweeping. On smoggy days avoid incense, coils and candles indoors; use a repellent that does not burn.',
    why: 'Sweeping and burning things indoors add fine particles right where you breathe.',
    col: 0, colText: 'Private benefit.', applies: () => true, mut: (q) => { q.add *= 0.85; } },
  { id: 'transit', title: 'Swap some solo car or scooter trips for transit, carpool or cycling', cat: 'Transport', band: 'free', cost: [0, 0], conf: 'Medium',
    steps: 'Pick two commute days a week, carpool with neighbours and combine errands. If you cycle or walk, pick quieter lanes and wear your N95 on smoggy days.',
    why: 'Fewer vehicles means less tail-pipe PM, NOx and CO₂ for everyone. Note: inside a closed car you can be slightly better protected than on a bus, so your own exposure may not fall.',
    col: 8, colText: 'Traffic is one of the largest controllable winter smog sources in cities.', applies: (p) => p.commute === 'car' || p.commute === 'two_wheeler', mut: (q) => { q.cf = 1; } },
  { id: 'noBurn', title: 'Never burn leaves, trash or crop waste, and report burning', cat: 'Community', band: 'free', cost: [0, 0], conf: 'Medium',
    steps: 'Bag garden waste for collection or compost it. Say no to winter bonfires and call your municipal helpline for open burning.',
    why: 'Open burning is a major winter source of fine particles at neighbourhood scale.',
    col: 9, colText: 'One of the cheapest community actions with a visible effect.', applies: () => true, mut: (q) => { q.ratio *= 0.97; } },
  { id: 'noIdle', title: 'Switch the engine off when waiting', cat: 'Transport', band: 'free', cost: [0, 0], conf: 'Medium',
    steps: 'Turn the engine off at signals longer than a minute, at school gates and at pickups. Ask your school or society to make the gate a no-idling zone.',
    why: 'Idling vehicles emit pollutants while going nowhere, and at school gates children are breathing the exhaust.',
    col: 5, colText: 'Makes gates and lanes cleaner for everyone nearby.', applies: () => true, mut: () => {} },
];
const CAT_ICON = { Outdoors: '😷', Indoors: '🏠', Routine: '⏰', Family: '👨‍👩‍👧', Kitchen: '🍳', Transport: '🚌', Community: '🤝' };

function runPlan(V, W) {
  const p = S.profile;
  const base = baseParams(p, W);
  const E0 = exposure(base, V.pm25);
  const ctx = { shift: W ? W.shift : 1 };
  const sens = isSensitive(p);
  const list = ACTIONS.filter((a) => a.applies(p, V)).map((a) => {
    const q = Object.assign({}, base);
    a.mut(q, ctx);
    const E1 = exposure(q, V.pm25);
    const pct = E0 > 0 ? ((E0 - E1) / E0) * 100 : 0;
    const score = pct + a.col * 1.5 + (sens && a.sensitive ? 6 : 0) + (a.band === 'free' ? 2 : 0);
    return { a, E1, drop: E0 - E1, pct, score };
  });
  list.sort((x, y) => y.score - x.score);
  const allowed = list.filter((r) => BAND[r.a.band] <= BAND[p.budget]);
  return { base, E0, list, allowed, ctx };
}
function applyIds(ids, base, ctx) {
  const q = Object.assign({}, base);
  ACTIONS.forEach((a) => { if (ids.has(a.id)) a.mut(q, ctx); });
  return q;
}
const inrRange = (c) => (c[1] === 0 ? 'Free' : c[0] === c[1] ? `₹${c[0].toLocaleString('en-IN')}` : `₹${c[0].toLocaleString('en-IN')}–${c[1].toLocaleString('en-IN')}`);

/* ---------- motion ---------- */
function initMotion() {
  const btn = $('motion-toggle');
  const saved = store.get('motion', null);
  const prefers = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const apply = (reduced) => {
    document.documentElement.classList.toggle('reduced-motion', reduced);
    btn.setAttribute('aria-pressed', String(reduced));
    $('motion-text').textContent = reduced ? 'Motion: Reduced' : 'Motion: On';
  };
  apply(saved === null ? prefers : saved === true);
  btn.addEventListener('click', () => { const r = !document.documentElement.classList.contains('reduced-motion'); apply(r); store.set('motion', r); });
}
const reduced = () => document.documentElement.classList.contains('reduced-motion');

/* ---------- scene ---------- */
function buildFx() {
  const rain = $('fx-rain'), snow = $('fx-snow');
  for (let i = 0; i < 26; i++) {
    const x = 10 + i * 24 + (i % 3) * 6;
    const l = sv('line', { class: 'rain-drop', x1: x, y1: 20, x2: x - 6, y2: 38, stroke: '#38bdf8', 'stroke-width': 2.2, 'stroke-linecap': 'round' }, rain);
    l.setAttribute('opacity', '0.85');
    l.style.animationDelay = `${(i % 9) * 0.09}s`;
  }
  for (let i = 0; i < 22; i++) {
    const c = sv('circle', { class: 'snow-dot', cx: 15 + i * 29, cy: 10, r: 2 + (i % 3), fill: '#fff' }, snow);
    c.style.animationDelay = `${(i % 11) * 0.45}s`;
  }
}
function setScene(V) {
  const sc = $('scene');
  sc.dataset.weather = V.w.cond;
  sc.dataset.daynight = V.isDay ? 'day' : 'night';
  sc.dataset.aqiState = V.severity === 2 ? 'worried' : V.severity >= 3 ? 'cough' : 'smile';
  sc.dataset.mask = V.severity >= 3 ? 'true' : 'false';
  sc.dataset.badAir = V.severity >= 3 ? 'true' : 'false';
  const k = clamp(V.pm25 / 220, 0, 1);
  $('haze').setAttribute('opacity', String(0.08 + k * 0.62));
  $('haze-flat').setAttribute('opacity', String(k * 0.28));
  $('speech-bubble').textContent = mascotTip(V);
}
function mascotTip(V) {
  const hi = V.severity >= 3;
  if (hi) {
    return `⚠️ Keep yourself inside home! Air quality is ${V.category} (AQI ${V.aqi}) — close windows, run a purifier, and avoid going outdoors.`;
  }
  switch (V.w.cond) {
    case 'fog': return 'Misty morning. Dress warmly and watch air levels as the moisture clears.';
    case 'rain': return 'Rain can wash down coarse dust, but fine PM2.5 often lingers. Check indoor air before opening windows.';
    case 'snow': return 'Snowy chill! Keep warm and ventilate in short bursts.';
    case 'storm': return 'Sudden gusts can whip up street dust. Keep windows closed until the storm settles.';
    case 'night': return 'Quiet evening air. Keep the bedroom clean and rest well.';
    default: return 'Clear skies and fresh air! A good window to ventilate and get outside.';
  }
}
function pulse(cls, ms) {
  if (reduced()) return;
  const h = $('hero');
  h.classList.remove(cls); void h.offsetWidth; h.classList.add(cls);
  setTimeout(() => h.classList.remove(cls), ms);
}

/* ---------- gauge ---------- */
let gaugeFrame = null, gaugeShown = 0;
function animateGauge(to) {
  if (gaugeFrame) cancelAnimationFrame(gaugeFrame);
  const from = gaugeShown;
  const dur = reduced() ? 10 : 900;
  const t0 = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - p, 3);
    const cur = from + (to - from) * e;
    $('gauge-value').textContent = String(Math.round(cur));
    $('needle').setAttribute('transform', `rotate(${(-90 + 180 * clamp(cur, 0, 300) / 300).toFixed(1)} 130 130)`);
    if (p < 1) gaugeFrame = requestAnimationFrame(step); else gaugeShown = to;
  };
  gaugeFrame = requestAnimationFrame(step);
}

/* ---------- banners ---------- */
function banner(type, title, desc, step) {
  const area = $('aqi-banner-area');
  area.replaceChildren();
  const worse = type === 'worse';
  const b = el('div', undefined, `aqi-banner ${worse ? 'aqi-banner-worse' : 'aqi-banner-better'}`, { role: worse ? 'alert' : 'status' });
  const t = el('div', undefined, 'aqi-banner-title');
  t.appendChild(el('span', worse ? '⚠️' : '🌿'));
  t.appendChild(el('span', title));
  b.appendChild(t);
  b.appendChild(el('p', desc));
  b.appendChild(el('p', `Calm next step: ${step}`, 'aqi-banner-step'));
  area.appendChild(b);
}
function notifyChange(V, oldAqi, oldCat) {
  if (S.lastSev === null) return;
  if (V.severity > S.lastSev || (V.severity === S.lastSev && V.aqi >= (S.lastAqi || 0) + 40)) {
    const step = V.severity >= 4 ? 'Limit outdoor time, seal leaks and run the purifier on high. Wear an N95 if you must go out.' : 'Wear an N95 outdoors and keep windows shut at the dirtiest hours.';
    banner('worse', `Air quality alert: worsened to ${V.category}`, `Air quality moved from ${oldCat} (${oldAqi}) to ${V.category} (${V.aqi}).`, step);
    const h = $('vignette'); h.classList.remove('active'); void h.offsetWidth; if (!reduced()) h.classList.add('active'); setTimeout(() => h.classList.remove('active'), 2500);
    $('scene').dataset.alert = 'true';
    pulse('anim-shake', 750);
    if (store.get('notify', false) && 'Notification' in window && Notification.permission === 'granted') {
      try { new Notification(`Air quality worsened: ${V.category} (${V.aqi})`, { body: step }); } catch { /* ignore */ }
    }
  } else if (V.severity < S.lastSev || (V.severity === S.lastSev && V.aqi <= (S.lastAqi || 0) - 40)) {
    banner('better', `Air quality notice: improved to ${V.category}`, `Air quality moved from ${oldCat} (${oldAqi}) to ${V.category} (${V.aqi}).`, V.severity <= 1 ? 'Clean-air window. Open windows briefly to flush stale indoor air.' : 'Levels are easing. Light outdoor activity is safer now.');
    $('scene').dataset.alert = 'false';
    pulse('anim-hop', 900);
  }
}

/* ---------- TODAY ---------- */
function renderToday(V, W) {
  $('place-name').textContent = S.place.short || S.place.name;
  const L = V.L;
  $('today-sub').textContent = S.isSample ? 'Showing sample data while live data loads…' : `${S.place.name} · ${V.sim ? 'SIMULATED conditions' : 'live data'}${L.time ? ' · ' + L.time.replace('T', ' ') : ''}`;
  document.body.dataset.severity = String(V.severity);
  setScene(V);
  animateGauge(V.aqi);
  $('gauge-unit').textContent = S.std === 'us' ? 'US EPA AQI' : 'India NAQI';
  const g = $('gauge'); g.setAttribute('aria-valuenow', String(V.aqi)); g.setAttribute('aria-label', `Air Quality Index ${V.aqi}, ${V.category}`);
  const pill = $('cat-pill'); pill.textContent = V.category; pill.dataset.severity = String(V.severity);
  const ps = $('pm-stat'); ps.replaceChildren(document.createTextNode('PM2.5 now: '), el('strong', `${fmt1(V.pm25)} µg/m³`));
  $('cig-line').textContent = `≈ ${fmt1(cigs(V.pm25))} cigarettes/day equivalent just by breathing outdoors`;
  $('hero-weather').textContent = `${V.w.emoji} ${V.w.label} · ${Math.round(L.temp)}°C`;
  const risk = riskLabel(V.severity, isSensitive(S.profile));
  $('hero-risk').textContent = `Your risk: ${risk}`;

  // observation tiles
  const grid = $('obs-grid'); grid.replaceChildren();
  const tiles = [
    ['🫁', 'PM2.5', fmt1(V.pm25), 'µg/m³'], ['🌫️', 'PM10', L.pm10 != null ? fmt1(L.pm10 * (V.sim ? V.pm25 / Math.max(1, L.pm25) : 1)) : '–', 'µg/m³'],
    ['🚗', 'NO₂ (traffic)', L.no2 != null ? fmt1(L.no2) : '–', 'µg/m³'], ['☀️', 'Ozone', L.o3 != null ? fmt1(L.o3) : '–', 'µg/m³'],
    ['🌬️', 'Wind', String(Math.round(L.wind)), 'km/h'], ['🌡️', 'Temperature', String(Math.round(L.temp)), '°C'],
    ['💧', 'Humidity', String(Math.round(L.hum)), '%'], ['🕳️', 'Mixing layer', L.blh != null ? String(Math.round(L.blh)) : '–', 'm'],
  ];
  if (L.co != null) tiles.push(['🔥', 'Carbon Monoxide', fmt1(L.co), 'µg/m³']);
  if (L.co2 != null) tiles.push(['🌍', 'Carbon Dioxide', String(Math.round(L.co2)), 'ppm']);
  if (L.dust != null) tiles.push(['💨', 'Dust', fmt1(L.dust), 'µg/m³']);
  if (L.uv != null) tiles.push(['🕶️', 'UV Index', fmt1(L.uv), L.uvClear != null ? `(clear ${fmt1(L.uvClear)})` : '']);
  if (L.nh3 != null) tiles.push(['🌾', 'Ammonia (NH₃)', fmt1(L.nh3), 'µg/m³']);
  tiles.forEach(([ico, lbl, val, unit]) => {
    const t = el('div', undefined, 'obs');
    t.appendChild(el('span', ico, 'obs-ico', { 'aria-hidden': 'true' }));
    const d = el('div');
    d.appendChild(el('div', lbl, 'obs-lbl'));
    const v = el('div', undefined, 'obs-val'); v.appendChild(document.createTextNode(val + ' ')); v.appendChild(el('small', unit)); d.appendChild(v);
    t.appendChild(d); grid.appendChild(t);
  });

  // trap
  const tr = trapIndex(L.wind, L.hum, L.blh);
  const tp = $('trap-pill'); tp.textContent = tr.label; tp.className = `pill trap-${tr.level}`;
  $('trap-desc').textContent = tr.text;

  // windows
  const wn = $('windows'); wn.replaceChildren();
  if (W) {
    const mk = (cls, ico, title, w, sub) => { const d = el('div', undefined, `win ${cls}`); d.appendChild(el('span', ico, 'ico', { 'aria-hidden': 'true' })); const x = el('div'); x.appendChild(el('span', `${title}: ${w.label}`)); x.appendChild(el('small', `${sub} · PM2.5 ≈ ${Math.round(w.avg)} µg/m³`)); d.appendChild(x); return d; };
    wn.appendChild(mk('win-best', '🌿', 'Cleanest 2 hours', W.best, 'Best for a walk, play or a quick airing-out'));
    wn.appendChild(mk('win-worst', '🚫', 'Worst 2 hours', W.worst, 'Stay in, windows shut, purifier on'));
  }
  drawHourly(V, W);

  // forecast
  const fc = $('forecast'); fc.replaceChildren();
  L.daily.forEach((d) => {
    const w = wmo(d.code, true);
    const c = el('div', undefined, 'fday');
    c.appendChild(el('strong', d.day));
    c.appendChild(el('div', w.emoji, 'fe', { 'aria-hidden': 'true' }));
    c.appendChild(el('div', `${Math.round(d.max)}°`, 'ft'));
    c.appendChild(el('div', `${w.label} · low ${Math.round(d.min)}°`, 'fl'));
    fc.appendChild(c);
  });

  // top3
  const plan = runPlan(V, W);
  const t3 = $('top3'); t3.replaceChildren();
  plan.allowed.slice(0, 3).forEach((r) => t3.appendChild(miniAction(r)));

  // sim readouts
  const sa = calcAqi(Number($('sim-pm').value), S.std);
  $('sim-aqi').textContent = `AQI ${sa.aqi} · ${sa.category}`;
}
function miniAction(r) {
  const a = r.a;
  const c = el('article', undefined, 'act');
  c.appendChild(el('h4', `${CAT_ICON[a.cat] || '✅'} ${a.title}`));
  const tags = el('div', undefined, 'tags');
  tags.appendChild(el('span', inrRange(a.cost), `tag ${a.band}`));
  tags.appendChild(el('span', r.pct >= 0.5 ? `−${r.pct.toFixed(0)}% your exposure` : (r.pct < -0.5 ? `+${Math.abs(r.pct).toFixed(0)}% your exposure` : 'Community benefit'), `tag ${r.pct >= 0.5 ? 'good' : r.pct < -0.5 ? 'warn' : ''}`));
  c.appendChild(tags);
  c.appendChild(el('p', a.steps));
  return c;
}
function drawHourly(V, W) {
  const s = $('hourly');
  [...s.querySelectorAll(':not(title)')].forEach((n) => n.remove());
  const hrs = V.hours.slice(0, 24);
  if (!hrs.length) return;
  const maxPm = Math.max(60, ...hrs.map((h) => h.pm)) * 1.1;
  const W0 = 740, H0 = 230, padL = 40, padB = 30, padT = 14;
  const bw = (W0 - padL - 10) / hrs.length;
  const y = (v) => padT + (H0 - padB - padT) * (1 - v / maxPm);
  for (let i = 0; i <= 4; i++) {
    const v = (maxPm * i) / 4;
    sv('line', { x1: padL, x2: W0 - 10, y1: y(v), y2: y(v), stroke: '#e2e8f0', 'stroke-width': 1 }, s);
    sv('text', { x: padL - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 10, fill: '#64748b' }, s, String(Math.round(v)));
  }
  if (W) {
    const mark = (o, color) => sv('rect', { x: padL + o.i * bw - 1, y: padT - 4, width: bw * 2 + 2, height: H0 - padB - padT + 4, rx: 6, fill: 'none', stroke: color, 'stroke-width': 3, 'stroke-dasharray': '6 3' }, s);
    mark(W.best, '#16a34a'); mark(W.worst, '#dc2626');
  }
  hrs.forEach((h, i) => {
    const sev = calcAqi(h.pm, S.std).severity;
    const x = padL + i * bw;
    const r = sv('rect', { x: x + 2, y: y(h.pm), width: bw - 4, height: Math.max(2, H0 - padB - y(h.pm)), rx: 4, fill: SEV_COLORS[sev] }, s);
    sv('title', undefined, r, `${hr12(+h.t.slice(11, 13))}: PM2.5 ${Math.round(h.pm)} µg/m³`);
    if (i % 3 === 0) sv('text', { x: x + bw / 2, y: H0 - 10, 'text-anchor': 'middle', 'font-size': 10, fill: '#475569' }, s, i === 0 ? 'Now' : hr12(+h.t.slice(11, 13)));
  });
  $('chart-summary').textContent = W
    ? `Cleanest around ${W.best.label} (≈${Math.round(W.best.avg)} µg/m³). Worst around ${W.worst.label} (≈${Math.round(W.worst.avg)} µg/m³).`
    : 'Hourly data is not available.';
}

/* ---------- LIVE INTERACTIVE MAP ---------- */
const DIRS = ['Your location', 'North', 'North-east', 'South-east', 'South', 'South-west', 'North-west'];
const lon2x = (lon, z) => ((lon + 180) / 360) * Math.pow(2, z);
const lat2y = (lat, z) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * Math.pow(2, z);

function renderMap(V) {
  const L = V.L;
  const lat = S.place.lat ?? 18.5204;
  const lon = S.place.lon ?? 73.8567;
  const z = clamp(S.mapZoom || 10, 7, 13);

  const tilesBox = $('live-map-tiles');
  const pinsBox = $('live-map-pins');
  if (!tilesBox || !pinsBox) return;

  const wrap = tilesBox.parentElement;
  const W = wrap.clientWidth || 680;
  const H = wrap.clientHeight || 470;
  const cx = lon2x(lon, z);
  const cy = lat2y(lat, z);

  // Render visible 256px Web Mercator map tiles
  tilesBox.replaceChildren();
  const minTx = Math.floor(cx - W / 512) - 1;
  const maxTx = Math.floor(cx + W / 512) + 1;
  const minTy = Math.floor(cy - H / 512) - 1;
  const maxTy = Math.floor(cy + H / 512) + 1;
  const nTiles = Math.pow(2, z);

  for (let tx = minTx; tx <= maxTx; tx++) {
    for (let ty = minTy; ty <= maxTy; ty++) {
      if (ty < 0 || ty >= nTiles) continue;
      const wrappedX = ((tx % nTiles) + nTiles) % nTiles;
      const img = document.createElement('img');
      img.className = 'map-tile';
      img.alt = '';
      img.decoding = 'async';
      img.loading = 'eager';
      img.crossOrigin = 'anonymous';
      img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${ty}/${wrappedX}`;
      img.onerror = () => { img.style.background = '#1e293b'; img.src = ''; };
      img.style.left = `${Math.round(W / 2 + (tx - cx) * 256)}px`;
      img.style.top = `${Math.round(H / 2 + (ty - cy) * 256)}px`;
      tilesBox.appendChild(img);
    }
  }

  // Render clickable AQI pins at exact lat/lon offsets
  pinsBox.replaceChildren();
  const pts = [{ pm: V.pm25, name: DIRS[0], lat, lon }];
  (L.grid || []).forEach((g, i) => {
    const off = OFFS[i] || [0, 0];
    pts.push({
      pm: g * (V.sim ? V.pm25 / Math.max(1, L.pm25) : 1),
      name: DIRS[i + 1],
      lat: lat + off[0],
      lon: lon + off[1],
    });
  });

  S.mapSel = Math.min(S.mapSel, pts.length - 1);
  pts.forEach((p, i) => {
    const a = calcAqi(p.pm, S.std);
    const px = W / 2 + (lon2x(p.lon, z) - cx) * 256;
    const py = H / 2 + (lat2y(p.lat, z) - cy) * 256;
    if (px < -30 || px > W + 30 || py < -30 || py > H + 30) return;

    const btn = el('button', String(a.aqi), `map-pin-btn${i === 0 ? ' map-pin-you' : ''}`, {
      type: 'button',
      'aria-pressed': String(i === S.mapSel),
      'aria-label': `${p.name}: AQI ${a.aqi}, ${a.category}`,
      title: `${p.name}: AQI ${a.aqi} (${a.category})`,
    });
    btn.style.left = `${Math.round(px)}px`;
    btn.style.top = `${Math.round(py)}px`;
    btn.style.backgroundColor = SEV_COLORS[a.severity];
    if (a.severity >= 3) btn.style.color = '#ffffff';

    btn.addEventListener('click', () => {
      S.mapSel = i;
      renderMap(V);
    });
    pinsBox.appendChild(btn);
  });

  const sel = pts[S.mapSel], sa = calcAqi(sel.pm, S.std), d = $('map-detail');
  $('map-sel-title').textContent = sel.name;
  d.replaceChildren();
  d.appendChild(el('span', sa.category, 'pill')).dataset.severity = String(sa.severity);
  d.appendChild(el('p', `AQI ${sa.aqi} (${S.std === 'us' ? 'US EPA' : 'India NAQI'}) · PM2.5 ${fmt1(sel.pm)} µg/m³`));
  const diff = sel.pm - V.pm25;
  d.appendChild(el('p', S.mapSel === 0 ? 'This is your live location.' : (Math.abs(diff) < 2 ? 'About the same as at your location.' : diff < 0 ? `About ${Math.round(-diff)} µg/m³ cleaner than your spot. Consider this direction for a park or school route.` : `About ${Math.round(diff)} µg/m³ dirtier than your spot.`), 'muted'));
  const rk = $('map-rank'); rk.replaceChildren();
  pts.map((p) => ({ p, a: calcAqi(p.pm, S.std) })).sort((x, y) => x.p.pm - y.p.pm).forEach(({ p, a }) => rk.appendChild(el('li', `${p.name}: AQI ${a.aqi} · ${a.category}`)));
}

/* ---------- PLAN ---------- */
function actionCard(r, withToggle) {
  const a = r.a;
  const c = el('article', undefined, 'act');
  c.appendChild(el('h4', `${CAT_ICON[a.cat] || '✅'} ${a.title}`));
  const tags = el('div', undefined, 'tags');
  tags.appendChild(el('span', a.cat, 'tag'));
  tags.appendChild(el('span', inrRange(a.cost), `tag ${a.band}`));
  tags.appendChild(el('span', `Confidence: ${a.conf}`, 'tag'));
  c.appendChild(tags);
  c.appendChild(el('p', a.steps));
  const dl = el('dl');
  const pers = r.pct >= 0.5 ? `Cuts your average daily PM2.5 exposure by about ${r.pct.toFixed(0)}% (≈${fmt1(r.drop)} µg/m³, ${fmt1(cigs(r.drop))} cigarette-equivalents/day).`
    : r.pct <= -0.5 ? `Your own exposure may rise slightly (~${Math.abs(r.pct).toFixed(0)}%), so wear a mask. The benefit is to the community.` : 'Small direct effect on you; the benefit is mostly shared.';
  [['Why it works', a.why], ['Effect on you', pers], ['Effect on the community', a.colText]].forEach(([k, v]) => { dl.appendChild(el('dt', k)); dl.appendChild(el('dd', v)); });
  c.appendChild(dl);
  if (withToggle) {
    const b = el('button', S.selected.has(a.id) ? '✓ In my what-if' : '+ Add to what-if lab', 'secondary act-btn', { type: 'button', 'aria-pressed': String(S.selected.has(a.id)) });
    b.addEventListener('click', () => toggleAction(a.id));
    c.appendChild(b);
  }
  return c;
}
function toggleAction(id) {
  if (S.selected.has(id)) S.selected.delete(id); else S.selected.add(id);
  store.set('selected', [...S.selected]);
  const V = view(), W = pickWindows(V.hours);
  renderPlan(V, W); renderWhatIf(V, W); renderCheckin(V, W);
}
function narrative(V, W, plan) {
  const p = S.profile;
  const who = [];
  if (p.children) who.push(`${p.children} child${p.children > 1 ? 'ren' : ''}`);
  if (p.seniors) who.push(`${p.seniors} older adult${p.seniors > 1 ? 's' : ''}`);
  if (p.respiratory) who.push('someone with a lung condition');
  if (p.heart) who.push('someone with a heart condition');
  if (p.pregnant) who.push('a pregnancy');
  const paras = [];
  paras.push(`Right now ${S.place.short || 'your area'} is at ${V.category} (AQI ${V.aqi}, PM2.5 ${fmt1(V.pm25)} µg/m³). Breathing outdoors all day at this level is roughly like ${fmt1(cigs(V.pm25))} cigarettes.`);
  if (who.length) paras.push(`Your household includes ${who.join(', ')}, who feel the effects sooner, so Puff rates your risk today as ${riskLabel(V.severity, true).toLowerCase()}.`);
  const top = plan.allowed.slice(0, 3);
  const afterE = exposure(applyIds(new Set(top.map((r) => r.a.id)), plan.base, plan.ctx), V.pm25);
  const pct = plan.E0 > 0 ? ((plan.E0 - afterE) / plan.E0) * 100 : 0;
  paras.push(`Your estimated average daily exposure is ${fmt1(plan.E0)} µg/m³. The three steps below could bring it to about ${fmt1(afterE)} µg/m³ (${pct.toFixed(0)}% lower), within your ${p.budget === 'free' ? 'free-only' : p.budget === 'low' ? 'low' : 'purifier'} budget.`);
  if (W) paras.push(`Plan outdoor time for ${W.best.label} and stay in during ${W.worst.label}.`);
  return paras;
}
function protocolText(V) {
  if (V.severity >= 5) return 'Severe air: avoid all outdoor exertion, keep everyone indoors with windows sealed, run purifiers on high and wear an N95 for any essential trip. Seek medical help for breathing difficulty, chest pain or confusion.';
  if (V.severity === 4) return 'Very poor air: limit outdoor time, keep children and elders indoors, and wear a fitted N95 if you go out.';
  if (V.severity === 3 && isSensitive(S.profile)) return 'Poor air and a sensitive household: keep outdoor activity short and gentle, and have medicines and inhalers ready.';
  return '';
}
function routine(V, W, plan) {
  const p = S.profile;
  const items = [];
  if (W) items.push([W.best.label, `Cleanest window. Walk, play, school pickups or open windows for 10 minutes to flush stale air.${V.severity >= 3 ? ' Even now, keep it short and wear a mask.' : ''}`]);
  if (W) items.push([W.worst.label, 'Dirtiest window. Windows shut, purifier on high, avoid exercise and unnecessary trips.']);
  if (p.cooking !== 'electric') items.push(['While cooking', 'Run the chimney or exhaust fan, keep a lid on, and keep children out of the kitchen. Vent for 15 minutes afterwards.']);
  const cm = { car: 'Keep windows up and recirculation on. Consider a carpool.', two_wheeler: 'Wear a fitted N95 and avoid peak traffic if you can.', transit: 'Wear a mask on crowded platforms and in buses.', bike: 'Pick quiet lanes and wear an N95 on poor days.', walk: 'Pick quieter streets, away from traffic and burning.', wfh: 'Stay in and keep the room closed during the worst window.' }[p.commute];
  items.push(['Commute', cm]);
  items.push(['Evening', 'Close windows by sunset. Winter smog is often thickest at night under a shallow inversion.']);
  items.push(['Bedtime', p.hasPurifier ? 'Run the purifier in the bedroom, doors closed.' : 'Keep the bedroom closed. A DIY Corsi-Rosenthal box makes a big difference.']);
  return items;
}
function renderPlan(V, W) {
  const out = $('plan-out');
  out.replaceChildren();
  const plan = runPlan(V, W);
  const head = el('div', undefined, 'card');
  const b = el('p'); b.appendChild(el('span', `${S.std === 'us' ? 'US EPA' : 'India NAQI'}: ${V.aqi} (${V.category})`, 'badge')); head.appendChild(b);
  const narr = el('div', undefined, 'narr');
  narrative(V, W, plan).forEach((t) => narr.appendChild(el('p', t)));
  head.appendChild(el('h2', 'In plain words', 'card-title'));
  head.appendChild(narr);
  const proto = protocolText(V);
  if (proto) head.appendChild(el('p', proto, 'protocol', { role: 'alert' }));
  const top = plan.allowed.slice(0, 3);
  const after = exposure(applyIds(new Set(top.map((r) => r.a.id)), plan.base, plan.ctx), V.pm25);
  const imp = el('div', undefined, 'impact');
  [[`${fmt1(plan.E0)}`, 'µg/m³ your daily average now'], [`${fmt1(after)}`, 'µg/m³ after the top 3 steps'], [`${fmt1(cigs(plan.E0) - cigs(after))}`, 'cigarette-equivalents avoided per day']].forEach(([n, l]) => { const d = el('div'); d.appendChild(el('b', n)); d.appendChild(el('span', l)); imp.appendChild(d); });
  head.appendChild(imp);
  out.appendChild(head);

  const rt = el('div', undefined, 'card');
  rt.appendChild(el('h2', 'Your routine today', 'card-title'));
  const ol = el('ol', undefined, 'timeline');
  routine(V, W, plan).forEach(([t, d]) => { const li = el('li'); li.appendChild(el('b', t)); li.appendChild(el('span', d)); ol.appendChild(li); });
  rt.appendChild(ol);
  out.appendChild(rt);

  const top3 = el('div', undefined, 'card cards-stack');
  top3.appendChild(el('h2', 'Do these three first', 'card-title'));
  top.forEach((r, i) => { const c = actionCard(r, true); c.querySelector('h4').textContent = `${i + 1}. ${r.a.title}`; top3.appendChild(c); });
  out.appendChild(top3);

  const more = plan.list.filter((r) => !top.includes(r));
  if (more.length) {
    const d = el('details', undefined, 'card cards-stack');
    d.appendChild(el('summary', `More ideas (${more.length})${p_budgetNote(plan)}`));
    more.forEach((r) => d.appendChild(actionCard(r, true)));
    out.appendChild(d);
  }
  const as = el('div', undefined, 'card');
  as.appendChild(el('h2', 'Assumptions', 'card-title'));
  const ul = el('ul', undefined, 'plain');
  ['Adults spend about 21 h/day indoors, 1.5 h commuting (0 if you mostly work from home) and 1 h outdoors.',
    `Indoor air is about ${S.profile.hasPurifier ? '35' : '60'}% of outdoor PM2.5 plus a cooking source (${S.profile.cooking}).`,
    'A fitted N95 cuts inhaled PM2.5 by about 60% in daily life, less than lab ratings, because of leaks.',
    'Percentages are modelled estimates, not measurements. Real results vary with your home and habits.',
    'This is general guidance, not medical advice. Contact a doctor if you or a family member has breathing trouble.'].forEach((t) => ul.appendChild(el('li', t)));
  as.appendChild(ul);
  out.appendChild(as);
}
function p_budgetNote(plan) { const n = plan.list.length - plan.allowed.length; return n > 0 ? `, including ${n} that need a bigger budget` : ''; }

/* ---------- WHAT-IF ---------- */
function renderWhatIf(V, W) {
  const plan = runPlan(V, W);
  const chips = $('whatif-chips'); chips.replaceChildren();
  plan.list.forEach((r) => {
    const b = el('button', `${CAT_ICON[r.a.cat] || ''} ${r.a.title.length > 46 ? r.a.title.slice(0, 44) + '…' : r.a.title}`, 'chipbtn', { type: 'button', 'aria-pressed': String(S.selected.has(r.a.id)), title: r.a.title });
    b.addEventListener('click', () => toggleAction(r.a.id));
    chips.appendChild(b);
  });
  const ids = new Set([...S.selected].filter((id) => plan.list.some((r) => r.a.id === id)));
  const q = applyIds(ids, plan.base, plan.ctx);
  const E1 = exposure(q, V.pm25);
  const out = $('whatif-out'); out.replaceChildren();
  out.appendChild(el('h2', 'Your exposure, before and after', 'card-title'));
  const s = sv('svg', { viewBox: '0 0 720 130', class: 'bars', role: 'img', 'aria-label': `Daily PM2.5 exposure ${fmt1(plan.E0)} now, ${fmt1(E1)} with your chosen actions` }, out);
  const mx = Math.max(plan.E0, 1);
  [['Today, no changes', plan.E0, '#94a3b8', 20], ['With your picks', E1, '#0f766e', 72]].forEach(([lbl, v, col, y]) => {
    sv('text', { x: 0, y: y + 22, 'font-size': 13, 'font-weight': 700, fill: '#334155' }, s, lbl);
    sv('rect', { x: 150, y, width: Math.max(4, (v / mx) * 480), height: 34, rx: 8, fill: col }, s);
    sv('text', { x: 150 + Math.max(4, (v / mx) * 480) + 8, y: y + 23, 'font-size': 14, 'font-weight': 900, fill: '#0f172a' }, s, `${fmt1(v)} µg/m³`);
  });
  const drop = plan.E0 - E1, pct = plan.E0 > 0 ? (drop / plan.E0) * 100 : 0;
  let cost = [0, 0]; ids.forEach((id) => { const a = ACTIONS.find((x) => x.id === id); cost = [cost[0] + a.cost[0], cost[1] + a.cost[1]]; });
  const imp = el('div', undefined, 'impact');
  [[`${pct.toFixed(0)}%`, 'lower daily PM2.5 exposure'], [`${fmt1(cigs(drop) * 30)}`, 'cigarette-equivalents avoided per month'], [`${Math.round(drop * 14)} µg`, 'less PM2.5 inhaled per day (≈14 m³ of air)']].forEach(([n, l]) => { const d = el('div'); d.appendChild(el('b', n)); d.appendChild(el('span', l)); imp.appendChild(d); });
  out.appendChild(imp);
  out.appendChild(el('p', ids.size ? `One-off cost of chosen actions: ${inrRange(cost)}. ${ids.size} action${ids.size > 1 ? 's' : ''} selected.` : 'Choose actions above to see the effect.', 'muted'));
  out.appendChild(el('p', 'Effects are modelled with overlapping benefits (actions are applied one after another, not simply added). Treat as rough ranges.', 'hint'));
  updateSizer();
}
function updateSizer() {
  const area = clamp(Number($('room-area').value) || 14, 4, 100), ach = Number($('room-ach').value) || 5;
  const cadr = Math.round(area * 2.7 * ach);
  $('sizer-out').textContent = `For a ${area} m² room (2.7 m ceiling) at ${ach} air changes/hour you need a CADR of about ${cadr} m³/h (≈${Math.round(cadr / 1.7)} CFM). A Corsi-Rosenthal box with one box fan and four filters typically delivers around 500–700 m³/h in lab tests.`;
}

/* ---------- COMMUNITY ---------- */
const dateKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function renderCheckin(V, W) {
  const box = $('checkin'); box.replaceChildren();
  const plan = runPlan(V, W);
  const picked = plan.list.filter((r) => S.selected.has(r.a.id));
  if (!picked.length) { box.appendChild(el('p', 'Add actions from "My plan" or the What-if lab, then tick them off here each day.', 'muted')); return; }
  const days = []; for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(d); }
  const grid = el('div', undefined, 'week');
  grid.appendChild(el('span', ''));
  days.forEach((d) => grid.appendChild(el('span', d.toLocaleDateString([], { weekday: 'short' }), 'hd')));
  picked.forEach((r) => {
    grid.appendChild(el('span', r.a.title.length > 52 ? r.a.title.slice(0, 50) + '…' : r.a.title, 'nm'));
    days.forEach((d) => {
      const k = dateKey(d);
      const cb = el('input', undefined, undefined, { type: 'checkbox', 'aria-label': `${r.a.title} on ${d.toLocaleDateString([], { weekday: 'long' })}` });
      cb.checked = (S.log[k] || []).includes(r.a.id);
      cb.addEventListener('change', () => {
        const cur = new Set(S.log[k] || []); if (cb.checked) cur.add(r.a.id); else cur.delete(r.a.id);
        S.log[k] = [...cur]; store.set('log', S.log); renderCheckin(V, W);
      });
      grid.appendChild(cb);
    });
  });
  box.appendChild(grid);
  let total = 0, streak = 0, done = 0;
  days.forEach((d) => { (S.log[dateKey(d)] || []).forEach((id) => { const r = plan.list.find((x) => x.a.id === id); if (r) { total += cigs(r.drop); done++; } }); });
  for (let i = days.length - 1; i >= 0; i--) { if ((S.log[dateKey(days[i])] || []).length) streak++; else break; }
  const sum = el('div', undefined, 'week-sum');
  [`🔥 ${streak}-day streak`, `✅ ${done} actions done this week`, `🚬 ≈ ${fmt1(total)} cigarette-equivalents avoided (rough estimate)`].forEach((t) => sum.appendChild(el('div', t)));
  box.appendChild(sum);
}
function pledgeNums() {
  const n = clamp(Number($('pl-households').value) || 0, 0, 1e6), trips = Number($('pl-trips').value) || 0, km = Number($('pl-km').value) || 0, idle = Number($('pl-idle').value) || 0, burn = Number($('pl-burn').value) || 0;
  const carKm = n * trips * km;
  const co2 = carKm * 0.17; // kg CO2/km petrol car, rough
  const idleKg = n * 7 * (idle / 60) * 1.4;
  return { n, carKm, co2, idleKg, burnLo: n * burn * 2 / 1000, burnHi: n * burn * 15 / 1000, burnKg: n * burn, idleH: (n * 7 * idle) / 60 };
}
function pledgeText() {
  const x = pledgeNums();
  return `Our ${S.place.short || 'neighbourhood'} Clean Air Pledge: ${x.n} households, this week we will skip about ${Math.round(x.carKm).toLocaleString('en-IN')} km of car trips (≈${Math.round(x.co2).toLocaleString('en-IN')} kg CO₂), avoid ${Math.round(x.idleH).toLocaleString('en-IN')} hours of engine idling and keep ${Math.round(x.burnKg).toLocaleString('en-IN')} kg of leaves and waste out of open fires. Join us. Rough estimates, made with CleanAir Companion.`;
}
function renderPledge() {
  const x = pledgeNums();
  const out = $('pledge-out'); out.replaceChildren();
  [[`${Math.round(x.carKm).toLocaleString('en-IN')} km`, `car trips avoided → ≈${Math.round(x.co2).toLocaleString('en-IN')} kg CO₂ (at ~0.17 kg/km)`, 'Medium'],
    [`${Math.round(x.idleH).toLocaleString('en-IN')} h`, `engine idling avoided → ≈${Math.round(x.idleKg).toLocaleString('en-IN')} kg CO₂ (at ~1.4 kg per idle hour)`, 'Medium'],
    [`${x.burnLo.toFixed(1)}–${x.burnHi.toFixed(1)} kg`, `PM2.5 not released from ${Math.round(x.burnKg).toLocaleString('en-IN')} kg of open burning (assumes 2–15 g per kg)`, 'Low'],
    [`${Math.round(x.n * 0.1)}`, 'households (about 1 in 10) could host a shared "clean air room" for elders on severe days', 'Low']].forEach(([n, d, c]) => {
    const a = el('div', undefined, 'act'); a.appendChild(el('b', n)); a.appendChild(el('p', d)); a.appendChild(el('span', `Confidence: ${c}`, 'tag')); out.appendChild(a);
  });
}

/* ---------- ASK PUFF ---------- */
function addMsg(who, text) {
  S.chat.push({ who, text });
  const log = $('chat-log');
  log.appendChild(el('div', text, `msg ${who}`));
  log.scrollTop = log.scrollHeight;
}
function localAnswer(q) {
  const V = view(), W = pickWindows(V.hours), p = S.profile, t = q.toLowerCase();
  const plan = runPlan(V, W);
  const aq = `${V.category} (AQI ${V.aqi}, PM2.5 ${fmt1(V.pm25)} µg/m³)`;
  const sens = isSensitive(p);
  const has = (...w) => w.some((k) => t.includes(k));
  if (has('school', 'child', 'kid', 'son', 'daughter', 'baby')) {
    if (V.severity >= 4) return `Air is ${aq}, which is very poor. Keep children indoors where possible, move PE and play inside, and if school is essential use a well-fitted child-size mask (N95/KN95 made for kids) for the journey. ${W ? 'If they must be out, ' + W.best.label + ' is the cleanest window.' : ''} Ask the school about indoor activities. If a child has asthma, keep medicines handy.`;
    if (V.severity === 3) return `Air is ${aq}. Going to school is usually fine, but keep outdoor play light and short, avoid the worst window${W ? ' (' + W.worst.label + ')' : ''}, and shift sport indoors. Children with asthma should have reliever medicine on hand.`;
    return `Air is ${aq}. That's acceptable for school and normal play. ${W ? 'The cleanest time is ' + W.best.label + '.' : ''} Check again in the morning because it can change overnight.`;
  }
  if (has('mask', 'n95', 'respirator')) return V.severity >= 2 ? `Yes, at ${aq} a fitted N95/FFP2/KN95 is worth wearing outdoors and on crowded transit. Cloth and surgical masks filter little fine PM2.5. Check the seal (no gaps, nose strip pressed), and a beard or loose straps will leak.` : `At ${aq} you don't need a mask for most people. Keep one handy if the air worsens, and wear one near heavy traffic or burning.`;
  if (has('purifier', 'hepa', 'filter', 'diy')) return `${p.hasPurifier ? 'You already have a purifier, so run it in the bedroom with doors shut, high for the first hour, then auto.' : 'A HEPA purifier sized to your room cuts indoor PM2.5 roughly 50–80%. On a tighter budget, a Corsi-Rosenthal box (box fan + four MERV-13 filters, ≈₹1,500–2,500) performs similarly.'} Use the Purifier sizer in the What-if lab to pick the CADR.`;
  if (has('window', 'ventilat', 'air out', 'open')) return W ? `Air is ${aq}. Open windows only in the cleanest window (${W.best.label}, PM2.5 ≈ ${Math.round(W.best.avg)} µg/m³), for about 10 minutes, then close them. Keep them shut during ${W.worst.label}.` : `Air is ${aq}. Keep windows closed unless outdoor air is better than indoor.`;
  if (has('cook', 'kitchen', 'stove', 'chulha', 'lpg')) return `Cooking is often the largest indoor source. Run the chimney or exhaust fan on high while cooking and 15 minutes after, keep lids on and children out of the kitchen. ${p.cooking === 'biomass' || p.cooking === 'kerosene' ? 'Switching to LPG, PNG or induction would cut cooking smoke dramatically. Check local clean-cooking schemes.' : ''}`;
  if (has('run', 'jog', 'exercise', 'walk', 'cycle', 'workout', 'gym', 'play')) return V.severity >= 3 ? `At ${aq}, move exercise indoors today. Hard breathing pulls more fine particles deep into your lungs.${W ? ' If you must go out, ' + W.best.label + ' is the best slot and a fitted N95 helps.' : ''}` : `At ${aq}, outdoor exercise is fine for most people.${W ? ' Best slot: ' + W.best.label + '.' : ''}${sens ? ' With sensitive family members, keep it gentle and avoid busy roads.' : ''}`;
  if (has('sleep', 'night', 'bed')) return `Winter smog often peaks at night under a shallow inversion. Close the windows by sunset, keep the bedroom door closed and run a purifier or DIY box in the bedroom while you sleep.`;
  if (has('pregnan')) return `Air is ${aq}. During pregnancy, limit time near traffic and burning, wear a fitted N95 outdoors on Moderate-or-worse days, keep the bedroom clean and ask your doctor for personal advice.`;
  if (has('commute', 'car', 'bike', 'bus', 'metro', 'scooter', 'travel')) return `For your usual travel (${p.commute.replace('_', ' ')}): ${routine(V, W, plan).find((r) => r[0] === 'Commute')[1]} Also try swapping a couple of solo trips a week for transit or carpool. That helps the whole neighbourhood.`;
  if (has('cigarette', 'smok')) return `Rule of thumb: about 22 µg/m³ of PM2.5 over a day ≈ 1 cigarette. At ${fmt1(V.pm25)} µg/m³ that's ≈ ${fmt1(cigs(V.pm25))} cigarettes if you were outside all day. It's a communication aid, not a medical measure.`;
  if (has('why', 'how come', 'reason', 'winter')) return `Winter smog builds when cold, calm air forms a shallow lid (an inversion) that traps smoke, vehicle exhaust and dust near the ground. Today the mixing layer is about ${V.L.blh != null ? Math.round(V.L.blh) + ' m' : 'unknown'}, wind ${Math.round(V.L.wind)} km/h, humidity ${Math.round(V.L.hum)}%.`;
  if (has('best time', 'when', 'cleanest', 'worst')) return W ? `Cleanest 2 hours: ${W.best.label} (≈${Math.round(W.best.avg)} µg/m³). Worst: ${W.worst.label} (≈${Math.round(W.worst.avg)} µg/m³).` : 'I could not find hourly data yet.';
  const top = plan.allowed.slice(0, 3).map((r) => r.a.title).join('; ');
  return `Air in ${S.place.short || 'your area'} is ${aq}. Your top three steps right now: ${top}. Ask me about school, masks, purifiers, windows, cooking, exercise, commute or sleep.`;
}
async function askAI(q) {
  const V = view(), W = pickWindows(V.hours);
  const cfg = store.get('ai', null);
  if (cfg && cfg.url && cfg.key) {
    const ctx = `Location ${S.place.name}. AQI ${V.aqi} ${V.category} (${S.std}), PM2.5 ${fmt1(V.pm25)}, weather ${V.w.label}, wind ${Math.round(V.L.wind)} km/h, humidity ${Math.round(V.L.hum)}%. Cleanest window ${W ? W.best.label : 'n/a'}, worst ${W ? W.worst.label : 'n/a'}. Household: ${JSON.stringify(S.profile)}.`;
    try {
      const r = await fetch(cfg.url, {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.key}` },
        body: JSON.stringify({ model: cfg.model || 'gpt-4o-mini', max_tokens: 350, messages: [{ role: 'system', content: `You are Puff, a warm, concise air-quality companion for families in smoggy cities. Give practical, honest, non-medical advice with rough numbers and say when you're unsure. Context: ${ctx}` }, { role: 'user', content: q }] }),
      });
      if (r.ok) {
        const d = await r.json();
        const txt = d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
        if (txt) return txt;
      }
    } catch {
      // fall through to server AI or local rules
    }
  }

  // Server-side Gemini / Anthropic AI endpoint (key stays on server)
  try {
    const res = await fetch('/api/ask', {
      method: 'POST',
      signal: AbortSignal.timeout(16000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: q,
        context: {
          place: S.place.name,
          aqi: V.aqi,
          category: V.category,
          pm25: Number(V.pm25.toFixed(1)),
          weather: V.w.label,
          wind: Math.round(V.L.wind),
          humidity: Math.round(V.L.hum),
          bestWindow: W ? W.best.label : undefined,
          worstWindow: W ? W.worst.label : undefined,
          profile: S.profile,
        },
      }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.answer) return data.answer;
    }
  } catch {
    // fall back to deterministic localAnswer
  }
  return null;
}
async function handleAsk(q) {
  addMsg('me', q);
  const ai = await askAI(q);
  addMsg('puff', ai || localAnswer(q));
}

/* ---------- data loading with in-memory caching & deduplication ---------- */
const API_CACHE = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;

function getCached(key) {
  const hit = API_CACHE.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data;
  API_CACHE.delete(key);
  return null;
}
function setCached(key, data) {
  if (API_CACHE.size > 200) API_CACHE.delete(API_CACHE.keys().next().value);
  API_CACHE.set(key, { at: Date.now(), data });
}

async function getJSON(url) {
  const hit = getCached(url);
  if (hit) return hit;

  const r = await fetch(url, { signal: AbortSignal.timeout(7000), headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(String(r.status));
  const data = await r.json();
  setCached(url, data);
  return data;
}
async function geocode(q) {
  const d = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`);
  return (d.results || []).map((r) => ({ name: [r.name, r.admin1, r.country].filter(Boolean).join(', '), short: r.name, lat: r.latitude, lon: r.longitude }));
}
async function reverseGeocode(lat, lon) {
  try {
    const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`);
    if (res.ok) {
      const d = await res.json();
      const city = d.locality || d.city || d.principalSubdivision;
      const parts = [city, d.principalSubdivision, d.countryName].filter(Boolean);
      return {
        name: parts.length ? parts.join(', ') : `Location (${lat.toFixed(2)}°, ${lon.toFixed(2)}°)`,
        short: city || 'Your location',
        lat,
        lon,
      };
    }
  } catch {
    // fallback
  }
  return {
    name: `Live Location (${lat.toFixed(2)}°, ${lon.toFixed(2)}°)`,
    short: 'Live location',
    lat,
    lon,
  };
}

async function ipFallbackLocation() {
  try {
    const res = await fetch('https://get.geojs.io/v1/ip/geo.json', { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const d = await res.json();
    const lat = Number(d.latitude);
    const lon = Number(d.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const short = d.city || d.region || 'Your location';
    const name = [d.city, d.region, d.country].filter(Boolean).join(', ') || short;
    return { name, short, lat, lon };
  } catch {
    return null;
  }
}

function requestLiveLocation(showPrompt = false) {
  const tryIpFallback = async (reason) => {
    const ipPlace = await ipFallbackLocation();
    if (ipPlace) {
      $('city').value = ipPlace.name;
      await loadPlace(ipPlace);
      return;
    }
    if (showPrompt) {
      setStatus(`Could not access location (${reason || 'unavailable'}). Enter a city name above.`, true);
    }
  };

  if (!navigator.geolocation) {
    tryIpFallback('not supported');
    return;
  }
  if (showPrompt) setStatus('Detecting your live location…');
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const { latitude, longitude } = pos.coords;
      setStatus('Location found! Fetching your live air quality & weather…');
      const place = await reverseGeocode(latitude, longitude);
      $('city').value = place.name;
      await loadPlace(place);
    },
    (err) => {
      tryIpFallback(err && err.message);
    },
    { timeout: 8000, maximumAge: 300000, enableHighAccuracy: false }
  );
}
function setStatus(msg, err) { const s = $('status'); s.textContent = msg; s.className = err ? 'status error' : 'status'; }
const OFFS = [[0.22, 0], [0.16, 0.2], [-0.16, 0.2], [-0.22, 0], [-0.16, -0.2], [0.16, -0.2]];
async function loadPlace(place, quiet) {
  const { lat, lon } = place;
  if (!quiet) setStatus(`Loading live air quality for ${place.short || place.name}…`);
  const aqUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,ozone&hourly=pm2_5&forecast_days=3&timezone=auto`;
  const wxUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day&hourly=boundary_layer_height&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=5&timezone=auto`;
  const gUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${OFFS.map((o) => (lat + o[0]).toFixed(3)).join(',')}&longitude=${OFFS.map((o) => (lon + o[1]).toFixed(3)).join(',')}&current=pm2_5&timezone=auto`;
  const dUrl = `/api/air-details?lat=${lat}&lon=${lon}`;
  const [aqR, wxR, gR, dR] = await Promise.allSettled([getJSON(aqUrl), getJSON(wxUrl), getJSON(gUrl), getJSON(dUrl)]);
  if (aqR.status !== 'fulfilled' || aqR.value.current == null || aqR.value.current.pm2_5 == null) {
    setStatus('Could not load live air quality (no data for this spot or you are offline). Showing the last data.', true);
    return false;
  }
  const aq = aqR.value, cur = aq.current;
  const hourKey = cur.time.slice(0, 13) + ':00';
  let idx = aq.hourly.time.indexOf(hourKey); if (idx < 0) idx = 0;
  const hourly = aq.hourly.time.slice(idx, idx + 24).map((t, i) => ({ t, pm: aq.hourly.pm2_5[idx + i] == null ? cur.pm2_5 : aq.hourly.pm2_5[idx + i] }));
  const L = sampleLive();
  Object.assign(L, { pm25: cur.pm2_5, pm10: cur.pm10, no2: cur.nitrogen_dioxide, o3: cur.ozone, co: cur.carbon_monoxide, usAqi: cur.us_aqi, hourly, time: cur.time });
  if (wxR.status === 'fulfilled' && wxR.value.current) {
    const w = wxR.value, c = w.current;
    Object.assign(L, { temp: c.temperature_2m, hum: c.relative_humidity_2m, wind: c.wind_speed_10m, code: c.weather_code, isDay: c.is_day === 1 });
    const bi = w.hourly && w.hourly.time ? w.hourly.time.indexOf(c.time.slice(0, 13) + ':00') : -1;
    L.blh = bi >= 0 && w.hourly.boundary_layer_height ? w.hourly.boundary_layer_height[bi] : null;
    L.daily = w.daily.time.map((t, i) => ({ day: i === 0 ? 'Today' : new Date(t + 'T12:00').toLocaleDateString([], { weekday: 'short' }), code: w.daily.weather_code[i], max: w.daily.temperature_2m_max[i], min: w.daily.temperature_2m_min[i] }));
  } else { L.blh = null; }
  L.grid = [];
  if (gR.status === 'fulfilled') {
    const arr = Array.isArray(gR.value) ? gR.value : [gR.value];
    L.grid = arr.map((g) => (g.current && g.current.pm2_5 != null ? g.current.pm2_5 : cur.pm2_5));
  }
  if (dR && dR.status === 'fulfilled' && dR.value && dR.value.current) {
    const dc = dR.value.current;
    Object.assign(L, {
      co: dc.carbon_monoxide,
      co2: dc.carbon_dioxide,
      uv: dc.uv_index,
      uvClear: dc.uv_index_clear_sky,
      dust: dc.dust,
      nh3: dc.ammonia,
    });
  }
  S.live = L; S.isSample = false; S.place = place; S.sim = null;
  store.set('place', place);
  const prevV = S.prevForNotify;
  renderAll(prevV);
  S.lastFetch = Date.now();
  setStatus(`Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · source: Open-Meteo (CAMS model).`);
  return true;
}

/* ---------- render all ---------- */
function renderAll(prev) {
  const V = view();
  const W = pickWindows(V.hours);
  if (prev && S.lastSev !== null) notifyChange(V, prev.aqi, prev.category);
  renderToday(V, W); renderMap(V); renderPlan(V, W); renderWhatIf(V, W); renderCheckin(V, W); renderPledge();
  S.lastSev = V.severity; S.lastAqi = V.aqi; S.prevForNotify = { aqi: V.aqi, category: V.category };
  const aiMode = store.get('ai', null)
    ? 'Custom GenAI model connected.'
    : S.serverAi
      ? `Server AI (${S.serverAi}) connected.`
      : 'Using built-in rules engine (or add an AI endpoint in Settings).';
  $('ask-sub').textContent = `Answers use live air for ${S.place.short || 'your area'} (${V.category}, AQI ${V.aqi}) and your household profile. ${aiMode}`;
}

/* ---------- navigation ---------- */
function showView(name, focus) {
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== `v-${name}`; });
  document.querySelectorAll('.nav-btn').forEach((b) => { if (b.dataset.view === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  if (name === 'map' && S.live) renderMap(view());
  if (focus) { const h = $(`h-${name}`); if (h) h.focus({ preventScroll: true }); window.scrollTo({ top: 0 }); }
}

/* ---------- init & bindings ---------- */
function bind() {
  document.querySelectorAll('.nav-btn').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view, true)));
  document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.goto, true)));

  // search
  const results = $('search-results');
  $('search-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('city').value.trim();
    if (!q) { setStatus('Type a city or neighbourhood first.', true); return; }
    results.hidden = true;
    try {
      setStatus('Searching…');
      const found = await geocode(q);
      if (!found.length) { setStatus(`No place found for "${q}". Try a nearby city.`, true); return; }
      if (found.length === 1) { await loadPlace(found[0]); return; }
      results.replaceChildren();
      found.forEach((f) => { const li = el('li'); const b = el('button', f.name, undefined, { type: 'button' }); b.addEventListener('click', async () => { results.hidden = true; $('city').value = f.name; await loadPlace(f); }); li.appendChild(b); results.appendChild(li); });
      results.hidden = false; setStatus('Pick the right place from the list.');
      results.querySelector('button').focus();
    } catch { setStatus('Could not search right now. Check your connection.', true); }
  });
  let searchTimer = null;
  const cityInput = $('city');
  cityInput.addEventListener('input', () => {
    if (searchTimer) clearTimeout(searchTimer);
    const q = cityInput.value.trim();
    if (q.length < 2) {
      results.hidden = true;
      return;
    }
    searchTimer = setTimeout(async () => {
      try {
        const found = await geocode(q);
        if (!found.length || cityInput.value.trim() !== q) return;
        results.replaceChildren();
        found.forEach((f) => {
          const li = el('li');
          const b = el('button', f.name, undefined, { type: 'button' });
          b.addEventListener('click', async () => {
            results.hidden = true;
            cityInput.value = f.name;
            await loadPlace(f);
          });
          li.appendChild(b);
          results.appendChild(li);
        });
        results.hidden = false;
      } catch {
        // ignore live autocomplete drop
      }
    }, 280);
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.search-wrap')) results.hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') results.hidden = true; });

  $('geo').addEventListener('click', () => {
    requestLiveLocation(true);
  });

  if ($('map-zoom-in')) {
    $('map-zoom-in').addEventListener('click', () => { S.mapZoom = clamp((S.mapZoom || 10) + 1, 7, 13); renderMap(view()); });
    $('map-zoom-out').addEventListener('click', () => { S.mapZoom = clamp((S.mapZoom || 10) - 1, 7, 13); renderMap(view()); });
    $('map-recenter').addEventListener('click', () => { S.mapSel = 0; S.mapZoom = 10; requestLiveLocation(true); renderMap(view()); });
  }

  $('standard').value = S.std;
  $('standard').addEventListener('change', () => { S.std = $('standard').value; store.set('std', S.std); S.lastSev = null; renderAll(); });

  // profile
  const pf = $('profile-form');
  const P = S.profile;
  ['children', 'seniors'].forEach((k) => { $(k).value = P[k]; });
  ['respiratory', 'heart', 'pregnant', 'hasPurifier'].forEach((k) => { $(k).checked = !!P[k]; });
  ['cooking', 'commute', 'budget'].forEach((k) => { $(k).value = P[k]; });
  pf.addEventListener('submit', (e) => e.preventDefault());
  pf.addEventListener('change', () => {
    S.profile = {
      children: clamp(Number($('children').value) || 0, 0, 20), seniors: clamp(Number($('seniors').value) || 0, 0, 20),
      respiratory: $('respiratory').checked, heart: $('heart').checked, pregnant: $('pregnant').checked, hasPurifier: $('hasPurifier').checked,
      cooking: $('cooking').value, commute: $('commute').value, budget: $('budget').value,
    };
    store.set('profile', S.profile);
    renderAll();
  });

  // what-if sizer / pledge
  ['room-area', 'room-ach'].forEach((id) => $(id).addEventListener('input', updateSizer));
  ['pl-households', 'pl-trips', 'pl-km', 'pl-idle', 'pl-burn'].forEach((id) => $(id).addEventListener('input', renderPledge));
  $('pledge-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(pledgeText()); $('pledge-status').textContent = 'Pledge text copied. Paste it into your society or WhatsApp group.'; }
    catch { $('pledge-status').textContent = pledgeText(); }
  });
  $('pledge-print').addEventListener('click', () => window.print());

  // simulator
  const simUpdate = () => {
    const pm = Number($('sim-pm').value);
    $('sim-pm-val').textContent = String(pm);
    S.sim = { pm25: pm, weather: $('sim-weather').value };
    renderAll(S.prevForNotify);
  };
  $('sim-pm').addEventListener('input', simUpdate);
  $('sim-weather').addEventListener('change', () => { const prev = S.lastSev; simUpdate(); if (prev !== null) pulse('anim-squash', 900); });
  $('sim-worse').addEventListener('click', () => { $('sim-pm').value = '230'; simUpdate(); });
  $('sim-better').addEventListener('click', () => { $('sim-pm').value = '18'; simUpdate(); });
  $('sim-reset').addEventListener('click', () => { S.sim = null; $('sim-pm').value = '60'; $('sim-pm-val').textContent = '60'; $('aqi-banner-area').replaceChildren(); $('scene').dataset.alert = 'false'; renderAll(); });

  // keep watching
  const kw = $('keep-watching');
  kw.addEventListener('change', () => {
    if (S.watchTimer) { clearInterval(S.watchTimer); S.watchTimer = null; }
    if (kw.checked) {
      $('watch-status').textContent = 'Watching · next refresh in 10 minutes.';
      S.watchTimer = setInterval(() => { if (!document.hidden) refreshWatch(); }, 10 * 60 * 1000);
    } else $('watch-status').textContent = '';
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && kw.checked && Date.now() - S.lastFetch >= 10 * 60 * 1000) refreshWatch(); });

  // chat
  $('ask-form').addEventListener('submit', (e) => { e.preventDefault(); const i = $('ask-input'); const q = i.value.trim(); if (!q) return; i.value = ''; handleAsk(q); });
  const cc = $('chat-chips');
  ['Should my child go to school tomorrow?', 'Do I really need an N95?', 'When should I open the windows?', 'Is it safe to exercise today?', 'How can I clean the air cheaply?', 'Why is winter smog worse?'].forEach((q) => {
    const b = el('button', q, 'chipbtn', { type: 'button' }); b.addEventListener('click', () => handleAsk(q)); cc.appendChild(b);
  });
  addMsg('puff', "Hi, I'm Puff! Ask me anything about today's air: school, masks, purifiers, cooking, exercise or sleep. I'll use live data and your household profile.");

  // settings
  const nt = $('notify'); nt.checked = !!store.get('notify', false);
  nt.addEventListener('change', async () => {
    if (!('Notification' in window)) { nt.checked = false; $('notify-status').textContent = 'Notifications are not supported in this browser.'; return; }
    if (nt.checked) {
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (perm !== 'granted') { nt.checked = false; $('notify-status').textContent = 'Permission was not granted.'; store.set('notify', false); return; }
      $('notify-status').textContent = 'On. You will be notified if air quality worsens while this tab is open.';
    } else $('notify-status').textContent = 'Off.';
    store.set('notify', nt.checked);
  });
  const ai = store.get('ai', null);
  if (ai) { $('ai-url').value = ai.url || ''; $('ai-model').value = ai.model || ''; $('ai-key').value = ai.key || ''; }
  $('ai-save').addEventListener('click', () => {
    const url = $('ai-url').value.trim(), key = $('ai-key').value.trim();
    if (!/^https:\/\//i.test(url) || !key) { $('ai-status').textContent = 'Enter an https:// endpoint and an API key.'; return; }
    store.set('ai', { url, key, model: $('ai-model').value.trim() });
    $('ai-status').textContent = 'Saved. Ask Puff will try your model first and fall back to built-in answers.';
    renderAll();
  });
  $('ai-clear').addEventListener('click', () => { store.set('ai', null); ['ai-url', 'ai-model', 'ai-key'].forEach((i) => { $(i).value = ''; }); $('ai-status').textContent = 'Removed.'; renderAll(); });
  $('wipe').addEventListener('click', () => { store.wipe(); location.reload(); });
}
async function refreshWatch() {
  try {
    const ok = await loadPlace(S.place, true);
    const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('watch-status').textContent = ok ? `Live update active · refreshed at ${t}` : 'Auto-refresh could not reach the server.';
  } catch { $('watch-status').textContent = 'Auto-refresh paused (offline).'; }
}

function init() {
  initMotion();
  buildFx();
  bind();
  S.live = sampleLive();
  renderAll();
  S.lastSev = null;
  const start = (location.hash || '#today').slice(1);
  showView(['today', 'map', 'plan', 'whatif', 'community', 'ask', 'settings'].includes(start) ? start : 'today');
  window.addEventListener('hashchange', () => { const h = location.hash.slice(1); if ($(`v-${h}`)) showView(h, true); });
  fetch('/api/ai-status').then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (d && d.configured) { S.serverAi = d.provider === 'gemini' ? 'Gemini' : 'Claude'; renderAll(); }
  }).catch(() => {});

  loadPlace(S.place).then((ok) => {
    if (ok) S.lastSev = view().severity;
    if (navigator.geolocation) requestLiveLocation(false);
  }).catch(() => {
    setStatus('Could not reach the live data service. Showing sample data.', true);
    if (navigator.geolocation) requestLiveLocation(false);
  });
}
init();
