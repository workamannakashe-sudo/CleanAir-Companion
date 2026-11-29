import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.join(__dirname, '..', 'public', 'index.html');
const jsPath = path.join(__dirname, '..', 'public', 'app.js');
const cssPath = path.join(__dirname, '..', 'public', 'styles.css');

test('HTML static checks: strict CSP compliance (no inline scripts, no inline styles)', async () => {
  const html = await readFile(htmlPath, 'utf8');

  // No inline style attributes (style="...")
  assert.doesNotMatch(html, /\sstyle\s*=/i, 'index.html must not contain inline style attributes');

  // No inline <style> tags
  assert.doesNotMatch(html, /<style\b[^>]*>/i, 'index.html must not contain inline <style> tags');

  // No inline event handlers (onclick=, onload=, etc.)
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'index.html must not contain inline event handlers');

  // Only allowed external/relative scripts and stylesheets
  const scriptTags = html.match(/<script\b[^>]*>/gi) || [];
  assert.equal(scriptTags.length, 1, 'Should only have 1 script tag');
  assert.match(scriptTags[0], /src="app\.js"/i);
});

test('HTML static checks: accessibility, ARIA, and UI components', async () => {
  const html = await readFile(htmlPath, 'utf8');

  // lang attribute for South-Asia locale
  assert.match(html, /lang="en-IN"/i, 'html element must have lang="en-IN"');

  // Skip link
  assert.match(html, /<a\s+class="skip"\s+href="#main">Skip to main content<\/a>/i);
  assert.match(html, /<aside\s+class="sidebar"\s+aria-label="/i);

  // In-app motion toggle
  assert.match(html, /id="motion-toggle"/i);
  assert.match(html, /aria-pressed="false"/i);

  // Puff scene SVG with accessible title and desc
  assert.match(html, /<svg id="scene"/i);
  assert.match(html, /role="img"/i);
  assert.match(html, /<title id="scene-t">/i);
  assert.match(html, /<desc id="scene-d">/i);

  // Puff cloud body in SVG
  assert.match(html, /puff-body/i);
  assert.match(html, /puff-float/i);

  // Puff weather elements present in SVG
  assert.match(html, /class="sun"/i);
  assert.match(html, /class="moon"/i);
  assert.match(html, /w-shades/i);
  assert.match(html, /w-umbrella/i);
  assert.match(html, /w-scarf/i);
  assert.match(html, /fx-rain/i);
  assert.match(html, /fx-snow/i);
  assert.match(html, /fx-fog/i);
  assert.match(html, /fx-storm/i);

  // Puff N95 mask in SVG
  assert.match(html, /puff-mask/i);
  assert.match(html, />N95<\/text>/i);

  // Bad air quality emergency figures (ambulance + person with oxygen mask + stay home warning)
  assert.match(html, /bad-air-ambulance/i);
  assert.match(html, /bad-air-oxygen-person/i);
  assert.match(html, /Keep yourself/i);
  assert.match(html, /inside home!/i);

  // Live interactive map controls
  assert.match(html, /id="live-map-tiles"/i);
  assert.match(html, /id="live-map-pins"/i);
  assert.match(html, /id="map-zoom-in"/i);

  // Speech bubble with aria-live="polite"
  assert.match(html, /id="speech-bubble"[^>]*aria-live="polite"/i);

  // Gauge with role="meter" and aria bounds
  assert.match(html, /role="meter"/i);
  assert.match(html, /aria-valuemin="0"/i);
  assert.match(html, /aria-valuemax="300"/i);

  // Red vignette pulse overlay
  assert.match(html, /id="vignette"/i);

  // AQI banner area with aria-live="polite"
  assert.match(html, /id="aqi-banner-area"[^>]*aria-live="polite"/i);

  // Keep watching 10-minute auto-refresh toggle
  assert.match(html, /id="keep-watching"/i);

  // Sidebar navigation and view sections
  assert.match(html, /data-view="today"/i);
  assert.match(html, /data-view="map"/i);
  assert.match(html, /data-view="plan"/i);
  assert.match(html, /data-view="whatif"/i);
  assert.match(html, /data-view="community"/i);
  assert.match(html, /data-view="ask"/i);
  assert.match(html, /data-view="settings"/i);

  // Interactive simulation panel
  assert.match(html, /id="sim-weather"/i);
  assert.match(html, /id="sim-pm"/i);
  assert.match(html, /id="sim-worse"/i);
  assert.match(html, /id="sim-better"/i);
});

test('JS static checks: strict DOM safety (no innerHTML)', async () => {
  const js = await readFile(jsPath, 'utf8');

  // Absolute ban on innerHTML and dynamic code execution
  assert.doesNotMatch(js, /\.innerHTML\b/, 'app.js must NEVER use innerHTML');
  assert.doesNotMatch(js, /\beval\s*\(/, 'app.js must NEVER use eval()');
  assert.doesNotMatch(js, /\bnew\s+Function\s*\(/, 'app.js must NEVER use new Function()');
  assert.doesNotMatch(js, /\bdocument\.write\s*\(/, 'app.js must NEVER use document.write()');

  // Map tiles must use Esri (free, no API key required) — not CARTO or OSM
  assert.doesNotMatch(js, /basemaps\.cartocdn/i, 'app.js must not use CARTO tiles (requires API key)');
  assert.doesNotMatch(js, /openstreetmap\.org\/\{z\}/i, 'app.js must not use OSM tiles directly (access blocked)');
  assert.match(js, /server\.arcgisonline\.com/i, 'app.js must use Esri tiles');

  // Uses safe DOM methods
  assert.match(js, /\.textContent\b/);
  assert.match(js, /\.createElement\b/);
  assert.match(js, /\.replaceChildren\b/);

  // Warning and status ARIA roles
  assert.match(js, /role.*alert/i);
  assert.match(js, /role.*status/i);

  // 10-minute interval and visibility listener
  assert.match(js, /10\s*\*\s*60\s*\*\s*1000/);
  assert.match(js, /visibilitychange/);
});

test('CSS static checks: dashboard styling, @property, WCAG AA, forced-colors, reduced-motion', async () => {
  const css = await readFile(cssPath, 'utf8');

  // @property declaration for background gradients
  assert.match(css, /@property\s+--bg1/i);
  assert.match(css, /@property\s+--bg2/i);

  // Frosted glass sidebar & cards
  assert.match(css, /backdrop-filter:\s*blur\(20px\)\s+saturate\(150%\)/i);

  // Drifting blurred orbs
  assert.match(css, /\.orb/);
  assert.match(css, /filter:\s*blur\(90px\)/i);

  // Mascot animations:
  assert.match(css, /@keyframes\s+floaty/i);
  assert.match(css, /@keyframes\s+blink/i);
  assert.match(css, /@keyframes\s+wob/i);
  assert.match(css, /@keyframes\s+squash/i);
  assert.match(css, /@keyframes\s+shake/i);
  assert.match(css, /@keyframes\s+hop/i);
  assert.match(css, /@keyframes\s+sparkle/i);
  assert.match(css, /@keyframes\s+vflash/i);

  // Accessibility:
  // Visible focus
  assert.match(css, /:focus-visible/i);
  // Forced colors mode support
  assert.match(css, /@media\s*\(forced-colors:\s*active\)/i);
  // Reduced motion support (both media query and class)
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/i);
  assert.match(css, /html\.reduced-motion/i);
});
