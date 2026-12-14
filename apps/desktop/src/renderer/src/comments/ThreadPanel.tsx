import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import type { Doc } from "@commons/backend/convex/_generated/dataModel";
import type { ThreadWithMessages } from "./types";
import Icon from "../components/icons";
import { toast } from "../lib/toast";
import Composer, { type ReplyDraft } from "./Composer";
import GuestComposer from "./GuestComposer";
import { postGuestReply } from "../lib/guestApi";
import MessageText from "./MessageText";
import { initials, sessionToken, timeAgo } from "../lib/session";
import { openUrl } from "../lib/openUrl";

interface Props {
  thread: ThreadWithMessages;
  location: string;
  position: number;
  total: number;
  onPrevious: () => void;
  onNext: () => void;
  drafts: Map<string, ReplyDraft>;
  /** Null in guest mode: the viewer is whoever holds the link. */
  me: Doc<"users"> | null;
  /** Present in guest mode: the share token, which is also the credential. */
  guestToken?: string;
  users: Doc<"users">[];
  /** Who can be @mentioned — narrower than `users` on private projects. */
  mentionUsers?: Doc<"users">[];
  onClose: () => void;
  /** Present when the project has a local repo — sends this thread to a coding agent. */
  onSendToAgent?: () => void;
  /** Base guest link, provided only while sharing is active. */
  webLinkBase?: string;
}

export default function ThreadPanel({
  thread,
  location,
  position,
  total,
  onPrevious,
  onNext,
  drafts,
  me,
  guestToken,
  users,
  mentionUsers,
  onClose,
  onSendToAgent,
  webLinkBase,
}: Props) {
  const reply = useMutation(api.comments.reply);
  const setResolved = useMutation(api.comments.setResolved);
  const resolved = !!thread.resolvedAt;
  const [webCopied, setWebCopied] = useState(false);

  const [busy, setBusy] = useState(false);
  const messages = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  useEffect(() => {
    const el = messages.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [thread.messages.length]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${webLinkBase}?thread=${thread._id}`);
      setWebCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setWebCopied(false), 1500);
    } catch {
      toast("Couldn’t copy the link. Allow clipboard access and try again.", { tone: "error" });
    }
  };
  const toggleResolved = async () => {
    if (!me || busy) return;
    setBusy(true);
    try {
      await setResolved({
        threadId: thread._id,
        resolved: !resolved,
        userId: me._id,
        sessionToken: sessionToken(),
      });
    } catch {
      toast("Couldn’t update this thread. Check your connection and try again.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const save = (draft: ReplyDraft) => {
    if (draft.body) drafts.set(thread._id, draft);
    else drafts.delete(thread._id);
  };
  const canMove = total > (resolved ? 0 : 1);
  return (
    <section className="thread-panel" aria-label={`Discussion on ${location}`}>
      <header>
        <strong title={location}>{location}</strong>
        <span className="hint" aria-live="polite">
          {resolved ? "Resolved" : `${position + 1} of ${total} open`}
        </span>
        {canMove && (
          <>
            <button
              className="btn ghost icon-btn"
              title="Previous open thread (←)"
              aria-label="Previous open thread"
              onClick={onPrevious}
            >
              <Icon name="previous" />
            </button>
            <button
              className="btn ghost icon-btn"
              title="Next open thread (→)"
              aria-label="Next open thread"
              onClick={onNext}
            >
              <Icon name="next" />
            </button>
          </>
        )}
        <button className="btn ghost icon-btn" aria-label="Close thread" title="Close thread" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      {!resolved && total > 1 && (
        <div className="thread-progress" aria-hidden>
          <span style={{ width: `${100 * (position + 1) / total}%` }} />
        </div>
      )}
      {(webLinkBase || me || onSendToAgent) && (
        <div className="thread-actions">
          {webLinkBase && (
            <button className="btn ghost" title="Copy a link anyone can open" onClick={copy}>
              <Icon name="link" size={14} />
              {webCopied ? "Copied" : "Copy link"}
            </button>
          )}
          {onSendToAgent && (
            <button className="btn ghost" onClick={onSendToAgent}>
              <Icon name="zap" size={14} />
              Agent
            </button>
          )}
          {me && (
            <button className="btn ghost thread-resolve" disabled={busy} onClick={toggleResolved}>
              <Icon name="check" size={14} />
              {resolved ? "Reopen" : "Resolve"}
            </button>
          )}
        </div>
      )}
      <div
        className="thread-messages"
        ref={messages}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.clientHeight - el.scrollTop < 36;
        }}
      >
        {thread.messages.map((message) => (
          <div className="msg" key={message._id}>
            <span className="avatar" style={{ background: message.author?.avatarColor ?? "var(--text-tertiary)" }}>
              {initials(message.author?.name ?? message.guestName ?? "?")}
            </span>
            <div className="body">
              <div className="who">
                {message.author?.name ?? (message.guestName ? `${message.guestName} (guest)` : "Unknown")}
                <span className="when">{timeAgo(message._creationTime)}</span>
              </div>
              <div className="text">
                <MessageText body={message.body} users={users} />
              </div>
              {message.imageUrls && message.imageUrls.length > 0 && (
                <div className="msg-images">
                  {message.imageUrls.map((url, i) => (
                    <button key={i} title="Open full size" onClick={() => openUrl(url)}>
                      <img src={url} alt={`attachment ${i + 1}`} />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      {me ? (
        <Composer
          users={mentionUsers ?? users}
          me={me}
          initial={drafts.get(thread._id)}
          onDraft={save}
          placeholder="Reply…"
          submitLabel="Reply"
          onSubmit={async (body, mentions) => {
            stickToBottom.current = true;
            await reply({ threadId: thread._id, authorId: me._id, body, mentions, sessionToken: sessionToken() });
          }}
        />
      ) : guestToken ? (
        <GuestComposer
          initial={drafts.get(thread._id)?.body}
          onDraft={(body) => save({ body, mentions: [] })}
          placeholder="Reply as a guest…"
          submitLabel="Reply"
          onSubmit={(name, body) => postGuestReply(guestToken, { threadId: thread._id, name, body })}
        />
      ) : (
        <p className="thread-readonly">You're viewing a shared link, so you can read this thread but not reply.</p>
      )}
    </section>
  );
}
