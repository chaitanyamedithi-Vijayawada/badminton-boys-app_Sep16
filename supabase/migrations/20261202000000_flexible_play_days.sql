/*
  # Flexible play days

  Admins now choose the club's weekly sessions (Admin → Play days): any
  weekdays, up to 3 sessions on the same weekday. The session key stored in
  the `day` column becomes the weekday name ("saturday", "monday", …) and, for
  a 2nd/3rd session on the same weekday, the weekday plus "-2" / "-3"
  ("saturday-2").

  The `day` columns were limited to 'saturday' / 'wednesday' by CHECK
  constraints. This migration widens that rule. It changes NO data: every
  existing row ('saturday' / 'wednesday') still passes.

  The schedule itself lives in `settings` (play_days, club_timezone), written
  by the app. Until an admin saves it, the original Sat + Wed schedule applies,
  so nothing changes for players when this runs.

  Undo: run the block at the bottom (only valid while no other days are used).
*/

DO $$
DECLARE
  t text;
  c record;
BEGIN
  FOREACH t IN ARRAY ARRAY['rsvps', 'guests', 'attendance', 'completed_sessions', 'waitlist_state', 'session_deductions']
  LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    -- Drop every CHECK constraint on this table that mentions the day column
    -- (named ones like rsvps_day_check, and any made by hand).
    FOR c IN
      SELECT con.conname
      FROM pg_constraint con
      WHERE con.conrelid = ('public.' || t)::regclass
        AND con.contype = 'c'
        AND pg_get_constraintdef(con.oid) ~* '\mday\M'
    LOOP
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', t, c.conname);
    END LOOP;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = t AND column_name = 'day'
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (day ~ %L)',
        t, t || '_day_check',
        '^(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(-[2-9])?$'
      );
    END IF;
  END LOOP;
END $$;

/*
  -- Undo (restores the old Sat/Wed-only rule):
  ALTER TABLE rsvps DROP CONSTRAINT IF EXISTS rsvps_day_check;
  ALTER TABLE guests DROP CONSTRAINT IF EXISTS guests_day_check;
  ALTER TABLE attendance DROP CONSTRAINT IF EXISTS attendance_day_check;
  ALTER TABLE completed_sessions DROP CONSTRAINT IF EXISTS completed_sessions_day_check;
  ALTER TABLE rsvps ADD CONSTRAINT rsvps_day_check CHECK (day IN ('saturday', 'wednesday'));
  ALTER TABLE guests ADD CONSTRAINT guests_day_check CHECK (day IN ('saturday', 'wednesday'));
  ALTER TABLE attendance ADD CONSTRAINT attendance_day_check CHECK (day IN ('saturday', 'wednesday'));
  ALTER TABLE completed_sessions ADD CONSTRAINT completed_sessions_day_check CHECK (day IN ('saturday', 'wednesday'));
*/
