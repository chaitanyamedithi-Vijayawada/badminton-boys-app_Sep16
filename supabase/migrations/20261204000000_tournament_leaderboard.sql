/*
  # Yearly tournament leaderboard

  The Cup tab ranks players by points earned in each calendar year's
  tournaments, worked out in the app from the Winners board rows.
  Adds two small nullable columns and changes NO data:
    participants  every player who took part (for the "played" point)
    format        'singles' or 'doubles'
  Older rows keep null: the app counts their podium players as having
  played and guesses the format from the number of champions.

  Point values live in settings.tournament_points (JSON, optional):
    {"champion":10,"runnerUp":7,"third":5,"played":1}

  Winner photos are retired; the *_photo columns stay for now (all null)
  and can be dropped later.

  Undo:
    alter table public.tournament_winners drop column if exists participants;
    alter table public.tournament_winners drop column if exists format;
*/

alter table public.tournament_winners
  add column if not exists participants text[],
  add column if not exists format text;

alter table public.tournament_winners
  drop constraint if exists tournament_winners_format_check;
alter table public.tournament_winners
  add constraint tournament_winners_format_check
  check (format is null or format in ('singles', 'doubles'));
