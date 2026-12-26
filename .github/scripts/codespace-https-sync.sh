#!/usr/bin/env bash
set -Eeuo pipefail

EXPECTED_ORIGIN="https://github.com/iniya-studio/App-Nexira-"
PROTECTED_PATHSPEC=":(exclude,top)NEXIRA_OLD_BACKUP"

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
[[ "$BRANCH" == "main" ]] || fail "Expected branch main; refusing synchronization."

ORIGIN_URL="$(git config --get remote.origin.url 2>/dev/null)" || fail "Remote origin is missing."
case "$ORIGIN_URL" in
  "$EXPECTED_ORIGIN"|"${EXPECTED_ORIGIN}.git") ;;
  *) fail "Remote origin is not the expected HTTPS repository; refusing synchronization." ;;
esac

LOCAL_SHA="$(git rev-parse HEAD)" || fail "Could not resolve local HEAD."
log "Local HEAD: $LOCAL_SHA"
log "Fetching origin/main over HTTPS."

if ! git fetch origin main >/dev/null 2>&1; then
  fail "HTTPS fetch failed; no pull was attempted."
fi

REMOTE_SHA="$(git rev-parse FETCH_HEAD)" || fail "Could not resolve fetched origin/main."
[[ "$REMOTE_SHA" =~ ^[0-9a-f]{40}$ ]] || fail "Fetched origin/main SHA is invalid."
log "Fetched origin/main: $REMOTE_SHA"

worktree_status() {
  git status --porcelain --untracked-files=normal -- . "$PROTECTED_PATHSPEC"
}

WORKTREE_STATUS="$(worktree_status)" || fail "Could not inspect Git worktree state."
if [[ -n "$WORKTREE_STATUS" ]]; then
  fail "Local worktree or index changes exist outside the protected backup path; no pull was attempted."
fi

COUNTS="$(git rev-list --left-right --count "$LOCAL_SHA...$REMOTE_SHA")" \
  || fail "Could not compare local and remote history."
read -r AHEAD BEHIND <<< "$COUNTS"
[[ "$AHEAD" =~ ^[0-9]+$ && "$BEHIND" =~ ^[0-9]+$ ]] \
  || fail "Git returned an invalid ahead/behind count."

if [[ "$AHEAD" == "0" && "$BEHIND" == "0" ]]; then
  log "No synchronization needed; local and remote HEADs are equal."
  exit 0
fi

if [[ "$AHEAD" != "0" && "$BEHIND" == "0" ]]; then
  log "Codespace is ahead of origin/main; no push was attempted."
  exit 0
fi

if [[ "$AHEAD" != "0" && "$BEHIND" != "0" ]]; then
  fail "Local and remote histories have diverged; no pull was attempted."
fi

WORKTREE_STATUS="$(worktree_status)" || fail "Could not recheck Git worktree state."
if [[ -n "$WORKTREE_STATUS" ]]; then
  fail "Local changes appeared before pull; no pull was attempted."
fi

log "GitHub is ahead by $BEHIND commit(s); attempting fast-forward pull."
if ! git pull --ff-only --no-rebase origin main >/dev/null 2>&1; then
  fail "Fast-forward pull failed; no reset, stash, rebase, or push was attempted."
fi

LOCAL_AFTER="$(git rev-parse HEAD)" || fail "Could not resolve local HEAD after pull."
REMOTE_AFTER="$(git rev-parse FETCH_HEAD)" || fail "Could not resolve fetched origin/main after pull."
log "Local HEAD after pull: $LOCAL_AFTER"
log "Remote HEAD after pull: $REMOTE_AFTER"

[[ "$LOCAL_AFTER" == "$REMOTE_AFTER" ]] \
  || fail "Local HEAD does not match the fetched origin/main after fast-forward pull."
WORKTREE_STATUS="$(worktree_status)" || fail "Could not verify Git worktree state after pull."
[[ -z "$WORKTREE_STATUS" ]] \
  || fail "Local worktree changed during pull; inspect before retrying."

log "SUCCESS: Codespace main now matches origin/main at $LOCAL_AFTER."
