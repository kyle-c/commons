import type { FunctionReturnType } from "convex/server";
import type { api } from "@commons/backend/convex/_generated/api";
import { searchScore } from "./search";
import { stackLabel } from "@commons/shared";

export type ProjectCardData = FunctionReturnType<typeof api.projects.listWithActivity>[number];
export const STATUSES = {
  exploring: "Exploring",
  "in-review": "In review",
  testing: "Testing",
  shipped: "Shipped",
  parked: "Parked",
} satisfies Record<NonNullable<ProjectCardData["status"]>, string>;

export type ProjectFilter = "all" | "pinned" | "discussions" | "archived";
export type ProjectOrder = "recent" | "name" | "threads";

export type LibraryView = {
  query: string;
  filter: ProjectFilter;
  status: string;
  order: ProjectOrder;
  scrollTop: number;
  workspace: string;
  returnTo?: string;
};

export function projectScore(
  query: string,
  p: Pick<ProjectCardData, "name" | "workspaceName" | "creator" | "framework" | "status">
) {
  return searchScore(
    query,
    p.name,
    [p.workspaceName, p.creator?.name, stackLabel(p.framework), p.status && STATUSES[p.status]].join(" ")
  );
}

export function projectLibrary(
  projects: ProjectCardData[],
  workspaces: { _id: string; name: string }[],
  query: string,
  filter: ProjectFilter,
  status: string,
  order: ProjectOrder,
  workspace = ""
) {
  const searching = !!query.trim();
  const groups = new Map<string, { key: string; name: string; projects: ProjectCardData[] }>();
  const counts = { all: 0, pinned: 0, discussions: 0, archived: 0 };
  const addGroup = (key: string, name: string) => {
    if (!groups.has(key)) groups.set(key, { key, name, projects: [] });
    return groups.get(key)!;
  };
  for (const w of workspaces) {
    if (!workspace || w._id === workspace) addGroup(w._id, w.name);
  }
  for (const p of projects) {
    if (workspace && (p.workspaceId ?? "unassigned") !== workspace) continue;
    if ((status && status !== p.status) || (searching && !projectScore(query, p))) continue;
    if (p.archivedAt) {
      counts.archived++;
      if (filter !== "archived") continue;
    } else {
      counts.all++;
      if (p.pinned) counts.pinned++;
      if (p.openThreadCount) counts.discussions++;
      if (
        filter === "archived" ||
        (filter === "pinned" && !p.pinned) ||
        (filter === "discussions" && !p.openThreadCount)
      )
        continue;
    }
    addGroup(p.workspaceId ?? "unassigned", p.workspaceName ?? "Unassigned").projects.push(p);
  }
  const showEmpty = !searching && !status && filter === "all" && counts.all > 0;
  const sections = [...groups.values()].filter((s) => showEmpty || s.projects.length);
  for (const section of sections) {
    section.projects.sort((a, b) => {
      if (order === "name") return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
      if (order === "threads") return b.openThreadCount - a.openThreadCount || b.lastActivityAt - a.lastActivityAt;
      if (filter === "archived") return (b.archivedAt ?? 0) - (a.archivedAt ?? 0);
      return Number(b.pinned) - Number(a.pinned) || b.lastActivityAt - a.lastActivityAt;
    });
  }
  return { sections, counts };
}

// A project provides color, never arbitrary CSS. Projects with no detected
// brand still get a consistent mount in the library and in Quick Look.
export function projectTint(project: Pick<ProjectCardData, "_id" | "brandColors">) {
  const brand = project.brandColors?.find((value) => {
    if (!/^#[a-f\d]{6}$/i.test(value)) return false;
    const channels = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
    return Math.max(...channels) - Math.min(...channels) > 40;
  });
  if (brand) return brand;
  let hash = 0;
  for (const c of project._id) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  return `var(--mount-${hash % 6})`;
}
