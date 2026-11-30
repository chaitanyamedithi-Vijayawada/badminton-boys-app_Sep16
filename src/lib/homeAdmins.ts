// Which admins appear on the Home screen. Admins can hide themselves (or
// others) from the Home display without losing admin rights; the hidden names
// are kept in settings.admins_hidden_on_home as a JSON array.
export const HIDDEN_ADMINS_KEY = 'admins_hidden_on_home';

export function hiddenAdmins(settings: Record<string, string | undefined>): string[] {
  try {
    const v = JSON.parse(settings[HIDDEN_ADMINS_KEY] || '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function homeAdmins(adminNames: string[], settings: Record<string, string | undefined>): string[] {
  const hidden = new Set(hiddenAdmins(settings));
  return adminNames.filter(n => !hidden.has(n));
}
