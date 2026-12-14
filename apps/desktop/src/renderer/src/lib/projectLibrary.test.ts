import { describe, expect, it } from "vitest";
import { searchScore } from "./search";
import { projectTint, projectLibrary, type ProjectCardData } from "./projectLibrary";

function card(name: string, options: Partial<ProjectCardData> = {}): ProjectCardData {
  return {
    _id: name,
    _creationTime: 1,
    name,
    lastActivityAt: 1,
    pinned: false,
    workspaceId: "studio",
    workspaceName: "Studio",
    openThreadCount: 0,
    creator: { _id: "member", name: "José" },
    ...options,
  } as ProjectCardData;
}

const workspaces = [
  { _id: "studio", name: "Studio" },
  { _id: "empty", name: "Empty" },
];
const projects = [
  card("Plaza 10", { lastActivityAt: 9, openThreadCount: 4, status: "testing" }),
  card("Plaza 2", { pinned: true, status: "in-review" }),
  card("Old", { archivedAt: 10, pinned: true, openThreadCount: 3 }),
];

describe("project discovery", () => {
  it("keeps archived projects out of all active counts, including pinned and discussions", () => {
    const { sections, counts } = projectLibrary(projects, workspaces, "", "all", "", "recent");
    expect(counts).toEqual({ all: 2, pinned: 1, discussions: 1, archived: 1 });
    expect(sections.map((s) => s.name)).toEqual(["Studio", "Empty"]);
    expect(sections[0].projects.map((p) => p.name)).toEqual(["Plaza 2", "Plaza 10"]);
    expect(projectLibrary(projects, workspaces, "", "archived", "", "recent").sections[0].projects).toEqual([
      projects[2],
    ]);
  });

  it("combines owner, workspace, status, and discussion filters and hides empty groups", () => {
    const result = projectLibrary(
      projects,
      workspaces,
      " jose   STUDIO PLAZA ",
      "discussions",
      "testing",
      "recent"
    );
    expect(result.sections).toHaveLength(1);
    expect(result.sections[0].projects).toEqual([projects[0]]);
    expect(result.counts.all).toBe(1);
    expect(projectLibrary(projects, workspaces, "missing", "all", "", "name").sections).toEqual([]);
  });

  it("honors an explicit order even for pinned cards and preserves the original list", () => {
    const names = (order: "name" | "threads") =>
      projectLibrary(projects, workspaces, "", "all", "", order).sections[0].projects.map((p) => p.name);
    expect(names("name")).toEqual(["Plaza 2", "Plaza 10"]);
    expect(names("threads")).toEqual(["Plaza 10", "Plaza 2"]);
    expect(projects[0].name).toBe("Plaza 10");
  });

  it("scores exact titles above prefixes, partial titles and detail matches", () => {
    const scores = ["Félix", "Felix app", "New Felix", "Other"].map((s) => searchScore("felix", s, "Félix"));
    expect(scores).toEqual([5, 4, 3, 2]);
    expect(searchScore("sign in", "Sign", "out")).toBe(0);
    expect(searchScore("home /start", "Home", "/start/page")).toBeGreaterThan(0);
  });
});

it("scopes all collections including the archive to the chosen workspace", () => {
  const mixed = [
    ...projects,
    card("Other", { workspaceId: "empty" as ProjectCardData["workspaceId"], pinned: true }),
  ];
  const scoped = projectLibrary(mixed, workspaces, "", "all", "", "recent", "empty");
  expect(scoped.counts).toEqual({ all: 1, pinned: 1, archived: 0, discussions: 0 });
  expect(scoped.sections).toHaveLength(1);
  expect(scoped.sections[0].projects[0].name).toBe("Other");
});

it("picks chromatic brand colors and falls back to a stable theme token", () => {
  const unsafe = ["url(https://example.com)", "#ffffff", "#333333"];
  expect(projectTint(card("A", { brandColors: unsafe }))).toBe(projectTint(card("A")));
  expect(projectTint(card("A", { brandColors: [...unsafe, "#AB3020"] }))).toBe("#AB3020");
});
