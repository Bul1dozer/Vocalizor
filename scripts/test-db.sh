#!/usr/bin/env bash
# Runs the database security tests against a THROWAWAY local PostgreSQL database.
# It must never be pointed at Supabase or any shared database (it refuses non-local servers and pre-existing
# anon/authenticated/service_role/authenticator roles; see the guards below). Requires psql, a reachable local PostgreSQL (>= 15) with the pgTAP
# extension installed, and a role allowed to create databases/roles/extensions (PGHOST/PGUSER/PGPASSWORD).
#
#   scripts/test-db.sh              apply the migration, then run supabase/tests/hardened/*.test.sql
#   scripts/test-db.sh --baseline   skip the migration and run supabase/tests/baseline/*.test.sql, which
#                                   PROVE the original weaknesses exist (a passing test = a confirmed hole)
#   scripts/test-db.sh --upgrade    seed the OLD schema with data, migrate, and check nothing was lost
#   scripts/test-db.sh --rollback   migrate, roll back, and check the rollback leaves a working schema
#   scripts/test-db.sh --all        run every mode above in turn
set -uo pipefail
cd "$(dirname "$0")/.."
MODE="${1:-hardened}"
if [ "$MODE" = "--all" ]; then
  rc=0; for m in --baseline --upgrade --rollback hardened; do echo "=== $m"; "$0" "$m" || rc=1; done; exit $rc
fi
DB="vocalizor_sectest_$$"
PSQL=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
fail=0

ROLES="'anon','authenticated','service_role','authenticator'"

# ---- Safety guards: this script creates and later DROPS cluster-wide roles, so it must only ever run
# ---- against a disposable local PostgreSQL. It refuses anything else instead of "cleaning up".
ADDR=$(psql -X -At -d postgres -c "select coalesce(host(inet_server_addr()), 'local')" 2>/dev/null) \
  || { echo "REFUSING: cannot connect to PostgreSQL (check PGHOST/PGUSER/PGPASSWORD)." >&2; exit 2; }
case "$ADDR" in
  local|127.0.0.1|::1) ;;
  *) if [ "${VOCALIZOR_TEST_ALLOW_REMOTE:-}" != "1" ]; then
       echo "REFUSING: the server is not local (address $ADDR). This script creates and drops roles and databases." >&2
       echo "Never point it at Supabase or any shared database. For a disposable CI database only, set VOCALIZOR_TEST_ALLOW_REMOTE=1." >&2
       exit 2
     fi ;;
esac
EXISTING=$(psql -X -At -d postgres -c "select coalesce(string_agg(rolname, ', '), '') from pg_roles where rolname in ($ROLES)")
if [ -n "$EXISTING" ] && [ "${VOCALIZOR_TEST_RESET_ROLES:-}" != "1" ]; then
  echo "REFUSING: role(s) already exist on this server: $EXISTING" >&2
  echo "They may belong to a real Supabase or shared database, and this script would drop them. Nothing was changed." >&2
  echo "If this is a disposable local server (e.g. leftovers from an interrupted run), re-run with VOCALIZOR_TEST_RESET_ROLES=1." >&2
  exit 2
fi
for r in anon authenticated service_role authenticator; do psql -X -q -d postgres -c "drop role if exists $r" >/dev/null 2>&1 || true; done
psql -X -q -v ON_ERROR_STOP=1 -d postgres -c "create database $DB" || exit 2
cleanup() {
  psql -X -q -d postgres -c "drop database if exists $DB with (force)" >/dev/null 2>&1
  for r in anon authenticated service_role authenticator; do psql -X -q -d postgres -c "drop role if exists $r" >/dev/null 2>&1; done
}
trap cleanup EXIT

for f in supabase/tests/support/*.sql; do "${PSQL[@]}" -f "$f" >/dev/null || { echo "support file failed: $f"; exit 2; }; done

case "$MODE" in
  --baseline) DIR=supabase/tests/baseline ;;
  --upgrade)
    "${PSQL[@]}" -c "select tests.seed()" >/dev/null || { echo "seeding the old schema failed"; exit 2; }   # committed: existing production-like data
    "${PSQL[@]}" -f supabase/migrations/20261017120000_security_hardening.sql >/dev/null || { echo "migration failed on a populated database"; exit 2; }
    DIR=supabase/tests/upgrade ;;
  --rollback)
    "${PSQL[@]}" -f supabase/migrations/20261017120000_security_hardening.sql >/dev/null || { echo "migration failed"; exit 2; }
    "${PSQL[@]}" -f supabase/rollback/20261017120000_security_hardening_down.sql >/dev/null || { echo "rollback failed"; exit 2; }
    DIR=supabase/tests/rollback ;;
  *)
    "${PSQL[@]}" -f supabase/migrations/20261017120000_security_hardening.sql >/dev/null || { echo "migration failed"; exit 2; }
    # Applying twice must be harmless (idempotent).
    "${PSQL[@]}" -f supabase/migrations/20261017120000_security_hardening.sql >/dev/null || { echo "migration is not re-runnable"; exit 2; }
    DIR=supabase/tests/hardened ;;
esac

total_ok=0; total_not_ok=0; files_failed=0
for f in "$DIR"/*.test.sql; do
  out=$(psql -X -At -v ON_ERROR_STOP=1 -d "$DB" -f "$f" 2>&1); status=$?
  ok=$(grep -c '^ok ' <<<"$out"); nok=$(grep -c '^not ok ' <<<"$out")
  total_ok=$((total_ok+ok)); total_not_ok=$((total_not_ok+nok))
  if [ $status -ne 0 ] || [ "$nok" -ne 0 ] || grep -q '^# Looks like' <<<"$out"; then
    fail=1; files_failed=$((files_failed+1)); echo "FAIL $f  (ok=$ok not_ok=$nok exit=$status)"; grep -E '^not ok|^#|ERROR|FATAL' <<<"$out" | head -30
  else
    echo "pass $f  ($ok assertions)"
  fi
done
echo "---- $MODE: $total_ok assertions passed, $total_not_ok failed, $files_failed file(s) failed or crashed"
exit $fail
