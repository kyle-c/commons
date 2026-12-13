import { expect, it } from "vitest";
import type { Doc, Id } from "../convex/_generated/dataModel";
import type { QueryCtx } from "../convex/_generated/server";
import {
  canAccessProject,
  canDeleteProject,
  filterMentions,
  requireProjectTargets,
  requireViewer,
  visibleProjects,
} from "../convex/access";

const alice = "alice" as Id<"users">;
const bob = "bob" as Id<"users">;
const eve = "eve" as Id<"users">;
const projectId = "team" as Id<"projects">;
const projects = [
  { _id: projectId, workspaceId: "studio", createdBy: bob },
  { _id: "personal", workspaceId: "studio", createdBy: bob, visibility: "private", memberIds: [alice, eve] },
  { _id: "restricted", workspaceId: "studio", createdBy: bob, visibility: "private" },
  { _id: "former", workspaceId: "elsewhere", createdBy: alice },
  { _id: "mine", createdBy: alice },
  { _id: "theirs", createdBy: bob },
] as Doc<"projects">[];

// Only indexed equality reads and point lookups. A global table scan fails here.
const rows: Record<string, Record<string, unknown>[]> = {
  projects,
  workspaceMembers: [alice, bob].map((userId) => ({ userId, workspaceId: "studio" })),
  sessions: [{ userId: alice, token: "valid" }],
  frames: [
    { _id: "screen", projectId },
    { _id: "gone", projectId, deletedAt: 1 },
    { _id: "foreign", projectId: "former" },
  ],
  threads: [
    { _id: "comment", projectId },
    { _id: "outside", projectId: "restricted" },
  ],
};
type Range = { eq(field: string, value: unknown): Range };
const ctx = {
  db: {
    get: async (id: string) =>
      Object.values(rows)
        .flat()
        .find((row) => row._id === id) ?? null,
    query: (table: string) => ({
      withIndex: (_: string, condition: (range: Range) => Range) => {
        let matches = rows[table];
        condition({
          eq(field, value) {
            matches = matches.filter((row) => row[field] === value);
            return this;
          },
        });
        const first = async () => matches[0] ?? null;
        return { collect: async () => matches, first, unique: first };
      },
    }),
  },
} as unknown as QueryCtx;

it("resolves identity solely from a valid session even when the claimed id disagrees", async () => {
  await expect(requireViewer(ctx, { userId: bob, sessionToken: "valid" })).resolves.toBe(alice);
  await expect(requireViewer(ctx, { userId: bob, sessionToken: "invalid" })).rejects.toThrow("Not signed in");
  await expect(requireViewer(ctx, { userId: bob })).rejects.toThrow("Not signed in");
});

it("matches point access checks for workspace, private, former member and legacy projects", async () => {
  for (const id of [alice, bob, eve]) {
    const allowed = await Promise.all(projects.map((project) => canAccessProject(ctx, project, id)));
    expect(await visibleProjects(ctx, id)).toEqual(projects.filter((_, i) => allowed[i]));
  }
  expect((await visibleProjects(ctx, alice)).map((p) => p._id)).toEqual(["team", "personal", "mine"]);
  expect(await visibleProjects(ctx, eve)).toEqual([]);
});

it("drops duplicate and out-of-workspace mentions even if named as a private member", async () => {
  expect(await filterMentions(ctx, projects[1], [alice, eve, bob, alice])).toEqual([alice, bob]);
});

it("accepts live targets in the project and rejects missing, removed and unrelated ones", async () => {
  const check = (frame: string, thread: string) =>
    requireProjectTargets(ctx, {
      projectId,
      frameId: frame as Id<"frames">,
      threadId: thread as Id<"threads">,
    });
  await expect(check("screen", "comment")).resolves.toBeUndefined();
  for (const id of ["gone", "foreign", "missing"])
    await expect(check(id, "comment")).rejects.toThrow("Screen unavailable");
  for (const id of ["outside", "missing"]) await expect(check("screen", id)).rejects.toThrow("Thread unavailable");
});

it("reserves permanent deletion for a project creator or workspace creator with access", () => {
  expect(canDeleteProject(projects[0], alice, bob)).toBe(true);
  expect(canDeleteProject(projects[0], alice, alice)).toBe(true);
  expect(canDeleteProject(projects[0], bob, alice)).toBe(false);
  expect(canDeleteProject(projects[4], undefined, bob)).toBe(false);
});
