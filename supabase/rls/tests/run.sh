#!/bin/bash
# usage: run.sh — builds fresh DB and runs all phases
set -e
T=$(dirname "$0"); P="psql -v ON_ERROR_STOP=1 -q -d postgres"   # connection from PGHOST/PGPORT/PGUSER
R=$T/../..
$P -c 'drop database if exists cc' -c 'create database cc'
P="psql -v ON_ERROR_STOP=1 -q -d cc"
$P -f $T/00_platform.sql -f $T/01_schema.sql -f $T/02_prod_policies.sql -f $T/03_seed.sql -f $T/03b_rsvp_seed.sql -f $T/cron_seed.sql -f $T/04_harness.sql -f $T/05_cases.sql
run_phase() { $P -c "do \$\$ declare c record; begin for c in select * from public._cases order by n loop call public._t('$1', c.n||' '||c.label, c.who, c.$2, c.q); end loop; end \$\$;"; }
# is_cron_secret doesn't exist before phase A: make case 44 meaningful anyway
run_phase now e_now
$P -f $R/migrations/20261130000000_rls_phase_a_player_rules.sql -f $R/migrations/20261130000100_cron_secret.sql -f $R/migrations/20261201000000_manage_admins.sql -f $R/migrations/20261205000000_pin_reset.sql -f $R/migrations/20261205000100_lock_player_email.sql -f $R/migrations/20261206000000_admin_faceid_unlock.sql
$P -f $R/migrations/20261130000000_rls_phase_a_player_rules.sql   # re-runnable
run_phase A e_a
$P -f $R/rls/phase_b_switch.sql
run_phase B e_b
$P -f $R/migrations/20261212000000_clubs.sql -f $R/migrations/20261212000000_clubs.sql   # re-runnable
run_phase clubs e_b
$P -f $T/06_clubs.sql
$P -f $R/migrations/20261213000000_club_rules.sql -f $R/migrations/20261213000000_club_rules.sql   # re-runnable
run_phase club_rules e_b
$P -f $T/07_club_isolation.sql
$P -f $R/migrations/20261214000000_player_ids.sql -f $R/migrations/20261214000000_player_ids.sql   # re-runnable
run_phase player_ids e_b
PGOPTIONS='-c cc.phase=xclub_ids' $P -f $T/07_club_isolation.sql
$P -f $R/migrations/20261215000000_private_money_emails.sql -f $R/migrations/20261215000000_private_money_emails.sql   # re-runnable
# Step 3d on purpose: admins read emails through club_player_emails(), not the table.
$P -c "alter table public._cases add column if not exists e_private text" -c "update public._cases set e_private = case when n = 41 then 'blocked' else e_b end"
run_phase private e_private
PGOPTIONS='-c cc.phase=xclub_private' $P -f $T/07_club_isolation.sql
$P -f $R/migrations/20261216000000_club_onboarding.sql -f $R/migrations/20261216000000_club_onboarding.sql   # re-runnable
run_phase onboarding e_private
$P -f $T/08_onboarding.sql
$P -f $R/migrations/20261217000000_accounts.sql -f $R/migrations/20261217000000_accounts.sql   # re-runnable
$P -f $R/migrations/20261217100000_create_group_unlock_fix.sql
# Step 4b on purpose: anon reads names through login_names(club), not the table.
$P -c "alter table public._cases add column if not exists e_accounts text" -c "update public._cases set e_accounts = case when n in (3, 55) then 'blocked' else e_private end"
run_phase accounts e_accounts
$P -f $T/09_accounts.sql
$P -f $R/migrations/20261218000000_server_rsvp_and_payment_rules.sql -f $R/migrations/20261218000000_server_rsvp_and_payment_rules.sql   # re-runnable
$P -f $R/migrations/20261222000000_canada_time_zones.sql -f $R/migrations/20261222000000_canada_time_zones.sql   # re-runnable
run_phase server_rules e_accounts
$P -f $T/10_rsvp_window.sql
$P -f $R/rls/server_rules_undo.sql
$P -f $R/rls/accounts_undo.sql
run_phase accounts_undo e_private
$P -f $R/rls/onboarding_undo.sql
run_phase onboarding_undo e_private
$P -f $R/rls/private_undo.sql
run_phase private_undo e_b
$P -f $R/rls/player_ids_undo.sql
run_phase player_ids_undo e_b
$P -f $R/rls/club_rules_undo.sql
run_phase club_rules_undo e_b
$P -f $R/rls/clubs_undo.sql
run_phase clubs_undo e_b
$P -f $R/rls/phase_b_undo.sql
run_phase undo e_a
$P -c "select phase, count(*) filter (where pass) as pass, count(*) filter (where not pass) as fail from public._results group by phase order by min(ctid)" -c "select phase, label, who, expect, got from public._results where not pass"
$P -tAc "select jobname, command like '%x-cron-secret%' as has_secret, command like '%Bearer eyJabc.def.ghi%' as kept_auth from cron.job order by jobid"
$P -tAc "select (select count(*) from vault.secrets where name='cron_secret'), public.is_cron_secret((select decrypted_secret from vault.decrypted_secrets where name='cron_secret')), public.is_cron_secret('wrong'), public.is_cron_secret('')"
