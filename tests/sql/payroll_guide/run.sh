#!/usr/bin/env bash
# Runs the payroll Formula Guide SQL checks against a throwaway local PostgreSQL.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
MIG="${PAYROLL_MIGRATION:-$(ls "$ROOT"/drizzle/migrations/*_payroll_formula_guide.sql | tail -1)}"
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE PGOPTIONS
export PGPORT=54330
DIR="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
trap '"${AS[@]}" pg_ctl -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT
AS=()
if [ "$(id -u)" = "0" ]; then chmod 777 "$WORK"; AS=(setpriv --reuid=nobody --regid="$(id -gn nobody)" --clear-groups env HOME="$WORK"); fi
"${AS[@]}" initdb -D "$WORK/data" -U postgres --auth=trust >/dev/null
"${AS[@]}" pg_ctl -D "$WORK/data" -l "$WORK/pg.log" -o "-k $WORK -c listen_addresses='' -c timezone=UTC" -w start >/dev/null
P=(psql -X -q -v ON_ERROR_STOP=1 -h "$WORK" -U postgres -d postgres)
"${P[@]}" -f "$DIR/stubs.sql"
sed 's/--> statement-breakpoint//' "$MIG" | "${P[@]}" -f -
"${P[@]}" -o /dev/null -f "$DIR/test.sql"
echo "payroll formula guide: all SQL checks passed"
