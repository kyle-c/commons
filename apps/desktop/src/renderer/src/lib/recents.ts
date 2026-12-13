/** Recently opened projects (per account) — feeds the titlebar switcher. */
const KEY = "commons.recentProjects";

export interface RecentProject {
  id: string;
  name: string;
}

export function getRecents(userId: string): RecentProject[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(`${KEY}.${userId}`) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((r) => typeof r?.id === "string" && typeof r?.name === "string")
      : [];
  } catch {
    return [];
  }
}

export function pushRecent(userId: string, id: string, name: string): void {
  const next = [{ id, name }, ...getRecents(userId).filter((r) => r.id !== id)].slice(0, 6);
  try {
    localStorage.setItem(`${KEY}.${userId}`, JSON.stringify(next));
  } catch {
    /* Recents are optional. */
  }
}
