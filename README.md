# CleanAir Companion

[![CI](https://github.com/workamannakashe-sudo/CleanAir-Companion/actions/workflows/ci.yml/badge.svg)](https://github.com/workamannakashe-sudo/CleanAir-Companion/actions/workflows/ci.yml)
[![Node 18/20/22](https://img.shields.io/badge/node-18%20%7C%2020%20%7C%2022-brightgreen)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A GenAI-assisted air-quality dashboard that helps **families and communities across South Asia navigate severe winter smog and urban pollution**. It turns live air-quality data and a short household profile into a ranked, low-cost action plan — and for every recommendation it explains the **direct impact** on you and on the shared air, with a stated confidence level.

---

## Chosen vertical

**Climate, Environment and Public Health** — urban air quality and sustainable living.

---

## The problem it solves

> *"13 of the world's 20 most polluted cities are in South Asia. India alone loses an estimated 1.5 million lives per year to outdoor PM2.5 pollution — yet most real-time dashboards only show a number."*

In winter, temperature inversions trap pollutants and PM2.5 sits at hazardous levels for weeks. People are told "stay indoors, wear a mask" but are rarely told:

- **Which** actions matter most for *their* household, budget and commute.
- **When** during the day outdoor air is least bad (ventilation / exercise windows).
- **How much** an action actually helps, and how honest that estimate is.

CleanAir Companion answers those three questions in plain language, free, without ads, and without any API key.

---

## Approach and design principles

### "Rules for facts, GenAI for words"

| Layer | What it does | Fails gracefully? |
|---|---|---|
| **Deterministic core** | Live PM2.5 + household profile → ranked action plan. Safety-critical advice (stay-indoors protocol, CO warning, mask caveats) **never** depends on a language model. | Always on |
| **Transparent impact table** | Every action has a personal range, a collective range, a confidence level (High / Medium / Low) and an evidence basis. No false precision. | Always on |
| **Gemini / Anthropic AI layer** | Optional plain-language summary and free-form Q&A. If the key is missing or the call fails, the app silently uses the rules-only plan. | ✅ Falls back |
| **Live map** | Custom Web Mercator tile renderer using Esri Dark Gray tiles (free, no key). Animated AQI pins at ~25 km offsets show directional air quality. | ✅ Fallback background if tiles fail |

### Request flow

```
Browser (app.js)
  │
  ├─ GET /api/air-details?lat=&lon=   Live PM2.5, PM10, NO₂, CO, O₃, UV, dust (openmeteo SDK + cache)
  ├─ POST /api/plan                   Household profile → ranked action plan + AI summary
  ├─ POST /api/ask                    Free-form Q&A → Gemini / Anthropic answer
  └─ GET /api/weather?lat=&lon=       WMO weather, stagnation insight, 5-day forecast
         │
  server.js ──▶ rate-limit → validate → airData / weather → planner → impact → llm → JSON
```

---

## Evaluation criteria

| Area | Implementation |
|---|---|
| **Code quality** | Small single-purpose ES modules; pure functions for logic (`aqi`, `planner`, `impact`, `weather`); I/O isolated in `airData`, `llm`, `server`; dependency injection via `createHandler({ fetchImpl, openmeteoApi, env })` for full testability; comprehensive JSDoc across all modules; `.editorconfig`, `jsconfig.json`, `.prettierrc.json`, and ESLint flat config (`eslint.config.js`); CI runs check, lint, and test on Node 18, 20, 22. |
| **Security** | Allow-list validation of every field; 10 KB body cap; JSON-only content type; per-IP rate limiting with bounded memory; strict CSP (`default-src 'self'`, no inline script); HSTS, `nosniff`, `X-Frame-Options: DENY`, `no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `X-Permitted-Cross-Domain-Policies: none`; path-traversal-safe static server; Gemini API key stays server-side, never sent to browser; zero `innerHTML` in frontend — all DOM via `textContent` and `createElement`; LLM input delimited and treated as untrusted; upstream errors are generic. |
| **Efficiency** | Zero build step; no Express or framework — plain `node:http`; static assets with `ETag`+`Cache-Control`+`gzip`; geocode, air-data and weather cache (10 min TTL, 200 entries, LRU); `AbortSignal.timeout` on every upstream call; capped LLM output (450 tokens) and compact prompts; `openmeteo` SDK lazy-imported to avoid cold-start penalty. |
| **Testing** | **66 automated tests** via Node's built-in test runner (zero extra deps) with 96%+ line coverage: AQI boundaries and monotonicity, weather classification, input validation, planner behaviour across budget/sensitivity/protocol tiers, time-window logic, rate limiting, caching with mocked upstreams, static HTML/CSS/JS checks (CSP, zero `innerHTML`, WCAG AA tokens, `forced-colors`, `reduced-motion`), HTTP end-to-end tests (headers, path traversal, 400/413/415/429/502, AI fallback, `ETag` 304 caching). |
| **Accessibility** | `lang="en-IN"`; semantic landmarks; skip-nav link (visible on focus); every control has a `<label>`; group legends; `aria-live` regions for status and errors; `role="meter"` on AQI gauge with `aria-valuenow`; `role="img"` on scene SVG with `title`+`desc`; `prefers-reduced-motion` respected and in-app toggle; `forced-colors: active` support; 44 px minimum touch targets; AQI shown as text+color never color alone; focus moves to results heading; visible focus ring. |
| **Problem alignment** | Location-aware live data (GPS + IP fallback); directional air quality map; stay-indoors protocol + ambulance + oxygen-mask animation at AQI severity ≥ 3; biomass cooking fuel-switch advice; budget tiered (Free / Low / Premium); community pledge calculator; cigarette-equivalent explained honestly; India NAQI default with US EPA option. |

---

## Run locally

Requires **Node.js 18.18 or newer**. No build step. Only one optional runtime dependency (`openmeteo` for the `/api/air-details` endpoint).

```bash
git clone https://github.com/workamannakashe-sudo/CleanAir-Companion
cd CleanAir-Companion
npm install          # installs only openmeteo
cp .env.example .env # optional: add GEMINI_API_KEY for AI answers
npm start            # http://127.0.0.1:3000
npm test             # 66 tests, Node 18+
```

### Environment variables

| Variable | Required | Description |
|---|---|---|
| `GEMINI_API_KEY` | Optional | Enables Gemini AI answers in Ask Puff. |
| `ANTHROPIC_API_KEY` | Optional | Alternative AI provider (falls back to Gemini). |
| `GEMINI_MODEL` | Optional | Model name, default `gemini-3.8-flash`. |
| `PORT` | Optional | Listen port, default `3000`. |
| `HOST` | Optional | Listen host, default `127.0.0.1`. |

---

## API

| Endpoint | Method | Description |
|---|---|---|
| `/api/air-details` | GET `?lat=&lon=` | Live PM2.5, PM10, NO₂, CO, O₃, UV, dust, ammonia via openmeteo SDK |
| `/api/plan` | POST JSON | Household profile → ranked action plan + optional AI summary |
| `/api/ask` | POST JSON `{question, context}` | Free-form Q&A via Gemini/Anthropic |
| `/api/weather` | GET/POST | WMO weather, stagnation insight, 5-day forecast |
| `/api/health` | GET | `{"status":"ok"}` |

---

## Project layout

```
server.js            HTTP server, security headers, routing, gzip+ETag static serving
src/aqi.js           PM2.5 → AQI (India NAQI, US EPA), severity 0-5
src/weather.js       WMO weather classification, stagnation, Open-Meteo fetch
src/planner.js       Rules engine: advice level, ranked actions, clean/dirty windows
src/impact.js        Impact ranges, confidence, evidence per action
src/airData.js       Geocoding + air data with cache and timeouts; openmeteo SDK
src/llm.js           Gemini + Anthropic dual-provider with graceful fallback
src/prompt.js        System prompt for the AI layer
src/validate.js      Allow-list input validation
src/rateLimit.js     Bounded in-memory rate limiter
public/              Accessible glassmorphism UI: Puff SVG mascot, live Esri map, app.js
  index.html         Semantic HTML, ARIA landmarks, skip-nav, gauge, scene SVG
  app.js             Zero-innerHTML DOM controller (textContent only), GPS+IP location
  styles.css         Glassmorphism, AQI severity gradients, animations, reduced-motion
api/index.js         Vercel serverless entry-point (lazy handler)
test/                66 tests: unit + HTTP + static UI checks (node:test, zero deps)
.github/workflows/   CI matrix: Node 18, 20, 22
vercel.json          Static builds + serverless function + security headers
```

---

## Assumptions and limitations

- **Air data**: Open-Meteo CAMS model — free, keyless, global. Modelled, not a ground sensor; labelled as such.
- **AQI**: India NAQI officially uses 24-hour averages; app uses the current hour and says so. Manual readings accepted.
- **Impact numbers**: Conservative, rounded ranges from published guidance. Ranges, never point estimates.
- **Cigarette equivalent**: Berkeley Earth rule (22 µg/m³·day ≈ 1 cigarette). Used as a communication aid, not a clinical measure.
- **Sensitive groups**: children < 12, adults > 65, asthma/COPD, heart conditions, pregnancy.

**Next steps**: CPCB/OpenAQ ground-sensor integration; Hindi/Marathi UI; WhatsApp share text; persistent impact tracker (opt-in, on-device).

---

## Disclaimer

General guidance only — not medical advice. For chest pain, severe breathlessness, fainting or blue lips, seek emergency care immediately.

## License

MIT
