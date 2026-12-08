// The Cloud Functions: one notifies a partner (notify.js), the other logs the app's errors (report.js).
// Terraform deploys them: terraform/functions.tf.
import * as functions from '@google-cloud/functions-framework';
import { notifyPartner } from './notify.js';
import { handleReport, rateLimit, validAppCheckToken } from './report.js';

const project = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || 'halves-27d51';

/** An access token for the function's own service account, from the metadata server. */
async function token() {
  const res = await fetch('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
    headers: { 'Metadata-Flavor': 'Google' },
  });
  if (!res.ok) throw new Error(`metadata token: ${res.status}`);
  return (await res.json()).access_token;
}

functions.cloudEvent('notifyPartner', async (event) => {
  const result = await notifyPartner(event, { project, fetch, token, log: console.error });
  if (result) console.log(JSON.stringify({ document: event.document ?? event.subject, ...result }));
});

// ---------- report-error ----------
// Firebase's App Check signing keys. They rotate rarely; keep them for six hours.
const JWKS = 'https://firebaseappcheck.googleapis.com/v1/jwks';
let jwks = { keys: null, at: 0 };
async function appCheckKeys() {
  if (!jwks.keys || Date.now() - jwks.at > 6 * 3600 * 1000) {
    const res = await fetch(JWKS);
    if (!res.ok) throw new Error(`App Check keys: ${res.status}`);
    jwks = { keys: (await res.json()).keys, at: Date.now() };
  }
  return jwks.keys;
}

const limiter = rateLimit();
const { PROJECT_NUMBER: projectNumber, WEB_APP_ID: appId } = process.env;

functions.http('reportError', async (req, res) => {
  const { status, headers } = await handleReport({
    method: req.method,
    origin: req.get('Origin'),
    appCheckToken: req.get('X-Firebase-AppCheck'),
    userAgent: req.get('User-Agent'),
    bodyBytes: req.rawBody?.length ?? 0,
    body: req.body,
  }, {
    check: (token) => validAppCheckToken(token, { projectNumber, appId, now: Date.now() / 1000, keys: appCheckKeys }).catch(() => false),
    limiter,
    // One JSON line: Cloud Logging reads its severity, and Error Reporting picks up ReportedErrorEvents.
    log: (entry) => console.log(JSON.stringify(entry)),
  });
  res.set(headers).status(status).end();
});
