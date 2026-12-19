#!/usr/bin/env bash
set -euo pipefail
sql_prefix="set role authenticated; set request.jwt.claim.sub='20000000-0000-4000-8000-000000000001';"
insert_for() {
  printf "%s" "insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo) values ('40000000-0000-4000-8000-00000000000$1',null,'disbursement','40000000-0000-4000-8000-000000000001','2026-12-04',300000,'Beneficiary','unassigned-race-$1','Concurrent payout');"
}
psql -v ON_ERROR_STOP=1 -c "begin; $sql_prefix $(insert_for 5) select pg_sleep(1); commit;" >/tmp/unassigned-race-a.log 2>&1 &
a=$!
sleep 0.25
set +e
psql -v ON_ERROR_STOP=1 -c "begin; $sql_prefix $(insert_for 6) commit;" >/tmp/unassigned-race-b.log 2>&1
b_status=$?
wait "$a"; a_status=$?
set -e
if [[ "$a_status" == 0 && "$b_status" == 0 ]] || [[ "$a_status" != 0 && "$b_status" != 0 ]]; then cat /tmp/unassigned-race-{a,b}.log; exit 1; fi
test "$(psql -At -c "select remaining_cents from public.mio_held_fund_entries where id='40000000-0000-4000-8000-000000000001'")" = "100000"
test "$(psql -At -c "select count(*) from public.mio_held_fund_entries where reference like 'unassigned-race-%'")" = "1"
echo 'Concurrent unassigned held-disbursement safety passed.'
