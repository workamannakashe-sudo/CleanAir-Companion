# CleanAir Companion

A GenAI-assisted web app that helps **families and communities navigate severe winter smog and urban air pollution**. It turns live air-quality data and a short household profile into a ranked, low-cost plan, and for every recommendation it explains the **direct impact** on you and on the shared air, with a stated confidence level.

## Chosen vertical

**Climate, Environment and Public Health** (urban air quality and sustainable living).

## The problem it solves

In winter, temperature inversions trap pollutants and PM2.5 can sit at unhealthy levels for weeks. People are told "stay indoors, wear a mask" but are rarely told:

- *which* actions matter most for *their* home, budget, and commute,
- *when* during the day outdoor air is least bad,
- *how much* an action actually helps, and how honest that estimate is.

CleanAir Companion answers those three questions in plain language.

## Approach and logic

The design principle is **"rules for facts, GenAI for words"**:

1. **Deterministic core (always on).** Air data and the user's profile feed a pure, tested rules engine (`src/planner.js`) that picks and ranks actions. Safety-critical advice (stay-indoors protocol, carbon monoxide warning, mask fit caveats) never depends on a language model.
2. **Transparent impact table.** Every action maps to an entry in `src/impact.js` with a personal effect, a collective effect, a **range** (never false precision), a confidence level (High/Medium/Low) and an evidence basis. Personal exposure reduction (a purifier) is kept separate from emissions reduction (skipping a car trip).
3. **Optional GenAI layer.** If `ANTHROPIC_API_KEY` is set, the server asks Claude for a short plain-language summary grounded **only** in the computed plan (`src/llm.js`, `src/prompt.js`). The user's free-text question is treated as untrusted data. If the key is missing or the call fails, the app silently falls back to the rules-only plan.
4. **Equity first.** Free options come first; budget tiers (Free / Low / Premium) change what is recommended. No shaming, no fear tactics, no "detox" claims.

### How the solution works (request flow)

```
Browser form ──POST /api/plan──▶ server.js
                                   │ 1. rate-limit, content-type and size checks
                                   │ 2. validate.js  (allow-list validation)
                                   │ 3. airData.js   geocode + live PM2.5 + hourly forecast (cached, timeouts)
                                   │      └─ or use the manual PM2.5 the user typed
                                   │ 4. planner.js   AQI category → advice level → ranked actions
                                   │ 5. impact.js    attach ranges, confidence and evidence
                                   │ 6. llm.js       optional plain-language summary
                                   ▼
                        JSON { plan, data, aiNote } ──▶ app.js renders with textContent only
```

**Advice level.** The PM2.5 reading is converted to an AQI (India NAQI or US EPA) and a severity from 0 to 5. If the household has a sensitive member (child, senior, lung or heart condition, pregnancy), advice is shifted **one level more cautious**.

**Time-of-day windows.** From the hourly forecast the app finds the cleanest and dirtiest 2-hour windows between 06:00 and 21:00 and uses them for ventilating, exercise and commute advice.

## Run it

Requires **Node.js 18.18 or newer**. There are **no runtime dependencies** (smaller attack surface, nothing to install).

```bash
git clone <your-repo-url>
cd cleanair-companion
cp .env.example .env        # optional: add ANTHROPIC_API_KEY for the AI summary
npm start                   # http://127.0.0.1:3000
npm test                    # 57 tests
```

To load `.env` values, run `node --env-file=.env server.js` (Node 20.6+), or export variables in your shell.

### API

- `POST /api/plan` (JSON, max 10 KB): generates personal air-quality protection plan and forecast windows.
- `GET /api/weather?city=Pune` or `GET /api/weather?lat=18.5&lon=73.8` (or `POST /api/weather`): returns live weather conditions, WMO classification, and air stagnation insights.
- `GET /api/health`: returns `{ "status": "ok" }`.

```json
{
  "location": { "city": "Pune" },
  "pm25": 150,
  "standard": "india",
  "household": { "children": 1, "seniors": 0, "respiratory": false, "heart": false, "pregnant": false },
  "home": { "cooking": "lpg", "budget": "low", "hasPurifier": false },
  "commute": { "mode": "car" },
  "question": "Should my child go to school tomorrow?"
}
```

Provide `location.city`, or `location.lat` and `location.lon`, or a manual `pm25`. Everything else is optional.

## Evaluation focus areas

