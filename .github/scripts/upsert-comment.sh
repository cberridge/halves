#!/usr/bin/env bash
# Usage: upsert-comment.sh <pull request number> <marker> <file>
# Posts <file> as a comment on the pull request, or updates the comment that
# starts with <marker>, so each workflow keeps one comment of its own however
# often it runs. (gh pr comment --edit-last would edit whichever bot comment
# came last, even another workflow's.) Needs GH_TOKEN and GITHUB_REPOSITORY.
set -euo pipefail
number=$1 marker=$2 file=$3

body=$(mktemp)
{ echo "$marker"; cat "$file"; } > "$body"
id=$(gh api "repos/$GITHUB_REPOSITORY/issues/$number/comments" --paginate \
  --jq ".[] | select(.body | startswith(\"$marker\")) | .id" | head -n1)
if [ -n "$id" ]; then
  gh api --method PATCH "repos/$GITHUB_REPOSITORY/issues/comments/$id" -F body=@"$body" > /dev/null
else
  gh pr comment "$number" --body-file "$body"
fi
