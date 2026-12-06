// Before an emulator run (`npm run test:e2e:emulator`): the emulators start empty each time, so
// create the test users and their Tab, as `npm run seed:test` did once for the real project.
import { usingEmulators } from '../../scripts/firebase-rest.js';
import { ensureTestAccounts } from '../../scripts/test-accounts.js';

export default async function emulatorSetup() {
  if (!usingEmulators) throw new Error('?emulator needs the Firebase emulators: run `npm run test:e2e:emulator`.');
  await ensureTestAccounts(process.env);
}
