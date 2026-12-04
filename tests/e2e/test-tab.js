// The test Tab as the server sees it. The app's writes happen in the background, so what's on
// screen doesn't prove that the server has them. Clean-up also goes through here, so it works
// whatever state a failed test leaves the page in.
import { auth, findTab, firestore } from '../../scripts/firebase-rest.js';

// Only entries whose description starts with this are ever deleted.
export const PREFIX = 'E2E ';

export function credentials(key) {
  const [email, password] = [process.env[`${key}_EMAIL`], process.env[`${key}_PASSWORD`]];
  if (!email || !password) throw new Error(`Set ${key}_EMAIL and ${key}_PASSWORD, or run \`npm run seed:test\` to create .env.test.`);
  return { email, password };
}

export async function openTestTab() {
  const session = await auth('signInWithPassword', { ...credentials('TEST_USER_A'), returnSecureToken: true });
  const user = { uid: session.localId, idToken: session.idToken };
  const tab = await findTab(user);
  if (!tab) throw new Error('The test user has no Tab. Run `npm run seed:test`.');

  const entries = async () => {
    const rows = await firestore('runQuery', { structuredQuery: { from: [{ collectionId: 'entries' }] } }, user, tab.path);
    return rows.filter((r) => r.document).map(({ document: d }) => ({ path: d.name, description: d.fields.description.stringValue }));
  };
  return {
    descriptions: async () => (await entries()).map((e) => e.description),
    async clear() {
      const mine = (await entries()).filter((e) => e.description.startsWith(PREFIX));
      if (mine.length) await firestore('commit', { writes: mine.map((e) => ({ delete: e.path })) }, user);
    },
  };
}
