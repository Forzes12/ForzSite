/**
 * Forzes HUB - Cloudflare Worker for Guest Profile Management
 * 
 * Endpoints:
 *   POST /api/guest/create        - Create two temporary guest profiles
 *   GET  /api/guest/check-nickname - Check if nickname is available
 *   POST /api/guest/action         - Decrement action count (idempotent)
 *   POST /api/guest/validate       - Validate guest session
 *   DELETE /api/guest/delete/:id   - Delete a guest profile
 *   Cron: guest-cleanup-cron       - Hourly cleanup of expired guests
 */

const FIREBASE_DB_URL = 'https://forzes-hub-default-rtdb.europe-west1.firebasedatabase.app';
const GUEST_MAX_ACTIONS = 5;
const GUEST_MAX_HOURS = 24;
const GUEST_RATE_LIMIT_WINDOW_MS = 3600000; // 1 hour
const GUEST_RATE_LIMIT_MAX = 3;

// CORS headers
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Guest-Id, X-Session-Token, X-Idempotency-Key',
};

// Helper: Firebase REST API call
async function firebaseRequest(method, path, body = null) {
  const url = `${FIREBASE_DB_URL}/${path}.json`;
  const options = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };
  if (body) options.body = JSON.stringify(body);
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`Firebase error: ${response.status} ${response.statusText}`);
  }
  return response.text() ? await response.json() : null;
}

// Helper: Rate limiting using in-memory storage
const rateLimitStore = new Map();

function checkRateLimit(ip) {
  const now = Date.now();
  const entry = rateLimitStore.get(ip);
  if (!entry) {
    rateLimitStore.set(ip, { timestamps: [now] });
    return { allowed: true };
  }
  entry.timestamps = entry.timestamps.filter(t => now - t < GUEST_RATE_LIMIT_WINDOW_MS);
  if (entry.timestamps.length >= GUEST_RATE_LIMIT_MAX) {
    const oldest = entry.timestamps[0];
    const waitMs = GUEST_RATE_LIMIT_WINDOW_MS - (now - oldest);
    return { allowed: false, waitMs };
  }
  entry.timestamps.push(now);
  return { allowed: true };
}