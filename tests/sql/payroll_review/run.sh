#!/usr/bin/env bash
# Throwaway local PostgreSQL only. Never takes a live database URL.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE PGOPTIONS
export PGPORT=54339
WORK="$(mktemp -d)"
AS=()
if [ "$(id -u)" = "0" ]; then chmod 777 "$WORK"; AS=(setpriv --reuid=nobody --regid="$(id -gn nobody)" --clear-groups env HOME="$WORK"); fi
trap '"${AS[@]}" pg_ctl -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT
"${AS[@]}" initdb -D "$WORK/data" -U postgres --auth=trust >/dev/null
"${AS[@]}" pg_ctl -D "$WORK/data" -l "$WORK/pg.log" -o "-k $WORK -c listen_addresses='' -c timezone=UTC" -w start >/dev/null
P=(psql -X -q -v ON_ERROR_STOP=1 -h "$WORK" -U postgres -d postgres)
for file in tests/sql/payroll_guide/stubs.sql tests/sql/payroll_review/setup.sql drizzle/migrations/0058_payroll_formula_guide.sql drizzle/migrations/0101_payroll_review.sql tests/sql/payroll_review/test.sql tests/sql/payroll_review/departments-attendance.sql tests/sql/payroll_review/overnight-acceptance.sql; do
 "${P[@]}" -f "$ROOT/$file" -o /dev/null
done
echo "Payroll review: synthetic SQL checks passed"
