#!/usr/bin/env bash
set -euo pipefail

TARGET_MIGRATION="20261119000100_add_match_participant_locale"
MIGRATIONS_DIR="prisma/migrations"
FIXTURE_DIR="tools/fixtures"
TMP_DIR="$(mktemp -d)"
RUN_SUFFIX="${GITHUB_RUN_ID:-local}_${GITHUB_RUN_ATTEMPT:-1}"
RUN_SUFFIX="$(printf '%s' "$RUN_SUFFIX" | tr -cd '[:alnum:]_')"
DB_NAME="nexira_locale_upgrade_${RUN_SUFFIX}"

export PGHOST="${PGHOST:-localhost}"
export PGPORT="${PGPORT:-5432}"
export PGUSER="${PGUSER:-postgres}"
export PGPASSWORD="${PGPASSWORD:-postgres}"

cleanup() {
  dropdb --if-exists --host="$PGHOST" --port="$PGPORT" --username="$PGUSER" "$DB_NAME" >/dev/null 2>&1 || true
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

if ! command -v createdb >/dev/null 2>&1 || ! command -v psql >/dev/null 2>&1; then
  echo "PostgreSQL client tools (createdb, psql) are required." >&2
  exit 1
fi

createdb --host="$PGHOST" --port="$PGPORT" --username="$PGUSER" "$DB_NAME"

mkdir -p "$TMP_DIR/migrations"
cp prisma/schema.prisma "$TMP_DIR/schema.prisma"
cp "$MIGRATIONS_DIR/migration_lock.toml" "$TMP_DIR/migrations/migration_lock.toml"

while IFS= read -r migration_dir; do
  migration_name="$(basename "$migration_dir")"
  if [[ "$migration_name" < "$TARGET_MIGRATION" ]]; then
    cp -R "$migration_dir" "$TMP_DIR/migrations/"
  fi
done < <(find "$MIGRATIONS_DIR" -mindepth 1 -maxdepth 1 -type d | sort)

if [[ ! -d "$TMP_DIR/migrations/$TARGET_MIGRATION" ]]; then
  echo "Target migration predecessor set is incomplete: $TARGET_MIGRATION" >&2
  exit 1
fi

export DATABASE_URL="postgresql://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/$DB_NAME?schema=public"
npx prisma migrate deploy --schema "$TMP_DIR/schema.prisma"

psql --host="$PGHOST" --port="$PGPORT" --username="$PGUSER" --dbname="$DB_NAME" \
  --set=ON_ERROR_STOP=1 --file="$FIXTURE_DIR/locale-migration-upgrade-seed.sql"

psql --host="$PGHOST" --port="$PGPORT" --username="$PGUSER" --dbname="$DB_NAME" \
  --set=ON_ERROR_STOP=1 --file="$MIGRATIONS_DIR/$TARGET_MIGRATION/migration.sql"

psql --host="$PGHOST" --port="$PGPORT" --username="$PGUSER" --dbname="$DB_NAME" \
  --set=ON_ERROR_STOP=1 --file="$FIXTURE_DIR/locale-migration-upgrade-assert.sql"

echo "Populated-database upgrade test passed: $TARGET_MIGRATION"
