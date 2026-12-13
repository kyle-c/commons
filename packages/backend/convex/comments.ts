import { mutation, query, internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { siteUrl } from "./siteUrl";
import { buildDeepLink } from "@commons/shared";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import {
  accessibleProject,
  canAccessProject,
  filterMentions,
  requireProjectAccess,
  requireProjectTargets,
  requireViewer,
  resolveViewer,
} from "./access";

// @mentions notify twice: an inbox row (inserted by the caller) and an email,
// sent from an action so a slow/failed Resend call never blocks the mutation.
async function scheduleMentionEmails(
  ctx: MutationCtx,
  args: {
    projectId: Id<"projects">;
    threadId: Id<"threads">;
    authorId: Id<"users">;
    body: string;
    mentions: Id<"users">[];
  }
): Promise<void> {
  if (args.mentions.length === 0) return;
  const [author, project] = await Promise.all([ctx.db.get(args.authorId), ctx.db.get(args.projectId)]);
  const mentioned = await Promise.all(args.mentions.map((id) => ctx.db.get(id)));
  const recipients = mentioned
    .filter((u) => u !== null)
    .map((u) => ({ email: u.email, name: u.name }));
  if (recipients.length === 0) return;
  await ctx.scheduler.runAfter(0, internal.emails.sendMentionEmail, {
    recipients,
    authorName: author?.name ?? "A teammate",
    projectName: project?.name ?? "a project",
    snippet: args.body.length > 280 ? `${args.body.slice(0, 280)}…` : args.body,
    deepLink: buildDeepLink({ projectId: args.projectId, view: "canvas", threadId: args.threadId }),
  });
}

/** COM-6: new threads and agent results land in the project's workspace Slack channel. */
async function scheduleSlackPost(
  ctx: MutationCtx,
  args: {
    projectId: Id<"projects">;
    threadId: Id<"threads">;
    authorId?: Id<"users">;
    guestName?: string;
    body: string;
    kind: "thread" | "agent";
  }
): Promise<void> {
  const [author, project] = await Promise.all([
    args.authorId ? ctx.db.get(args.authorId) : Promise.resolve(null),
    ctx.db.get(args.projectId),
  ]);
  // Private-project activity stays out of shared channels.
  if (!project || project.visibility === "private") return;
  // Workspace routing: each team workspace has its own webhook (personal
  // workspaces never post — a playground has an audience of one). Projects
  // not yet in a workspace fall back to the deployment-wide env webhook.
  let webhookUrl: string | undefined;
  if (project.workspaceId) {
    const workspace = await ctx.db.get(project.workspaceId);
    if (!workspace || workspace.kind === "personal") return;
    webhookUrl = workspace.slackWebhookUrl;
    if (!webhookUrl) return; // team workspace without a channel configured
  }
  const snippet = args.body.length > 200 ? `${args.body.slice(0, 200)}…` : args.body;
  const link = buildDeepLink({ projectId: args.projectId, view: "canvas", threadId: args.threadId });
  const headline =
    args.kind === "agent"
      ? `⚡ Agent draft ready on *${project.name}* (via ${author?.name ?? "a teammate"})`
      : `💬 ${author?.name ?? (args.guestName ? `${args.guestName} (guest)` : "A teammate")} started a thread on *${project.name}*`;
  // The prototype rides along: a screenshot of the thread's screen when one
  // exists, and buttons that open the live thing — the share page for anyone,
  // the web app for teammates. Slack cannot run an iframe; a real image plus
  // a one-click door is the embed it can do.
  const thread = await ctx.db.get(args.threadId);
  let imageUrl: string | null = null;
  let imageTitle = project.name;
  if (thread?.frameId) {
    const frame = await ctx.db.get(thread.frameId);
    if (frame && !frame.deletedAt && frame.projectId === project._id) {
      imageTitle = frame.title;
      const snapshot = await ctx.db
        .query("frameSnapshots")
        .withIndex("by_frame", (q) => q.eq("frameId", frame._id))
        .unique();
      if (snapshot) imageUrl = await ctx.storage.getUrl(snapshot.storageId);
    }
  }
  const site = siteUrl();
  const webUrl = project.shareToken ? `${site}/g/${project.shareToken}` : `${site}/app#p=${args.projectId}&view=prototype`;
  const blocks: unknown[] = [
    { type: "section", text: { type: "mrkdwn", text: `${headline}\n> ${snippet.replace(/\n/g, "\n> ")}` } },
  ];
  if (imageUrl) blocks.push({ type: "image", image_url: imageUrl, alt_text: imageTitle });
  blocks.push({
    type: "actions",
    elements: [
      {
        type: "button",
        text: { type: "plain_text", text: project.shareToken ? "Open the prototype ↗" : "Open in the browser ↗" },
        url: webUrl,
      },
    ],
  });
  await ctx.scheduler.runAfter(0, internal.slack.post, {
    text: `${headline}\n> ${snippet.replace(/\n/g, "\n> ")}\nOpen in Commons: ${link}`,
    webhookUrl,
    blocks,
  });
}

export const createThread = mutation({
  args: {
    projectId: v.id("projects"),
    createdBy: v.id("users"),
    body: v.string(),
    mentions: v.array(v.id("users")),
    frameId: v.optional(v.id("frames")),
    fx: v.optional(v.number()),
    fy: v.optional(v.number()),
    canvasX: v.optional(v.number()),
    canvasY: v.optional(v.number()),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, { body, mentions: rawMentions, sessionToken, ...thread }) => {
    // Authorship is proven, not claimed: the session decides who wrote this,
    // and the claimed id is only accepted when it matches. This was the last
    // of the open-question-11 tail — access was checked but the author field
    // itself was caller-supplied, which is impersonation-with-membership.
    const viewer = await requireViewer(ctx, { userId: thread.createdBy, sessionToken });
    if (viewer !== thread.createdBy) throw new Error("Author must be the signed-in user.");
    const project = await ctx.db.get(thread.projectId);
    if (!project || !(await canAccessProject(ctx, project, thread.createdBy))) {
      throw new Error("You don't have access to this project.");
    }
    await requireProjectTargets(ctx, thread);
    // Private projects: mentions of non-members are dropped, never notified.
    const mentions = await filterMentions(ctx, project, rawMentions);
    const threadId = await ctx.db.insert("threads", thread);
    const messageId = await ctx.db.insert("messages", {
      threadId,
      authorId: thread.createdBy,
      body,
      mentions,
    });
    for (const userId of mentions) {
      await ctx.db.insert("notifications", { userId, threadId, messageId });
    }
    await scheduleMentionEmails(ctx, {
      projectId: thread.projectId,
      threadId,
      authorId: thread.createdBy,
      body,
      mentions,
    });
    await scheduleSlackPost(ctx, {
      projectId: thread.projectId,
      threadId,
      authorId: thread.createdBy,
      body,
      kind: "thread",
    });
    return threadId;
  },
});

// Upload target for message-image attachments (snapshots).
// Signed-in only — see the note on users.generateAvatarUploadUrl.
export const generateUploadUrl = mutation({
  args: { userId: v.optional(v.id("users")), sessionToken: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireViewer(ctx, args);
    return await ctx.storage.generateUploadUrl();
  },
});

// The first-class author for agent replies (open question 3): summaries no
// longer impersonate whoever hosted the session. Invisible in team/mention
// lists (it belongs to no workspace); created on first use.
const AGENT_EMAIL = "agent@commons.internal";
async function ensureAgentUser(ctx: MutationCtx): Promise<Id<"users">> {
  const existing = await ctx.db
    .query("users")
    .withIndex("by_email", (q) => q.eq("email", AGENT_EMAIL))
    .unique();
  if (existing) return existing._id;
  return await ctx.db.insert("users", {
    name: "Commons Agent",
    email: AGENT_EMAIL,
    avatarColor: "#7c9cf5",
    lastSeenAt: 0,
  });
}

/** Agent results post under the agent identity, with the host attributed in-line. */
export const postAgentReply = mutation({
  args: {
    threadId: v.id("threads"),
    hostUserId: v.id("users"),
    sessionToken: v.optional(v.string()),
    body: v.string(),
    images: v.optional(v.array(v.id("_storage"))),
  },
  handler: async (ctx, args) => {
    // Identity is the session, never the claimed hostUserId: without this a
    // share-link guest could forge agent replies (and ⚡ Slack posts) as any
    // member by passing their id and no token.
    const hostId = await requireViewer(ctx, args);
    const thread = await ctx.db.get(args.threadId);
    const project = thread ? await ctx.db.get(thread.projectId) : null;
    if (!thread || !project || !(await canAccessProject(ctx, project, hostId))) {
      throw new Error("You don't have access to this project.");
    }
    const host = await ctx.db.get(hostId);
    const agentId = await ensureAgentUser(ctx);
    const body = `${args.body}\n\n— via ${host?.name ?? "a teammate"}'s machine`;
    await ctx.db.insert("messages", {
      threadId: args.threadId,
      authorId: agentId,
      body,
      mentions: [],
      images: args.images,
    });
    if (args.body.startsWith("⚡")) {
      await scheduleSlackPost(ctx, {
        projectId: thread.projectId,
        threadId: args.threadId,
        authorId: hostId, // Slack keeps the human attribution
        body: args.body,
        kind: "agent",
      });
    }
  },
});

// ---------------------------------------------------------------------------
// Guest commenting from the web share page (/p/<token>). Authenticated by the
// share token alone — revoking it cuts guests off instantly. Guests never
// mention, never notify, and appear as guestName with no account.
// ---------------------------------------------------------------------------

async function projectByShareToken(ctx: MutationCtx, shareToken: string) {
  return await ctx.db
    .query("projects")
    .withIndex("by_share_token", (q) => q.eq("shareToken", shareToken))
    .unique();
}

export const guestThread = internalMutation({
  args: {
    shareToken: v.string(),
    frameId: v.optional(v.id("frames")),
    fx: v.optional(v.number()),
    fy: v.optional(v.number()),
    // Canvas-anchored pins, for comments that point between frames. Added
    // when guest mode became the real canvas; the old share page only ever
    // pinned onto frames.
    canvasX: v.optional(v.number()),
    canvasY: v.optional(v.number()),
    name: v.string(),
    body: v.string(),
  },
  handler: async (ctx, args) => {
    const project = await projectByShareToken(ctx, args.shareToken);
    if (!project || project.archivedAt) return null;
    if (args.frameId) {
      const frame = await ctx.db.get(args.frameId);
      if (!frame || frame.deletedAt || frame.projectId !== project._id) return null;
    }
    const guestName = args.name.slice(0, 40) || "Guest";
    const threadId = await ctx.db.insert("threads", {
      projectId: project._id,
      frameId: args.frameId,
      fx: args.fx,
      fy: args.fy,
      canvasX: args.canvasX,
      canvasY: args.canvasY,
    });
    await ctx.db.insert("messages", {
      threadId,
      guestName,
      body: args.body.slice(0, 2000),
      mentions: [],
    });
    await scheduleSlackPost(ctx, {
      projectId: project._id,
      threadId,
      guestName,
      body: args.body,
      kind: "thread",
    });
    return threadId;
  },
});

export const guestReply = internalMutation({
  args: { shareToken: v.string(), threadId: v.id("threads"), name: v.string(), body: v.string() },
  handler: async (ctx, args) => {
    const project = await projectByShareToken(ctx, args.shareToken);
    const thread = await ctx.db.get(args.threadId);
    if (!project || project.archivedAt || !thread || thread.projectId !== project._id) return null;
    if (thread.frameId) {
      const frame = await ctx.db.get(thread.frameId);
      if (!frame || frame.deletedAt || frame.projectId !== project._id) return null;
    }
    return await ctx.db.insert("messages", {
      threadId: args.threadId,
      guestName: args.name.slice(0, 40) || "Guest",
      body: args.body.slice(0, 2000),
      mentions: [],
    });
  },
});

export const reply = mutation({
  args: {
    threadId: v.id("threads"),
    authorId: v.id("users"),
    body: v.string(),
    mentions: v.array(v.id("users")),
    images: v.optional(v.array(v.id("_storage"))),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, { sessionToken, ...args }) => {
    // Same proof as createThread: the session names the author.
    const viewer = await requireViewer(ctx, { userId: args.authorId, sessionToken });
    if (viewer !== args.authorId) throw new Error("Author must be the signed-in user.");
    const thread = await ctx.db.get(args.threadId);
    const project = thread ? await ctx.db.get(thread.projectId) : null;
    if (!thread || !project || !(await canAccessProject(ctx, project, args.authorId))) {
      throw new Error("You don't have access to this project.");
    }
    const mentions = await filterMentions(ctx, project, args.mentions);
    const messageId = await ctx.db.insert("messages", { ...args, mentions });
    for (const userId of mentions) {
      await ctx.db.insert("notifications", {
        userId,
        threadId: args.threadId,
        messageId,
      });
    }
    await scheduleMentionEmails(ctx, {
      projectId: thread.projectId,
      threadId: args.threadId,
      authorId: args.authorId,
      body: args.body,
      mentions,
    });
    // Agent-result replies (AG-8 posts them with the ⚡ prefix) hit Slack too.
    if (args.body.startsWith("⚡")) {
      await scheduleSlackPost(ctx, {
        projectId: thread.projectId,
        threadId: args.threadId,
        authorId: args.authorId,
        body: args.body,
        kind: "agent",
      });
    }
    return messageId;
  },
});

export const setResolved = mutation({
  args: {
    threadId: v.id("threads"),
    resolved: v.boolean(),
    userId: v.optional(v.id("users")),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, { threadId, resolved, ...viewer }) => {
    const thread = await ctx.db.get(threadId);
    if (!thread) throw new Error("Thread not found");
    await requireProjectAccess(ctx, thread.projectId, viewer);
    await ctx.db.patch(threadId, { resolvedAt: resolved ? Date.now() : undefined });
  },
});

// All threads for a project, each with its messages and author details.
export const threadsForProject = query({
  args: { projectId: v.id("projects"), userId: v.optional(v.id("users")), sessionToken: v.optional(v.string()) },
  handler: async (ctx, { projectId, ...viewer }) => {
    if (!(await accessibleProject(ctx, projectId, await resolveViewer(ctx, viewer)))) return [];
    const threads = await ctx.db
      .query("threads")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .collect();
    return await Promise.all(
      threads.map(async (thread) => {
        const messages = await ctx.db
          .query("messages")
          .withIndex("by_thread", (q) => q.eq("threadId", thread._id))
          .collect();
        const withAuthors = await Promise.all(
          messages.map(async (m) => {
            const person = m.authorId ? await ctx.db.get(m.authorId) : null;
            return {
              ...m,
              author: person && { _id: person._id, name: person.name, avatarColor: person.avatarColor, avatarUrl: person.avatarUrl },
              imageUrls:
                m.images && m.images.length > 0
                  ? (await Promise.all(m.images.map((id) => ctx.storage.getUrl(id)))).filter(
                      (u): u is string => u !== null
                    )
                  : undefined,
            };
          })
        );
        return { ...thread, messages: withAuthors };
      })
    );
  },
});

/**
 * Your notifications, and only ever yours.
 *
 * This returns message bodies, threads, and projects, so serving it against a
 * claimed userId handed out private discussion from any workspace to anyone
 * holding a user id. The id now comes from the session.
 */
export const inbox = query({
  args: { userId: v.id("users"), sessionToken: v.optional(v.string()) },
  handler: async (ctx, viewerArgs) => {
    // Fails soft, not loud: a throwing query takes the whole render down
    // with it, and a client whose token hasn't loaded yet would white-screen
    // instead of showing an empty panel. Returning nothing leaks nothing.
    const userId = await resolveViewer(ctx, viewerArgs);
    if (!userId) return [];
    const items = await ctx.db
      .query("notifications")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(50);
    // Notifications can outlive project membership, a privacy change or
    // even the project itself. Check today's access before reading messages.
    const visible = await Promise.all(items.map(async (n) => {
      const thread = await ctx.db.get(n.threadId);
      if (!thread) return null;
      const project = await accessibleProject(ctx, thread.projectId, userId);
      if (!project) return null;
      const message = await ctx.db.get(n.messageId);
      if (!message || message.threadId !== thread._id) return null;
      const author = message.authorId ? await ctx.db.get(message.authorId) : null;
      return {
        ...n, message: { body: message.body }, thread: { _id: thread._id, projectId: thread.projectId },
        author: author && { name: author.name }, project: { name: project.name },
      };
    }));
    return visible.filter(item => item !== null);
  },
});

export const markRead = mutation({
  args: {
    notificationId: v.id("notifications"),
    userId: v.optional(v.id("users")),
    sessionToken: v.optional(v.string()),
  },
  handler: async (ctx, { notificationId, ...viewer }) => {
    const userId = await requireViewer(ctx, viewer);
    const notification = await ctx.db.get(notificationId);
    if (!notification || notification.userId !== userId) throw new Error("Not allowed");
    await ctx.db.patch(notificationId, { readAt: Date.now() });
  },
});