| Area | What was done |
|---|---|
| **Code quality** | Small single-purpose ES modules; pure functions for logic (`aqi`, `planner`, `impact`, `weather`); I/O isolated in `airData`, `weather`, `llm` and `server`; dependency injection (`createApp({ fetchImpl, env })`) keeps everything testable; JSDoc on public functions; CI runs checks and tests on Node 18, 20 and 22. |
| **Security** | Allow-list validation of every field; 10 KB body cap and 413 handling; JSON-only content type; per-IP rate limiting across `/api/plan` and `/api/weather` with bounded memory; strict CSP (`default-src 'self'`, no inline script or style), `nosniff`, `X-Frame-Options: DENY`, no-referrer; path-traversal-safe static server with a file-type allow-list; API key stays server-side and is never sent to the browser; frontend renders only via `textContent` and standard DOM APIs (zero `innerHTML`); LLM input is delimited and treated as untrusted; upstream errors are generic and leak nothing; no persistence of personal or health data; zero runtime dependencies. |
| **Efficiency** | No dependencies or build step; static assets served with cache headers; geocode, air-data, and weather cache (10 min TTL, 200 entries max) to cut upstream calls; request timeouts (6 s upstream, 15 s LLM); capped LLM output (500 tokens) and a compact prompt payload; bounded rate-limiter memory. |
| **Testing** | 57 automated tests using Node's built-in runner: AQI boundaries and monotonicity for both standards, weather classification and stagnation evaluation, validation (injection-like input, ranges, enums), planner behaviour (budget tiers, sensitive households, biomass, school advice, protocol thresholds), time-window logic, caching and parsing with mocked upstreams, static UI & security checks (strict CSP, zero innerHTML, SVG accessibility), and end-to-end HTTP tests (security headers, traversal, 400/413/415/429/502, AI fallback). |
| **Accessibility** | Semantic landmarks and one `h1`; skip link; every control has a visible `<label>`; fieldsets and legends for groups; `aria-live` status and `role="alert"` for the stay-indoors protocol and worsening air quality; `role="status"` for improvement banners; focus moves to the results heading; visible focus ring; 44 px minimum touch targets; AQI shown as text, not colour alone; animated circular gauge with accessible ARIA meter semantics; `prefers-reduced-motion` respected alongside an in-app toggle; Windows high-contrast (`forced-colors: active`) support; responsive and usable at 200% zoom; works without any AI key. |
| **Problem alignment** | Low-emission routines, indoor air tips (budget tiered), sustainable alternatives (cooking fuel, commute shift, no burning), location-aware live data, family and community actions, atmospheric stagnation insights, and a clear per-action impact explanation. |

## Assumptions

- **Air data source.** Live values come from Open-Meteo's air-quality model (free, keyless). It is *modelled*, not a ground sensor, and is shown as such. Users can override with a reading from their own monitor.
- **Current reading as proxy.** The India NAQI officially uses 24-hour averages. For simplicity the app converts the *current* PM2.5 reading and says so; manual readings are treated the same way.
- **Default scale** is India NAQI (the assumed audience), with US EPA available.
- **Impact numbers** are conservative, rounded ranges drawn from published guidance and studies, intended to communicate scale rather than to be clinical measures. The app deliberately does **not** use "cigarettes per day" equivalents, since they can mislead.
- **Prices** are indicative (INR) and rounded; local prices and subsidies vary.
- **Sensitive groups** are defined as: children under 12, adults over 65, lung or heart conditions, pregnancy.
- **CO2 savings** from car trips use a typical 0.12-0.20 kg CO2 per km range and are labelled as climate impact, which is different from local smog impact.
- **No storage.** The app is stateless; nothing about the user's location or health is saved.

## Limitations and next steps

- Add ground-sensor sources (CPCB, OpenAQ) and 24-hour averaging.
- Multilingual UI (Hindi, Marathi) and WhatsApp-ready share text.
- Community mode: RWA and school action-plan generator and posters.
- Persistent impact tracker (opt-in, on-device).
- Distributed rate limiting if deployed behind multiple instances; set a trusted proxy header policy if behind a load balancer.

## Project layout

```
server.js            HTTP server, security headers, routing (/api/plan, /api/weather)
src/aqi.js           PM2.5 → AQI (India NAQI, US EPA)
src/weather.js       WMO weather classification, stagnation insight, Open-Meteo fetch
src/planner.js       Rules engine: ranking, windows, protocol
src/impact.js        Impact ranges, confidence, evidence
src/airData.js       Geocoding + air data with cache and timeouts
src/llm.js           Optional Claude summary with graceful fallback
src/prompt.js        System prompt for the AI layer
src/validate.js      Allow-list input validation
src/rateLimit.js     Bounded in-memory rate limiter
public/              Accessible UI (glassmorphism CSS, inline SVG Puff, app.js; zero innerHTML)
test/                57 tests across units, endpoints, and static UI checks (node:test)
.github/workflows/   CI on Node 18, 20, 22
```

## Disclaimer

General guidance only; not medical advice. Seek urgent care for chest pain, severe breathlessness, fainting or blue lips.

## License

MIT
