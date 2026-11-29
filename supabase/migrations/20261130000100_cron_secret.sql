-- A shared secret for the scheduled jobs, so only pg_cron (and admins) can
-- trigger finalize / reminder / email functions. Today they're called with
-- the public anon key, which anyone has.
--
-- The secret is generated here and kept in Supabase Vault; nobody needs to
-- copy it. Cron jobs read it from Vault and send it as `x-cron-secret`; the
-- functions check it with is_cron_secret() (service role only).
-- Safe to apply before the functions are updated: the extra header is ignored.

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_secret',
      'Sent by pg_cron jobs as x-cron-secret');
  end if;
end $$;

create or replace function public.is_cron_secret(s text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(s <> '' and s = (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'), false)
$$;
revoke all on function public.is_cron_secret(text) from public, anon, authenticated;
grant execute on function public.is_cron_secret(text) to service_role;

-- Re-point each job at the same function, adding the secret header. The
-- existing Authorization header is kept (some functions still verify a JWT).
do $$
declare j record; auth_header text;
begin
  for j in
    select jobid, jobname, command from cron.job
    where jobname in ('finalize-extra-sessions', 'session-reminders', 'send-session-emails',
                      'waitlist-notify', 'finalize-regular-sessions', 'low-balance-reminders')
  loop
    auth_header := substring(j.command from '''Authorization''\s*,\s*''(Bearer [^'']+)''');
    if auth_header is null then
      raise exception 'cron job % has no Authorization header to keep', j.jobname;
    end if;
    perform cron.alter_job(j.jobid, command := format($cmd$
  select net.http_post(
    url := %L,
    headers := jsonb_build_object(
      'Authorization', %L,
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    body := '{}'::jsonb
  );
$cmd$, 'https://xiewyjefyuwumnznbftr.supabase.co/functions/v1/' || j.jobname, auth_header));
  end loop;
end $$;
