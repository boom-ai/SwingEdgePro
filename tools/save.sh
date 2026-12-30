#!/usr/bin/env bash
# usage: tools/save.sh "commit message" files...   Commits result files and pushes them. Tries again when another job pushed at the same moment; on a conflict the newly computed file wins.
set -e
# A test build of a branch must never push that branch into main.
if [ -n "$GITHUB_REF" ] && [ "$GITHUB_REF" != refs/heads/main ]; then echo "not main: nothing saved"; exit 0; fi
m="$1"; shift
git config user.name "swingedge-bot"; git config user.email "bot@users.noreply.github.com"
git add -- "$@"
if git diff --cached --quiet; then echo "nothing new to save"; exit 0; fi
git commit -qm "$m"
for i in 1 2 3 4 5 6; do
  if git pull -q --rebase --autostash -X theirs origin main && git push -q origin HEAD:main; then echo "saved"; exit 0; fi
  git rebase --abort 2>/dev/null || true; sleep $((i * 5))
done
echo "could not save"; exit 1
