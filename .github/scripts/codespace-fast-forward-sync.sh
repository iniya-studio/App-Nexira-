#!/usr/bin/env bash
set -Eeuo pipefail

EXPECTED_EVENT_SHA="${1:-unknown}"
EXPECTED_REPOSITORY="https://github.com/iniya-studio/App-Nexira-"
BACKUP_ALLOWLIST="NEXIRA_OLD_BACKUP"

log() {
  printf '[%s] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"
}

fail() {
  log "ERROR: $*"
  exit 1
}

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || fail "Not inside a Git repository."
cd "$ROOT"

BRANCH="$(git branch --show-current)"
[[ "$BRANCH" == "main" ]] || fail "Expected branch main; found '${BRANCH:-detached}'."

ORIGIN_URL="$(git remote get-url origin 2>/dev/null)" || fail "Remote origin is missing."
case "$ORIGIN_URL" in
  "$EXPECTED_REPOSITORY"|"${EXPECTED_REPOSITORY}.git") ;;
  *) fail "Unexpected origin URL: $ORIGIN_URL" ;;
esac

HEAD_BEFORE="$(git rev-parse HEAD)"
log "Repository: $ROOT"
log "Branch: $BRANCH"
log "HEAD before: $HEAD_BEFORE"
log "Push event SHA: $EXPECTED_EVENT_SHA"

# Read-only diagnostics: report every local change class before refusing.
# Never stage, discard, stash, reset, clean, or overwrite local Codespace data.
WORKTREE_STATUS="$(git status --short --untracked-files=all)"
if [[ -n "$WORKTREE_STATUS" ]]; then
  log "Local change diagnostics (porcelain status; no file contents):"
  while IFS= read -r status_line; do
    [[ -n "$status_line" ]] && log "  $status_line"
  done <<< "$WORKTREE_STATUS"

  TRACKED_UNSTAGED="$(git diff --name-status)"
  if [[ -n "$TRACKED_UNSTAGED" ]]; then
    log "Tracked unstaged paths:"
    while IFS= read -r status_line; do
      [[ -n "$status_line" ]] && log "  $status_line"
    done <<< "$TRACKED_UNSTAGED"
  fi

  TRACKED_STAGED="$(git diff --cached --name-status)"
  if [[ -n "$TRACKED_STAGED" ]]; then
    log "Staged paths:"
    while IFS= read -r status_line; do
      [[ -n "$status_line" ]] && log "  $status_line"
    done <<< "$TRACKED_STAGED"
  fi

  UNTRACKED_STATUS="$(git ls-files --others --exclude-standard)"
  if [[ -n "$UNTRACKED_STATUS" ]]; then
    log "Untracked paths:"
    while IFS= read -r status_line; do
      [[ -n "$status_line" ]] && log "  $status_line"
    done <<< "$UNTRACKED_STATUS"
  fi

  fail "Local changes detected; refusing synchronization without modifying the Codespace."
fi

mapfile -d '' UNTRACKED_PATHS < <(git ls-files --others --exclude-standard -z)
for path in "${UNTRACKED_PATHS[@]}"; do
  case "$path" in
    "$BACKUP_ALLOWLIST"/*) ;;
    *) fail "Untracked path outside the preserved backup allowlist: $path" ;;
  esac
done

log "Fetching origin/main (read-only preflight)."
git fetch --no-tags origin main
TARGET_SHA="$(git rev-parse FETCH_HEAD)"
[[ "$TARGET_SHA" =~ ^[0-9a-f]{40}$ ]] || fail "Could not resolve fetched origin/main SHA."
log "Fetched origin/main: $TARGET_SHA"

if ! git merge-base --is-ancestor HEAD FETCH_HEAD; then
  fail "Local HEAD is not an ancestor of origin/main; divergence or local-only commits detected."
fi

# Protect ignored files and the preserved untracked backup from path collisions
# with files that would be introduced by the incoming main tree.
python3 - "$TARGET_SHA" "$BACKUP_ALLOWLIST" <<'PY'
import subprocess
import sys

target, backup_root = sys.argv[1:3]

def paths(*args):
    raw = subprocess.check_output(args)
    return [p.decode("utf-8", "surrogateescape") for p in raw.split(b"\0") if p]

incoming = paths("git", "ls-tree", "-r", "--name-only", "-z", target)
local_untracked = paths("git", "ls-files", "--others", "--exclude-standard", "-z")
local_ignored = paths("git", "ls-files", "--others", "--ignored", "--exclude-standard", "-z")
protected = set(local_ignored)
protected.update(p for p in local_untracked if p == backup_root or p.startswith(backup_root + "/"))

incoming_set = set(incoming)
incoming_sorted = sorted(incoming)
from bisect import bisect_left

collisions = []
for local_path in protected:
    # Exact file collision.
    if local_path in incoming_set:
        collisions.append((local_path, local_path))
        continue

    # A local file cannot become a directory, or vice versa.
    parts = local_path.split("/")
    ancestor_collision = next(
        ("/".join(parts[:i]) for i in range(1, len(parts)) if "/".join(parts[:i]) in incoming_set),
        None,
    )
    if ancestor_collision:
        collisions.append((local_path, ancestor_collision))
        continue

    prefix = local_path.rstrip("/") + "/"
    index = bisect_left(incoming_sorted, prefix)
    if index < len(incoming_sorted) and incoming_sorted[index].startswith(prefix):
        collisions.append((local_path, incoming_sorted[index]))

if collisions:
    print("ERROR: Incoming main tree collides with ignored or preserved local paths:")
    for local_path, incoming_path in collisions[:25]:
        print(f"  local={local_path!r} incoming={incoming_path!r}")
    sys.exit(1)

print(
    "Path safety passed: "
    f"{len(local_untracked)} untracked paths, "
    f"{len(local_ignored)} ignored paths checked against "
    f"{len(incoming)} incoming tracked paths."
)
PY

read -r AHEAD BEHIND < <(git rev-list --left-right --count HEAD...FETCH_HEAD)
[[ "$AHEAD" == "0" ]] || fail "Local branch is ahead by $AHEAD commit(s); refusing synchronization."
log "Fast-forward distance: $BEHIND commit(s)."

if [[ "$HEAD_BEFORE" == "$TARGET_SHA" ]]; then
  log "Already synchronized; no pull required."
else
  git merge --ff-only FETCH_HEAD || fail "Fast-forward merge failed; local state was not reset or overwritten."
fi

HEAD_AFTER="$(git rev-parse HEAD)"
[[ "$HEAD_AFTER" == "$TARGET_SHA" ]] || fail "Post-sync SHA mismatch: HEAD=$HEAD_AFTER origin/main=$TARGET_SHA"
git diff --quiet || fail "Tracked worktree is not clean after synchronization."
git diff --cached --quiet || fail "Index is not clean after synchronization."

log "SUCCESS: Codespace main now matches origin/main at $HEAD_AFTER"
