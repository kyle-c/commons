import { useEffect, useRef, useState } from "react";
import type { AgentSessionEvent, AgentSessionInfo, AgentStartOptions } from "@commons/shared";

export type AgentResultEvent = Extract<AgentSessionEvent, { type: "result" }>;

/** Only local control handles live here. The panel reads its transcript
 * from Convex, so keeping a second, unbounded React transcript was redundant. */
export function useAgentSessions(
  userId: string,
  onResult: (session: AgentSessionInfo, event: AgentResultEvent) => void
) {
  const [mirrorMap, setMirrorMap] = useState<Record<string, string>>({});
  const resultRef = useRef(onResult);
  resultRef.current = onResult;
  const sessions = useRef(new Map<string, AgentSessionInfo>());

  function remember(info: AgentSessionInfo) {
    if (info.context.hostUserId !== userId) return;
    sessions.current.set(info.sessionId, info);
    const mirrorId = info.context.mirrorSessionId;
    if (mirrorId) setMirrorMap((prev) => ({ ...prev, [mirrorId]: info.sessionId }));
  }

  useEffect(() => {
    if (!window.commons) return;
    let cancelled = false;
    void window.commons
      .listAgentSessions()
      .then((list) => {
        if (!cancelled) list.forEach(remember);
      })
      .catch(() => {});
    const unsubscribe = window.commons.onAgentEvent((id, event) => {
      if (event.type !== "result") return;
      const session = sessions.current.get(id);
      if (session) resultRef.current(session, event);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [userId]);

  const start = async (options: AgentStartOptions) => remember(await window.commons.startAgentSession(options));
  const sendPrompt = (id: string, prompt: string) => window.commons.sendAgentPrompt(id, prompt);
  const stop = (id: string) => window.commons.stopAgentSession(id);
  return { mirrorMap, start, sendPrompt, stop };
}
