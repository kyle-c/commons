import { useEffect, useRef } from "react";
import { useMutation } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import type { Id } from "@commons/backend/convex/_generated/dataModel";
import { useMachineId } from "../lib/machine";
import { toast } from "../lib/toast";

// The local process outlives a project tab. Keep ordered writes at the
// account boundary so switching tabs never disconnects the transcript.
export function useAgentMirror(userId: Id<"users">, token: string) {
  const append = useMutation(api.agentSessions.appendEvent);
  const reconcile = useMutation(api.agentSessions.reconcileHost);
  const postReply = useMutation(api.comments.postAgentReply);
  const machineId = useMachineId();
  const queue = useRef(Promise.resolve());

  useEffect(() => {
    if (!window.commons || !machineId || machineId === "web") return;
    let cancelled = false;
    void window.commons
      .listAgentSessions()
      .then((list) => {
        if (cancelled) return;
        const activeMirrorIds = list.flatMap(({ context }) =>
          context.hostUserId === userId && context.mirrorSessionId
            ? [context.mirrorSessionId as Id<"agentSessions">]
            : []
        );
        return reconcile({ hostUserId: userId, hostMachineId: machineId, activeMirrorIds, sessionToken: token });
      })
      .catch(() => console.warn("Could not reconcile local sessions"));
    return () => {
      cancelled = true;
    };
  }, [machineId, userId, reconcile, token]);

  useEffect(() => {
    if (!window.commons) return;
    let warned = false;
    return window.commons.onAgentEvent((_id, event, context) => {
      if (!context.mirrorSessionId || context.hostUserId !== userId) return;
      const sessionId = context.mirrorSessionId as Id<"agentSessions">;
      queue.current = queue.current
        .then(async () => {
          await append({ sessionId, event, sessionToken: token });
        })
        .catch(() => {
          if (!warned)
            toast("Agent activity couldn’t sync. Check your connection and reopen the agent panel.", {
              tone: "error",
            });
          warned = true;
        });
      if (!context.threadId || event.type !== "result" || !event.ok) return;
      const summary = event.summary.length > 1000 ? `${event.summary.slice(0, 997)}…` : event.summary;
      const files = event.editedFiles.length > 0 ? `\n\nChanged: ${event.editedFiles.join(", ")}` : "";
      const draftRoute = context.routePath ?? "";
      const draftNote = event.draft
        ? `\n\nDraft branch: ${event.draft.branch}${
            event.draft.previewUrl ? `\nView draft: ${event.draft.previewUrl}${draftRoute}` : ""
          }${
            event.draft.compareUrl
              ? `\nShip it: ${event.draft.compareUrl}`
              : event.draft.committed && !event.draft.pushed
                ? "\n(committed locally — push failed, ask the host to check git credentials)"
                : ""
          }`
        : "";
      void postReply({
        threadId: context.threadId as Id<"threads">,
        hostUserId: userId,
        sessionToken: token,
        body: `⚡ Agent finished: ${summary}${files}${draftNote}`,
      }).catch(() => toast("The summary couldn’t post. Open the agent panel to read it.", { tone: "error" }));
    });
  }, [append, postReply, token, userId]);
}
