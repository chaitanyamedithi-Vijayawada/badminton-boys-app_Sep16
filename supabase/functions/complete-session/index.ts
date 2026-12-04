// Retired: replaced by finalize-regular-sessions (it wrote to the old
// wallets / session_deductions tables, which no longer exist, and had no
// club). Safe to delete from the dashboard.
Deno.serve(() => new Response(JSON.stringify({ error: "retired" }), { status: 410, headers: { "Content-Type": "application/json" } }));
