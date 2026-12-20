#!/usr/bin/env bash
set -euo pipefail
# Starting fixture remaining is 2,000,000 cents; two 1,500,000-cent payouts
# must permit exactly one commit, with 500,000 cents remaining.
sql_prefix="set role authenticated; set request.jwt.claim.sub='20000000-0000-4000-8000-000000000001';"
insert_for() {
  printf "%s" "insert into public.mio_held_fund_entries(id,matter_id,kind,deposit_id,transaction_date,amount_cents,payer_payee,reference,memo) values ('30000000-0000-4000-8000-00000000000$1','10000000-0000-4000-8000-000000000001','disbursement','30000000-0000-4000-8000-000000000001','2026-12-04',1500000,'Client','race-$1','Concurrent payout');"
}
psql -v ON_ERROR_STOP=1 -c "begin; $sql_prefix $(insert_for 5) select pg_sleep(1); commit;" >/tmp/held-race-a.log 2>&1 &
a=$!
sleep 0.25
set +e
psql -v ON_ERROR_STOP=1 -c "begin; $sql_prefix $(insert_for 6) commit;" >/tmp/held-race-b.log 2>&1
b_status=$?
wait "$a"; a_status=$?
set -e
if [[ "$a_status" == 0 && "$b_status" == 0 ]] || [[ "$a_status" != 0 && "$b_status" != 0 ]]; then cat /tmp/held-race-{a,b}.log; exit 1; fi
test "$(psql -At -c "select remaining_cents from public.mio_held_fund_entries where id='30000000-0000-4000-8000-000000000001'")" = "500000"
test "$(psql -At -c "select count(*) from public.mio_held_fund_entries where reference like 'race-%'")" = "1"
echo 'Concurrent held-disbursement safety passed.'
