import { internalMutation, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { accessibleProject, requireProjectTargets, requireViewer, resolveViewer } from "./access";

// Agent sessions execute on the host's machine (Electron main process); the
// host mirrors every AgentSessionEvent here so the whole team can watch live.

export const create = mutation({
  args: {
    projectId: v.id("projects"),
    hostUserId: v.id("users"),
    hostMachineId: v.optional(v.string()),
    adapter: v.string(),
    title: v.string(),
    threadId: v.optional(v.id("threads")),
    frameId: v.optional(v.id("frames")),
    routePath: v.optional(v.string()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, { sessionToken, ...session }) => {
    const viewer = await requireViewer(ctx, { sessionToken });
    if (viewer !== session.hostUserId || !(await accessibleProject(ctx, session.projectId, viewer))) {
      throw new Error("Only the signed-in host can start a session");
    }
    await requireProjectTargets(ctx, session);
    return await ctx.db.insert("agentSessions", { ...session, status: "starting", editedFiles: [] });
  },
});

// Append one transcript event. Status and result events also fold their
// payload into the session document so lists stay live without reading events.
/**
 * The agent-event contract, as both write paths actually emit it. Applied to
 * mutation ARGS (not the schema field): new writes are validated, while
 * historical agentEvents rows — stored under v.any() — keep reading. That is
 * the widen-safe way to tighten a hot boundary without a data migration.
 */
export const agentEventValidator = v.union(
  v.object({
    type: v.literal("status"),
    status: v.union(
      v.literal("starting"),
      v.literal("running"),
      v.literal("idle"),
      v.literal("error"),
      v.literal("stopped")
    ),
    error: v.optional(v.string()),
  }),
  v.object({ type: v.literal("prompt"), text: v.string() }),
  v.object({ type: v.literal("text"), text: v.string() }),
  v.object({
    type: v.literal("tool"),
    toolUseId: v.string(),
    name: v.string(),
    summary: v.string(),
    filePath: v.optional(v.string()),
  }),
  v.object({ type: v.literal("tool-result"), toolUseId: v.string(), isError: v.boolean() }),
  v.object({
    type: v.literal("result"),
    ok: v.boolean(),
    summary: v.string(),
    durationMs: v.number(),
    numTurns: v.number(),
    totalCostUsd: v.optional(v.number()),
    editedFiles: v.array(v.string()),
    // Optional throughout: the cloud runner emits only { branch }.
    draft: v.optional(
      v.object({
        branch: v.string(),
        baseBranch: v.optional(v.string()),
        committed: v.optional(v.boolean()),
        pushed: v.optional(v.boolean()),
        compareUrl: v.optional(v.string()),
        previewUrl: v.optional(v.string()),
        pushError: v.optional(v.string()),
      })
    ),
  })
);

export const appendEvent = mutation({
  args: {
    sessionId: v.id("agentSessions"),
    event: agentEventValidator,
    userId: v.optional(v.id("users")),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, { sessionId, event, ...viewer }) => {
    const session = await ctx.db.get(sessionId);
    if (!session) return;
    const viewerId = await requireViewer(ctx, viewer);
    if (session.runner || viewerId !== session.hostUserId || !(await accessibleProject(ctx, session.projectId, viewerId))) {
      throw new Error("Only the local host can update this session");
    }
    await ctx.db.insert("agentEvents", { sessionId, event });
    if (event.type === "status") {
      await ctx.db.patch(sessionId, { status: event.status, error: event.error });
    } else if (event.type === "result" && Array.isArray(event.editedFiles)) {
      await ctx.db.patch(sessionId, { editedFiles: event.editedFiles });
    }
  },
});

// Sessions for a project, newest first, with the host teammate joined in.
export const forProject = query({
  args: { projectId: v.id("projects"), userId: v.optional(v.id("users")), sessionToken: v.optional(v.string()) },
  handler: async (ctx, { projectId, ...viewer }) => {
    if (!(await accessibleProject(ctx, projectId, await resolveViewer(ctx, viewer)))) return [];
    const sessions = await ctx.db
      .query("agentSessions")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .order("desc")
      .collect();
    return await Promise.all(
      sessions.map(async (s) => {
        // runToken is the cloud runner's write credential; it must never
        // reach a client, member or not.
        const { runToken: _stripped, hostMachineId: _machine, ...safe } = s;
        const host = await ctx.db.get(s.hostUserId);
        return { ...safe, host: host && { _id: host._id, name: host.name } };
      })
    );
  },
});

// Sessions die with the host's app, but a crash/quit can't update the mirror.
// Called on host launch with the sessions actually alive in its main process;
// anything else still marked active is finalized as stopped.
export const reconcileHost = mutation({
  args: {
    hostUserId: v.id("users"),
    hostMachineId: v.optional(v.string()),
    activeMirrorIds: v.array(v.id("agentSessions")),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, { activeMirrorIds, hostUserId, hostMachineId, sessionToken }) => {
    // Only a host reconciles its own sessions.
    const viewerId = await requireViewer(ctx, { userId: hostUserId, sessionToken });
    const alive = new Set(activeMirrorIds);
    const sessions = await ctx.db
      .query("agentSessions")
      .withIndex("by_host", (q) => q.eq("hostUserId", viewerId))
      .collect();
    for (const session of sessions) {
      if (session.runner || session.hostMachineId !== hostMachineId || alive.has(session._id)) continue;
      if (session.status !== "starting" && session.status !== "running") continue;
      await ctx.db.patch(session._id, { status: "stopped", error: "Host went offline mid-session." });
      await ctx.db.insert("agentEvents", {
        sessionId: session._id,
        event: { type: "status", status: "stopped", error: "Host went offline mid-session." },
      });
    }
  },
});

/**
 * The time-based half of reconciliation. reconcileHost above closes orphans
 * when the host relaunches — but a host that crashes on Friday and stays
 * closed all weekend left its sessions "running" the whole time, and cloud
 * sessions have no host to relaunch at all. This sweep (crons.ts, every 10
 * minutes) finalizes any active session whose last event is older than the
 * stall window.
 *
 * 15 minutes is deliberately far past any legitimate quiet stretch: the local
 * adapter streams tool events continuously, and the cloud runner's longest
 * silent phase (installing Playwright for a crawl) is a few minutes. The
 * cloud workflow also hard-times-out at 30, so a dead Actions run is caught
 * here first, halfway through its own ceiling.
 */
const STALL_MS = 15 * 60 * 1000;

export const finalizeStalled = internalMutation({
  args: {},
  handler: async (ctx) => {
    // Indexed, not filtered: sessions accumulate forever, and a cron that
    // full-scans a growing table every 10 minutes is a slow leak. The index
    // keeps this proportional to the handful of live sessions.
    const active = [
      ...(await ctx.db.query("agentSessions").withIndex("by_status", (q) => q.eq("status", "starting")).collect()),
      ...(await ctx.db.query("agentSessions").withIndex("by_status", (q) => q.eq("status", "running")).collect()),
    ];
    const cutoff = Date.now() - STALL_MS;
    for (const session of active) {
      const lastEvent = await ctx.db
        .query("agentEvents")
        .withIndex("by_session", (q) => q.eq("sessionId", session._id))
        .order("desc")
        .first();
      const lastSeen = lastEvent?._creationTime ?? session._creationTime;
      if (lastSeen > cutoff) continue;
      await ctx.db.patch(session._id, {
        status: "error",
        error: "No activity for 15 minutes — the runner went away without saying so. A cloud run leaves its log in the repository's Actions tab; running the prompt again is safe.",
      });
      await ctx.db.insert("agentEvents", {
        sessionId: session._id,
        event: {
          type: "status",
          status: "error",
          error: "No activity for 15 minutes — the runner went away without saying so. A cloud run leaves its log in the repository's Actions tab; running the prompt again is safe.",
        },
      });
    }
  },
});

// Full ordered transcript of one session.
export const events = query({
  args: { sessionId: v.id("agentSessions"), userId: v.optional(v.id("users")), sessionToken: v.optional(v.string()) },
  handler: async (ctx, { sessionId, ...viewer }) => {
    const session = await ctx.db.get(sessionId);
    if (!session || !(await accessibleProject(ctx, session.projectId, await resolveViewer(ctx, viewer)))) return [];
    // Bounded: a transcript is unbounded in principle, but the panel only
    // ever renders the tail. Take the most recent 400 (far past any real
    // session) newest-first, then restore chronological order for rendering.
    const rows = await ctx.db
      .query("agentEvents")
      .withIndex("by_session", (q) => q.eq("sessionId", sessionId))
      .order("desc")
      .take(400);
    return rows.reverse().map((row) => row.event);
  },
});
