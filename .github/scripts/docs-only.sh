#!/usr/bin/env bash
# Writes docs_only=true to $GITHUB_OUTPUT if every file this pull request or
# push to main changes is under docs/, and docs_only=false otherwise.
#
# Docs-only changes skip the linked-issue check and the deploy, so any doubt
# (an error, an unknown range, no files) answers false and everything runs.
# This script must never fail: a failed job here would skip the jobs that
# depend on it, and GitHub counts a skipped required check as passing.
#
# Needs a checkout with full history (fetch-depth: 0).
set -uo pipefail

if [ "$GITHUB_EVENT_NAME" = pull_request ]; then
  # GitHub checks out the merge commit, so its first parent is the base
  # branch: this is what merging the pull request would change.
  base=HEAD^1
else
  base=${BEFORE:-}
fi

docs_only=false
if [ -n "$base" ] && files=$(git diff --name-only "$base" HEAD 2>/dev/null) && [ -n "$files" ]; then
  if ! grep -qv '^docs/' <<<"$files"; then
    docs_only=true
  fi
  echo "Changed files:"
  echo "$files"
else
  echo "Couldn't list the changed files, so treating this as more than docs."
fi

echo "docs_only=$docs_only"
echo "docs_only=$docs_only" >> "$GITHUB_OUTPUT"
