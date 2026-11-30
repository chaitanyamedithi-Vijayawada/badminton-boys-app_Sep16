/*
  # Knockout points per stage

  Groups + knockout tournaments can now play each knockout stage
  (quarterfinals, semifinals, final, 3rd place) to 15 or 21 points.
  Stored as one JSON value per tournament, for example
    {"quarter": 21, "semi": 15, "final": 21, "third": 15}

  Adds one nullable column and changes NO data. Existing tournaments keep
  null, which the app reads as "21 everywhere", exactly as before. The app
  only writes this column when a stage is set to 15.

  Undo: alter table public.tournaments drop column if exists knockout_points;
*/

alter table public.tournaments
  add column if not exists knockout_points jsonb;

comment on column public.tournaments.knockout_points is
  'Points per knockout game by stage: {"quarter","semi","final","third"} each 15 or 21. Null = 21.';
