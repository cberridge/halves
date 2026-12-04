// Just enough of Firebase's REST API for the seed script and the browser tests.
// It signs in like the app does, so the Firestore rules apply.
import { firebaseConfig } from '../js/config.js';

export const DB = `projects/${firebaseConfig.projectId}/databases/(default)/documents`;

async function post(url, body, idToken) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(idToken && { Authorization: `Bearer ${idToken}` }) },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error((json.error ?? json[0]?.error)?.message ?? `HTTP ${res.status}`);
  return json;
}

export const auth = (method, body) =>
  post(`https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${firebaseConfig.apiKey}`, body);

/** `parent` is the document to query under. Commits always go to the database root. */
export const firestore = (method, body, user, parent = DB) =>
  post(`https://firestore.googleapis.com/v1/${parent}:${method}`, body, user.idToken);

/** The user's Tab as { path, members }, or undefined if they aren't in one. */
export async function findTab(user) {
  const [{ document: doc }] = await firestore('runQuery', {
    structuredQuery: {
      from: [{ collectionId: 'households' }],
      where: { fieldFilter: { field: { fieldPath: 'members' }, op: 'ARRAY_CONTAINS', value: { stringValue: user.uid } } },
      limit: 1,
    },
  }, user);
  return doc && { path: doc.name, members: doc.fields.members.arrayValue.values.map((v) => v.stringValue) };
}
