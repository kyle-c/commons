/**
 * Open-project tabs (Figma-style): navigation state only. The active tab
 * mounts; background tabs are just entries, so no extra subscriptions,
 * heartbeats, or iframes ride along. Persisted per signed-in user on this device.
 */
export interface ProjectTab {
  id: string;
  name: string;
}

const KEY = "commons.openTabs";

export function loadTabs(userId: string): { tabs: ProjectTab[]; active: string } {
  try {
    const parsed = JSON.parse(localStorage.getItem(`${KEY}.${userId}`) ?? "");
    const tabs = Array.isArray(parsed?.tabs)
      ? parsed.tabs.filter(
          (t: ProjectTab) => typeof t?.id === "string" && t.id && t.id !== "home" && typeof t.name === "string"
        )
      : [];
    const active =
      parsed?.active === "home" || tabs.some((t: ProjectTab) => t.id === parsed?.active) ? parsed.active : "home";
    return { tabs, active };
  } catch {
    return { tabs: [], active: "home" };
  }
}

export function saveTabs(userId: string, tabs: ProjectTab[], active: string): void {
  try {
    localStorage.setItem(`${KEY}.${userId}`, JSON.stringify({ tabs, active }));
  } catch {
    /* Navigation still works without persistent storage. */
  }
}
