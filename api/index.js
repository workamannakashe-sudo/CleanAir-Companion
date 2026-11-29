/**
 * Vercel serverless entry-point.
 * We lazy-create the handler on first request so the openmeteo SDK dynamic
 * import runs in a request context (not at cold-start module evaluation).
 */
import { createHandler } from '../server.js';

let _handler;
function getHandler() {
  if (!_handler) _handler = createHandler();
  return _handler;
}

export default function handler(req, res) {
  return getHandler()(req, res);
}
