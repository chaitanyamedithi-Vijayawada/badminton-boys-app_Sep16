# Table-rule tests

Runs 69 checks (logged out, a player, an unlocked admin, an admin whose unlock
expired) against a throwaway local Postgres that mirrors the production schema
and today's rules, through four states: today, after phase A, after phase B,
and after the phase B undo.

```bash
PGHOST=localhost PGUSER=postgres supabase/rls/tests/run.sh
```

It drops and recreates a database named `cc` on that server. Never point it at
production.
