insert into cron.job values
 (1,'finalize-extra-sessions', E'\r\n  select net.http_post(\r\n    url := ''https://x/functions/v1/finalize-extra-sessions'',\r\n    headers := jsonb_build_object(\r\n      ''Authorization'', ''Bearer eyJabc.def.ghi'',\r\n      ''Content-Type'', ''application/json''\r\n    ),\r\n    body := ''{}''::jsonb\r\n  );'),
 (9,'low-balance-reminders', E'\n  select net.http_post(\n    url := ''https://x/functions/v1/low-balance-reminders'',\n    headers := jsonb_build_object(''Authorization'', ''Bearer eyJabc.def.ghi'', ''Content-Type'', ''application/json''),\n    body := ''{}''::jsonb\n  );\n'),
 (7,'cleanup-cron-logs','delete from cron.job_run_details');
