// Paste your Firebase web app config here (Firebase console → Project settings → Your apps → Web app).
// These values are not secrets: access is controlled by Firebase Auth + firestore.rules.
export const firebaseConfig = {
  apiKey: "AIzaSyB56-00zbRTs2JP86gP_VKgmOHaeRzx9oE",
  authDomain: "halves-27d51.firebaseapp.com",
  projectId: "halves-27d51",
  storageBucket: "halves-27d51-photos", // made by Terraform: see terraform/storage.tf
  messagingSenderId: "110183822196",
  appId: "1:110183822196:web:2ae12934cce8bebd03f221"
};

// App Check (#94): the reCAPTCHA Enterprise site key Terraform made (terraform/app-check.tf, output
// app_check_site_key). Public, like the rest of this file. The key only works at the live address.
export const appCheck = { siteKey: '6Ld_LkEuAAAAAPSCCIizXk1wqVHhZ9QNC_vYr-gP', host: 'halves-27d51.web.app' };

// Where the app sends its error reports (#102): the report-error Cloud Function (terraform/functions.tf).
// Its origin is in connect-src in firebase.json.
export const reportErrorUrl = 'https://europe-west1-halves-27d51.cloudfunctions.net/report-error';

export const isConfigured = !Object.values(firebaseConfig).some((v) => String(v).includes('REPLACE_ME'));

// The Firebase emulators, for the browser tests (`npm run test:e2e:emulator`). The app uses them when
// it's opened with ?emulator on localhost. The ports match firebase.emulators.json.
export const emulators = { projectId: 'demo-halves', host: 'localhost', ports: { auth: 9099, firestore: 8180, storage: 9199 } };
export const useEmulators = typeof location !== 'undefined'
  && ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('emulator');
