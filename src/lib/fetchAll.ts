// Supabase (PostgREST) returns at most 1,000 rows per request and drops the
// rest without an error. Any read that can grow past that must page.

export const PAGE_SIZE = 1000;

type PageResult<T> = PromiseLike<{ data: T[] | null; error: unknown }>;

/**
 * Read every row by asking for one page at a time. `page(from, to)` must build
 * the query with a stable `.order(...)` (ending on a unique column) and
 * `.range(from, to)`, so pages don't overlap or skip rows.
 */
export async function fetchAllRows<T>(
  page: (from: number, to: number) => PageResult<T>,
  pageSize = PAGE_SIZE,
): Promise<{ data: T[]; error: unknown }> {
  const out: T[] = [];
  // Advance by what actually came back, and stop on an empty page, so this
  // still reads everything if the server's row cap is lower than pageSize.
  for (let from = 0; ; ) {
    const { data, error } = await page(from, from + pageSize - 1);
    if (error) return { data: out, error };
    const rows = data ?? [];
    if (rows.length === 0) return { data: out, error: null };
    out.push(...rows);
    from += rows.length;
  }
}
