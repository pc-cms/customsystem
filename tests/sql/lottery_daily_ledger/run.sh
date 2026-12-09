#!/usr/bin/env bash
# Runs the lottery ledger SQL checks against a throwaway local PostgreSQL.
set -euo pipefail
ROOT="${LOTTERY_ROOT:-$(cd "$(dirname "$0")/../../.." && pwd)}"
unset PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE PGSSLMODE PGOPTIONS
export PGPORT=54329
DIR="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
trap '"${AS[@]}" pg_ctl -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT
# PostgreSQL refuses to run as root: drop to an unprivileged user when needed.
AS=()
if [ "$(id -u)" = "0" ]; then chmod 777 "$WORK"; AS=(setpriv --reuid=nobody --regid="$(id -gn nobody)" --clear-groups env HOME="$WORK"); fi
"${AS[@]}" initdb -D "$WORK/data" -U postgres --auth=trust >/dev/null
"${AS[@]}" pg_ctl -D "$WORK/data" -l "$WORK/pg.log" -o "-k $WORK -c listen_addresses='' -c timezone=UTC" -w start >/dev/null
P=(psql -X -q -v ON_ERROR_STOP=1 -h "$WORK" -U postgres -d postgres)
"${P[@]}" -f "$DIR/stubs.sql"
for m in 0050_lottery_report_rules_and_slot_lottery 0051_lottery_report_validation ${LOTTERY_MIGRATION:-0052_lottery_daily_ledger} 0053_lottery_ledger_scheduler 0054_lottery_exact_fingerprint_bigint 0059_slot_lottery_open_week_recalc; do
  f="$ROOT/drizzle/migrations/$m.sql"; [ -f "$f" ] || f="$m"
  sed 's/--> statement-breakpoint//' "$f" | "${P[@]}" -f -
done
"${P[@]}" -o /dev/null -f "$DIR/test.sql"
# Two workers race on the same waiting day: exactly one set of records.
"${P[@]}" -c "SELECT public.lottery_process_pending()" >/dev/null &
"${P[@]}" -c "SELECT public.lottery_process_pending()" >/dev/null &
"${P[@]}" -c "SELECT lottery_private.queue_day('00000000-0000-0000-0000-00000000000b', t.d(-1))" >/dev/null &
wait
"${P[@]}" -c "SELECT t.ok((SELECT count(*) = 1 AND max(tickets) = 3 FROM public.lottery_daily_entries WHERE casino_id = '00000000-0000-0000-0000-00000000000b' AND kind = 'slot'), 'concurrent workers freeze the day exactly once (9 000 000 => 3)')" -o /dev/null
"${P[@]}" -c "SELECT t.ok((SELECT count(*) = 2 AND bool_and(status = 'frozen') FROM public.lottery_daily_runs WHERE casino_id = '00000000-0000-0000-0000-00000000000b'), 'one frozen record per kind and day')" -o /dev/null
"${P[@]}" -o /dev/null -f "$DIR/test_precision_bigint.sql"

# A separate database verifies upgrading already-frozen 0052/0053 records.
# The original fingerprint and immutable records must survive unchanged, with
# no false source-change flag caused just by the canonical hash format.
"${P[@]}" -c 'CREATE DATABASE lottery_upgrade'
U=(psql -X -q -v ON_ERROR_STOP=1 -h "$WORK" -U postgres -d lottery_upgrade)
"${U[@]}" -f "$DIR/stubs.sql"
for m in 0050_lottery_report_rules_and_slot_lottery 0051_lottery_report_validation 0052_lottery_daily_ledger 0053_lottery_ledger_scheduler; do
  "${U[@]}" -f "$ROOT/drizzle/migrations/$m.sql"
done
"${U[@]}" -o /dev/null -f "$DIR/test_upgrade_before.sql"
"${U[@]}" -f "$ROOT/drizzle/migrations/0054_lottery_exact_fingerprint_bigint.sql"
"${U[@]}" -o /dev/null -f "$DIR/test_upgrade_after.sql"
# Applying the open-week change on top of recorded days changes none of them.
"${U[@]}" -f "$ROOT/drizzle/migrations/0059_slot_lottery_open_week_recalc.sql"
"${U[@]}" -o /dev/null -f "$DIR/test_upgrade_after_0059.sql"

# A separate database with fixed dates: recalculating a Slot week that is not closed.
"${P[@]}" -c 'CREATE DATABASE lottery_recalc'
R=(psql -X -q -v ON_ERROR_STOP=1 -h "$WORK" -U postgres -d lottery_recalc)
"${R[@]}" -f "$DIR/stubs.sql"
for m in 0050_lottery_report_rules_and_slot_lottery 0051_lottery_report_validation 0052_lottery_daily_ledger 0053_lottery_ledger_scheduler 0054_lottery_exact_fingerprint_bigint 0059_slot_lottery_open_week_recalc; do
  "${R[@]}" -f "$ROOT/drizzle/migrations/$m.sql"
done
"${R[@]}" -o /dev/null -f "$DIR/test_open_week_recalc.sql"
echo "lottery daily ledger: all SQL checks passed"
