// Running server work per club. clubScope.ts (copied word for word from
// src/lib/clubScope.ts) keeps queries inside one club; this file lists the
// clubs and hands out a club-scoped client.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { scopeBuilder } from "./clubScope.ts";
import { admin, getCaller } from "./security.ts";

/** A client whose .from() stays inside one club (null = no clubs yet: unchanged). */
export type ClubClient = Pick<SupabaseClient, "rpc" | "functions" | "storage" | "auth"> & {
  from: SupabaseClient["from"];
  clubId: string | null;
};

export function clubClient(client: SupabaseClient, clubId: string | null): ClubClient {
  return {
    clubId,
    from: ((table: string) => scopeBuilder(client.from(table) as any, table, clubId)) as SupabaseClient["from"],
    rpc: client.rpc.bind(client) as SupabaseClient["rpc"],
    functions: client.functions,
    storage: client.storage,
    auth: client.auth,
  };
}

/**
 * Every club, for scheduled jobs. Before the clubs migration there's no
 * clubs table: answer [null] so the job runs once, unscoped, as before.
 */
export async function listClubIds(client: SupabaseClient): Promise<(string | null)[]> {
  const { data, error } = await client.from("clubs").select("id").order("created_at");
  if (error) return [null];
  return (data ?? []).map((r: { id: string }) => r.id);
}

/**
 * The club a function call is for, checked against the caller's own clubs.
 * `requested` comes from the request body; a caller in one club may omit it.
 * Returns undefined when the caller isn't a member of the requested club.
 */
export async function callerClubId(
  client: SupabaseClient, userId: string, requested: unknown,
): Promise<string | null | undefined> {
  const { data, error } = await client.from("player_auth").select("club_id").eq("user_id", userId);
  if (error) return null; // no clubs yet
  const clubs = (data ?? []).map((r: { club_id: string }) => r.club_id);
  if (typeof requested === "string" && requested) return clubs.includes(requested) ? requested : undefined;
  return clubs.length === 1 ? clubs[0] : undefined;
}

/**
 * Clubs a trusted call may act on: every club for cron jobs and other
 * functions, only their own club for an unlocked admin pressing a button.
 */
export async function clubIdsFor(req: Request): Promise<(string | null)[]> {
  const caller = await getCaller(req);
  if (caller.kind === "player") return [caller.clubId];
  return listClubIds(admin);
}
