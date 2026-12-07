// Notifies the other person in a Tab when someone adds an expense or a payment (#88, #123).
// index.js runs this when an entry is created. It talks to Firestore and FCM over their REST APIs,
// through the `fetch` it's given, so the tests can stand in for both.

const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });

/** A Firestore REST value ({ stringValue: 'x' }, { mapValue: … }) as plain JavaScript. */
export function fromValue(v) {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) return fromFields(v.mapValue.fields);
  return undefined;
}

export const fromFields = (fields = {}) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, fromValue(v)]));

/**
 * Who to notify about a new entry, and what to say, or null if nobody.
 * @returns {{ uid: string, title: string, body: string } | null}
 */
export function pushFor(entry, household) {
  if (entry.kind !== 'expense' && entry.kind !== 'settlement') return null;
  const uid = household.members?.find((m) => m !== entry.createdBy);
  if (!uid || household.members.length !== 2) return null;
  const who = household.names?.[entry.createdBy] || 'Your partner';
  const amount = gbp.format(entry.amount / 100);
  let body = `${who} added ${entry.description}: ${amount}`;
  if (entry.kind === 'settlement') {
    body = entry.paidBy === entry.createdBy ? `${who} paid you ${amount}` : `${who} recorded that you paid them ${amount}`;
  }
  return { uid, title: 'Halves', body };
}

/** "households/abc/entries/xyz" from a Firestore CloudEvent. */
export function documentPath(event) {
  const path = event.document ?? String(event.subject ?? '').replace(/^documents\//, '');
  return /^households\/[^/]+\/entries\/[^/]+$/.test(path) ? path : null;
}

/**
 * Handles one "entry created" event.
 * @param {object} event the CloudEvent
 * @param {{ project: string, fetch: typeof fetch, token: () => Promise<string>, log?: (msg: string) => void }} deps
 * @returns {Promise<{ sent: number, removed: number } | null>}
 */
export async function notifyPartner(event, { project, fetch, token, log = () => {} }) {
  const path = documentPath(event);
  if (!path) return null;
  const hid = path.split('/')[1];
  const docs = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  const auth = { Authorization: `Bearer ${await token()}` };
  const get = async (url) => {
    const res = await fetch(url, { headers: auth });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GET ${url}: ${res.status} ${await res.text()}`);
    return res.json();
  };

  const [entryDoc, householdDoc] = await Promise.all([get(`${docs}/${path}`), get(`${docs}/households/${hid}`)]);
  // Deleted already, say, or the Tab is gone.
  if (!entryDoc || !householdDoc) return null;
  const push = pushFor(fromFields(entryDoc.fields), fromFields(householdDoc.fields));
  if (!push) return null;

  const listed = await get(`${docs}/households/${hid}/pushTokens?pageSize=100`);
  const tokens = (listed?.documents || []).map((d) => ({ name: d.name, ...fromFields(d.fields) })).filter((t) => t.uid === push.uid);

  let sent = 0;
  let removed = 0;
  await Promise.all(tokens.map(async (t) => {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token: t.token,
          // Data only: the app's service worker shows it (see sw.js), the same way in every browser.
          webpush: {
            headers: { Urgency: 'high', TTL: '86400' },
            data: { title: push.title, body: push.body, tag: path },
          },
        },
      }),
    });
    if (res.ok) return void (sent += 1);
    const text = await res.text();
    // The browser has dropped this subscription: forget it. (Not INVALID_ARGUMENT, which a bad message
    // from here would also cause, and would then wipe every device.)
    if (res.status === 404 || /UNREGISTERED/.test(text)) {
      await fetch(`https://firestore.googleapis.com/v1/${t.name}`, { method: 'DELETE', headers: auth });
      removed += 1;
      return;
    }
    log(`FCM send failed: ${res.status} ${text}`);
  }));
  return { sent, removed };
}
