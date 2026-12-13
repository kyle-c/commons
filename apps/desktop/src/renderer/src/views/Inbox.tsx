import { useEffect, useRef, useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import type { Doc } from "@commons/backend/convex/_generated/dataModel";
import type { Nav } from "../App";
import { sessionToken, timeAgo } from "../lib/session";
import { useSurfaceExclusivity } from "../lib/surfaces";
import { registerShortcut } from "../lib/shortcuts";
import { playMention } from "../lib/sounds";
import { toast } from "../lib/toast";
import Icon from "../components/icons";

/**
 * Inbox: a full-height side panel (same layer as Agent and Narrate), not a
 * popover — mentions are a queue to work through, not a menu to glance at.
 * Controlled mode (open/onOpenChange) lets ProjectView slot it into the
 * exclusive side-panel state; uncontrolled on the home titlebar.
 */
export default function Inbox({
  me,
  setNav,
  open: controlledOpen,
  onOpenChange,
}: {
  me: Doc<"users">;
  setNav: (nav: Nav) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [selfOpen, setSelfOpen] = useState(false);
  const open = controlledOpen ?? selfOpen;
  const setOpen = onOpenChange ?? setSelfOpen;
  // Only the uncontrolled inbox (the home titlebar) speaks for itself on the
  // surface bus. Controlled by ProjectView, the same panel is claimed as
  // "project-panel" by its owner — a second claim from in here made the two
  // ids fight and the panel close itself in the same breath it opened.
  useSurfaceExclusivity("inbox", controlledOpen === undefined && open, () => setOpen(false));
  const data = useQuery(api.comments.inbox, { userId: me._id, sessionToken: sessionToken() });
  const items = data ?? [];
  const markRead = useMutation(api.comments.markRead);
  const unread = items.filter((i) => !i.readAt).length;
  // A mention arriving while you're here is news; while you're away, macOS
  // notifications own that space. First unread of a burst speaks (throttle
  // in sounds.ts absorbs the rest); catching up to zero is silent.
  const prevUnread = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!data) return;
    if (prevUnread.current !== undefined && unread > prevUnread.current && document.hasFocus()) playMention();
    prevUnread.current = unread;
  }, [unread, data]);

  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [open, setOpen]);

  useEffect(
    () => registerShortcut("i", () => setOpen(!open), { meta: true, description: "Inbox" }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, onOpenChange]
  );

  return (
    <>
      <button
        className={`btn ghost icon-btn ${open ? "active" : ""}`}
        onClick={() => setOpen(!open)}
        ref={trigger}
        aria-expanded={open}
        aria-label="Inbox"
        title="Inbox (⌘I)"
      >
        <Icon name="bell" />
        {unread > 0 && <span className="count-badge">{unread > 9 ? "9+" : unread}</span>}
      </button>
      {open && (
        <div className="agent-panel inbox-panel">
          <header>
            <strong>Inbox</strong>
            {unread > 0 && <span className="hint">{unread} unread</span>}
            <span style={{ flex: 1 }} />
            <button
              className="btn ghost"
              aria-label="Close inbox"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
            >
              ✕
            </button>
          </header>
          <div className="inbox-body" aria-busy={!data}>
            {!data ? (
              <div className="inbox-empty hint" role="status">
                Loading mentions…
              </div>
            ) : (
              items.length === 0 && <div className="inbox-empty hint">Nothing yet. @mentions land here.</div>
            )}
            {items.map((item) => (
              <button
                key={item._id}
                className={`inbox-item ${item.readAt ? "read" : ""}`}
                onClick={() => {
                  if (!item.readAt)
                    void markRead({
                      notificationId: item._id,
                      userId: me._id,
                      sessionToken: sessionToken(),
                    }).catch(() => toast("Couldn’t mark that mention as read.", { tone: "error" }));
                  if (item.thread) {
                    setNav({
                      screen: "project",
                      projectId: item.thread.projectId,
                      view: "canvas",
                      threadId: item.thread._id,
                    });
                  }
                  setOpen(false);
                }}
              >
                <div className="inbox-item-head">
                  {item.author?.name ?? "Someone"} mentioned you
                  <span className="hint">
                    {item.project?.name} · {timeAgo(item._creationTime)}
                  </span>
                </div>
                <div className="inbox-item-body">{item.message?.body}</div>
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
