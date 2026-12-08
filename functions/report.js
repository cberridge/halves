// Takes an error report from the app and logs it for Error Reporting (#102, #148). index.js runs this for
// each request to the report-error function. Everything it needs from outside (the time, Firebase's App Check
// keys, where to log) is passed in, so the tests can stand in for it.
import { createPublicKey, verify } from 'node:crypto';

/** The sites that may send reports: the live site and its preview channels. */
const ALLOWED_ORIGIN = /^https:\/\/halves-27d51(--[a-z0-9-]+)?\.(web\.app|firebaseapp\.com)$/;
export const MAX_BODY_BYTES = 16 * 1024;
export const RATE_PER_MINUTE = 60;
const FIELDS = { message: 500, stack: 4000, version: 200, where: 200, page: 200 };

/** The response headers that let an allowed site call this from the browser. None for any other site. */
export function corsHeaders(origin) {
  if (!origin || !ALLOWED_ORIGIN.test(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST',
    'Access-Control-Allow-Headers': 'Content-Type, X-Firebase-AppCheck',
    'Access-Control-Max-Age': '3600',
    Vary: 'Origin',
  };
}

/** The report's known fields, as text and cut to length; null without a message. */
export function cleanReport(body) {
  if (!body || typeof body !== 'object' || typeof body.message !== 'string' || !body.message.trim()) return null;
  const report = {};
  for (const [field, max] of Object.entries(FIELDS)) {
    if (typeof body[field] === 'string' && body[field]) report[field] = body[field].slice(0, max);
  }
  return report;
}

const b64url = (s) => Buffer.from(s, 'base64url');

/**
 * Checks an App Check token: signed by one of Firebase's keys, for this project and web app, and not expired.
 * @param {{ projectNumber: string, appId: string, now: number, keys: () => Promise<object[]> }} opts
 *   `now` in seconds; `keys` gives the JWKS keys from https://firebaseappcheck.googleapis.com/v1/jwks
 * @returns {Promise<boolean>}
 */
export async function validAppCheckToken(token, { projectNumber, appId, now, keys }) {
  if (typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  let header;
  let claims;
  try {
    header = JSON.parse(b64url(parts[0]).toString());
    claims = JSON.parse(b64url(parts[1]).toString());
  } catch {
    return false;
  }
  if (header.alg !== 'RS256' || header.typ !== 'JWT') return false;
  const jwk = (await keys()).find((k) => k.kid === header.kid);
  if (!jwk) return false;
  const signed = verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), b64url(parts[2]));
  if (!signed) return false;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  return claims.iss === `https://firebaseappcheck.googleapis.com/${projectNumber}`
    && aud.includes(`projects/${projectNumber}`)
    && claims.sub === appId
    && typeof claims.exp === 'number' && claims.exp > now;
}

/** Counts requests per minute; `allow()` is false once a minute has had its share. */
export function rateLimit(perMinute = RATE_PER_MINUTE, clock = () => Date.now()) {
  let minute = -1;
  let count = 0;
  return {
    allow() {
      const m = Math.floor(clock() / 60000);
      if (m !== minute) { minute = m; count = 0; }
      count += 1;
      return count <= perMinute;
    },
  };
}

/** A log line that Cloud Logging reads as JSON and Error Reporting picks up. */
export function errorEvent(report, userAgent) {
  return {
    severity: 'ERROR',
    '@type': 'type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent',
    // Error Reporting groups by the stack. Browsers put the message in its first line, except Safari.
    message: report.stack && report.stack.includes(report.message) ? report.stack : [report.message, report.stack].filter(Boolean).join('\n'),
    serviceContext: { service: 'halves-web', ...(report.version && { version: report.version }) },
    context: { httpRequest: { ...(report.page && { url: report.page }), ...(userAgent && { userAgent: userAgent.slice(0, 300) }) } },
    ...(report.where && { where: report.where }),
  };
}

/**
 * Handles one request.
 * @param {{ method: string, origin?: string, appCheckToken?: string, userAgent?: string, bodyBytes: number, body: unknown }} req
 * @param {{ check: (token: string) => Promise<boolean>, limiter: { allow(): boolean }, log: (entry: object) => void }} deps
 * @returns {Promise<{ status: number, headers: Record<string, string> }>}
 */
export async function handleReport(req, { check, limiter, log }) {
  const headers = corsHeaders(req.origin);
  const refuse = (status, reason) => {
    log({ severity: 'WARNING', message: `report-error refused: ${reason}`, origin: req.origin ?? null });
    return { status, headers };
  };
  if (req.method === 'OPTIONS') return { status: 204, headers };
  if (req.method !== 'POST') return refuse(405, 'not a POST');
  // Not logged, so a flood can't run up the logging bill.
  if (!limiter.allow()) return { status: 429, headers };
  if (req.bodyBytes > MAX_BODY_BYTES) return refuse(413, 'too large');
  if (!(await check(req.appCheckToken))) return refuse(401, 'no valid App Check token');
  const report = cleanReport(req.body);
  if (!report) return refuse(400, 'no message');
  log(errorEvent(report, req.userAgent));
  return { status: 204, headers };
}
