#!/usr/bin/env node
// Emergency roll-backs, for when reverting the pull request is too slow. See "Rolling back" in the README.
//   node scripts/rollback.js releases                          lists the site's recent live releases
//   node scripts/rollback.js rules <commit> firestore|storage  makes that commit's rules live again
// Add --dry-run to rules to only check that the old file compiles. Needs gcloud, signed in as a project owner.
import { execFileSync } from 'node:child_process';

const PROJECT = 'halves-27d51';
const RULES = {
  firestore: { file: 'firestore.rules', release: 'cloud.firestore' },
  storage: { file: 'storage.rules', release: `firebase.storage/${PROJECT}-photos` },
};

const token = () => execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim();

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token()}`, 'x-goog-user-project': PROJECT, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${JSON.stringify(json.error ?? json)}`);
  return json;
}

async function releases() {
  const url = `https://firebasehosting.googleapis.com/v1beta1/sites/${PROJECT}/channels/live/releases?pageSize=10`;
  for (const r of (await call('GET', url)).releases ?? []) {
    console.log(`${r.releaseTime}  ${r.version.name.split('/').pop()}  ${r.message ?? ''}`);
  }
  console.log(`\nTo put one back: npx firebase-tools hosting:clone ${PROJECT}@<version> ${PROJECT}:live --project ${PROJECT}`);
}

async function rules(commit, which, dryRun) {
  const target = RULES[which];
  if (!commit || !target) throw new Error('Usage: node scripts/rollback.js rules <commit> firestore|storage [--dry-run]');
  const content = execFileSync('git', ['show', `${commit}:${target.file}`], { encoding: 'utf8' });
  const source = { files: [{ name: target.file, content }] };
  const api = `https://firebaserules.googleapis.com/v1/projects/${PROJECT}`;
  if (dryRun) {
    // Compiles the rules without saving them.
    const { issues = [] } = await call('POST', `${api}:test`, { source });
    const errors = issues.filter((i) => i.severity === 'ERROR');
    if (errors.length) throw new Error(`${target.file} at ${commit} doesn't compile: ${JSON.stringify(errors)}`);
    console.log(`${target.file} at ${commit} compiles. Run again without --dry-run to make it live.`);
    return;
  }
  // Uploading compiles the rules, so a broken file stops here and nothing changes.
  const { name: ruleset } = await call('POST', `${api}/rulesets`, { source });
  const release = `projects/${PROJECT}/releases/${target.release}`;
  await call('PATCH', `https://firebaserules.googleapis.com/v1/${release}`, {
    release: { name: release, rulesetName: ruleset }, updateMask: 'ruleset_name',
  });
  console.log(`${target.file} from ${commit} is live (${ruleset}). Now open the revert pull request.`);
}

const [command, ...args] = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const positional = args.filter((a) => a !== '--dry-run');
try {
  if (command === 'releases') await releases();
  else if (command === 'rules') await rules(positional[0], positional[1], dryRun);
  else throw new Error('Usage: node scripts/rollback.js releases | rules <commit> firestore|storage [--dry-run]');
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
