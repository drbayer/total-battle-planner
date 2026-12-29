#!/usr/bin/env bash
# Prints the next version (x.y.z) from the commit messages since the last vX.Y.Z tag (Conventional Commits):
#   "feat!: ..." / "fix(scope)!: ..." or a "BREAKING CHANGE:" line in the body -> major
#   "feat: ..." / "feat(scope): ..."                                             -> minor
#   anything else, prefixed or not ("fix: ...", "typo")                         -> patch
# No tag yet: 1.0.0. No commits since the last tag (a re-run): that tag's version again.
# Run from the repository; needs the tags (actions/checkout with fetch-depth: 0).
set -euo pipefail

last=$(git describe --tags --abbrev=0 --match 'v[0-9]*.[0-9]*.[0-9]*' 2>/dev/null || true)
if [ -z "$last" ]; then echo "1.0.0"; exit 0; fi

IFS=. read -r major minor patch <<< "${last#v}"
if [ -z "$(git rev-list "$last"..HEAD)" ]; then echo "$major.$minor.$patch"; exit 0; fi

bump=patch
# One record per commit: subject, then body, ended by a NUL byte.
while IFS= read -r -d '' msg; do
  subject=${msg%%$'\n'*}
  if [[ $subject =~ ^[a-zA-Z]+(\([^\)]*\))?!: ]] || grep -qE '^BREAKING[ -]CHANGE:' <<< "$msg"; then bump=major; break; fi
  lower=$(tr '[:upper:]' '[:lower:]' <<< "$subject")   # types aren't case-sensitive: "Feat:" counts too
  if [[ $lower =~ ^feat(\([^\)]*\))?: ]]; then bump=minor; fi
done < <(git log -z --no-merges --format='%s%n%b' "$last"..HEAD)

case $bump in
  major) echo "$((major + 1)).0.0" ;;
  minor) echo "$major.$((minor + 1)).0" ;;
  patch) echo "$major.$minor.$((patch + 1))" ;;
esac
