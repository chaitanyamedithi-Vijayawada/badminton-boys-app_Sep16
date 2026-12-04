// Club calls for invites and new clubs (database rules in
// 20261216000000_club_onboarding.sql). Pure helpers live in invite.ts.
import { supabase } from './supabase';
import { getClubId, setClubId } from './clubScope';
import { inviteError, savePendingInvite } from './invite';

export type InvitePreview = { club_id: string; name: string; players: number; is_full: boolean };

export async function previewInvite(code: string): Promise<InvitePreview | null> {
  const { data, error } = await supabase.rpc('club_by_invite', { p_code: code });
  if (error || !Array.isArray(data) || !data.length) return null;
  return data[0] as InvitePreview;
}

async function switchTo(clubId: string) {
  setClubId(clubId);
  window.location.reload();
}

export async function joinClub(code: string, yourName: string): Promise<string | null> {
  const { data, error } = await supabase.rpc('join_club', { p_code: code, p_your_name: yourName });
  if (error) return inviteError(error.message);
  savePendingInvite(null);
  await switchTo(data as string);
  return null;
}

export async function createClub(name: string, yourName: string): Promise<string | null> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { data, error } = await supabase.rpc('create_club', { p_name: name, p_your_name: yourName, p_time_zone: tz });
  if (error) return inviteError(error.message);
  await switchTo(data as string);
  return null;
}

/** The current club's invite code (members only), or null. */
export async function currentInviteCode(): Promise<string | null> {
  const club = getClubId();
  if (!club) return null;
  const { data, error } = await supabase.rpc('club_invite', { p_club: club });
  return error ? null : (data as string | null);
}

export async function replaceInviteCode(): Promise<string | null> {
  const club = getClubId();
  if (!club) return null;
  const { data, error } = await supabase.rpc('new_invite_code', { p_club: club });
  return error ? null : (data as string);
}


/** Names of the clubs this login is in (members can read their clubs' names). */
export async function myClubNames(ids: string[]): Promise<Record<string, string>> {
  if (!ids.length) return {};
  const { data } = await supabase.from('clubs').select('id, name').in('id', ids);
  return Object.fromEntries((data ?? []).map((c: { id: string; name: string }) => [c.id, c.name]));
}

/** Show another of your clubs. */
export function switchClub(clubId: string) {
  if (clubId === getClubId()) return;
  setClubId(clubId);
  window.location.reload();
}
