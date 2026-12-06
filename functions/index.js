// The Cloud Function that notifies a partner (see notify.js). Terraform deploys it: terraform/functions.tf.
import * as functions from '@google-cloud/functions-framework';
import { notifyPartner } from './notify.js';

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
