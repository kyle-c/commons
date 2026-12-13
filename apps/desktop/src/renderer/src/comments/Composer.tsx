import { useId, useRef, useState } from "react";
import type { Doc, Id } from "@commons/backend/convex/_generated/dataModel";
import { initials } from "../lib/session";
import { normalizeSearch } from "../lib/search";
import { containsMention, mentionAt } from "./mentions";

export type ReplyDraft = { body: string; mentions: Id<"users">[] };

interface Props {
  users: Doc<"users">[];
  me: Doc<"users">;
  placeholder: string;
  submitLabel: string;
  autoFocus?: boolean;
  onSubmit: (body: string, mentions: Id<"users">[]) => void | Promise<void>;
  onCancel?: () => void;
  initial?: ReplyDraft;
  onDraft?: (draft: ReplyDraft) => void;
}

export default function Composer({
  users,
  me,
  placeholder,
  submitLabel,
  autoFocus,
  onSubmit,
  onCancel,
  initial,
  onDraft,
}: Props) {
  const [draft, setDraft] = useState<ReplyDraft>(initial ?? { body: "", mentions: [] });
  const [mention, setMention] = useState<ReturnType<typeof mentionAt>>(null);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const candidates = mention
    ? users
        .filter(
          (u) =>
            u._id !== me._id &&
            normalizeSearch(u.name)
              .split(/\s+/)
              .some((part) => part.startsWith(normalizeSearch(mention.query)))
        )
        .slice(0, 5)
    : [];
  const active = index < candidates.length ? index : 0;
  const change = (next: ReplyDraft) => {
    setDraft(next);
    onDraft?.(next);
    setFailed(false);
  };
  const pick = (user: Doc<"users">) => {
    if (!mention) return;
    const prefix = draft.body.slice(0, mention.start) + `@${user.name} `;
    const rest = draft.body.slice(mention.start + mention.query.length + 1);
    change({ body: prefix + rest, mentions: [...new Set([...draft.mentions, user._id])] });
    setMention(null);
    textarea.current?.focus();
    requestAnimationFrame(() => textarea.current?.setSelectionRange(prefix.length, prefix.length));
  };
  const submit = async () => {
    const body = draft.body.trim();
    if (!body || busy) return;
    const kept = draft.mentions.filter((id) => {
      const user = users.find((u) => u._id === id);
      return user && containsMention(body, user.name);
    });
    setBusy(true);
    setMention(null);
    setFailed(false);
    try {
      await onSubmit(body, kept);
      change({ body: "", mentions: [] });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="thread-compose">
      {candidates.length > 0 && (
        <div className="mention-menu" role="listbox" id={listId} aria-label="Teammates">
          {candidates.map((user, i) => (
            <button
              key={user._id}
              role="option"
              id={`${listId}-${i}`}
              aria-selected={active === i}
              className={active === i ? "hl" : ""}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setIndex(i)}
              onClick={() => pick(user)}
            >
              <span className="avatar" style={{ background: user.avatarColor, width: 20, height: 20 }}>
                {initials(user.name)}
              </span>
              {user.name}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={textarea}
        value={draft.body}
        readOnly={busy}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label={placeholder}
        aria-autocomplete="list"
        aria-controls={candidates.length ? listId : undefined}
        aria-activedescendant={candidates.length ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          change({ ...draft, body: e.target.value });
          setMention(mentionAt(e.target.value, e.target.selectionStart));
          setIndex(0);
        }}
        onClick={() => setMention(null)}
        onBlur={() => setMention(null)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (busy || e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void submit();
          } else if (candidates.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setIndex((active + (e.key === "ArrowDown" ? 1 : -1) + candidates.length) % candidates.length);
          } else if (candidates.length && (e.key === "Enter" || e.key === "Tab") && !e.shiftKey) {
            e.preventDefault();
            pick(candidates[active]);
          } else if (e.key === "Escape") {
            if (mention) setMention(null);
            else if (onCancel) onCancel();
            else e.currentTarget.blur();
          } else if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) setMention(null);
        }}
      />
      {failed && (
        <p className="post-error" role="alert">
          Couldn’t post. Your draft is here. Check your connection and try again.
        </p>
      )}
      <div className="row">
        <span className="hint">@ to mention · ⌘↵ to send</span>
        {onCancel && (
          <button className="btn ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
        )}
        <button className="btn primary" onClick={submit} disabled={!draft.body.trim() || busy}>
          {busy ? "Posting…" : submitLabel}
        </button>
      </div>
    </div>
  );
}
