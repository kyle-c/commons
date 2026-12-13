import { memo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import type { Id } from "@commons/backend/convex/_generated/dataModel";
import { stackLabel } from "@commons/shared";
import type { Nav } from "../App";
import { initials, timeAgo, sessionToken } from "../lib/session";
import { STATUSES, type ProjectCardData } from "../lib/projectLibrary";
import { toast } from "../lib/toast";
import { vacuumFrom } from "../lib/celebrate";
import Icon from "./icons";
import ScreensCover from "./ScreensCover";

// Identical Convex query/args share a subscription. Presence only invalidates
// these small stacks, never the project filters or the screenshot grid.
function Presence({ userId, id }: { userId: Id<"users">; id: string }) {
  const active = useQuery(api.presence.activeByProject, { userId, sessionToken: sessionToken() })?.[id] ?? [];
  if (!active.length) return null;
  return (
    <div className="avatar-stack" title={active.map((u) => u.name).join(", ") + " here now"}>
      {active.slice(0, 3).map((u) => (
        <span key={u._id} className="avatar" style={{ background: u.avatarColor }} aria-label={u.name}>
          {u.avatarUrl ? <img src={u.avatarUrl} alt="" /> : initials(u.name)}
        </span>
      ))}
      {active.length > 3 && <span className="avatar">+{active.length - 3}</span>}
    </div>
  );
}

function failed(what: string) {
  toast(`Couldn’t ${what}. Check your connection and try again.`, { tone: "error" });
}

export default memo(function ProjectCard({
  project: p,
  userId,
  setNav,
  onCover,
  stopServer,
}: {
  project: ProjectCardData;
  userId: Id<"users">;
  setNav: (nav: Nav) => void;
  onCover: (id: Id<"projects">) => void;
  stopServer: (id: Id<"projects">) => void;
}) {
  const rename = useMutation(api.projects.rename);
  const pin = useMutation(api.projects.togglePin);
  const status = useMutation(api.projects.setStatus);
  const archive = useMutation(api.projects.setArchived);
  const remove = useMutation(api.projects.deleteArchived);
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const card = useRef<HTMLElement>(null);
  const args = { projectId: p._id, userId, sessionToken: sessionToken() };
  const open = (threadId?: Id<"threads">) =>
    setNav({ screen: "project", projectId: p._id, view: "canvas", threadId });
  const restore = () => archive({ ...args, archived: false }).catch(() => failed("restore the project"));
  const putAway = async () => {
    if (busy) return;
    setBusy(true);
    if (card.current) vacuumFrom(card.current, p.brandColors ?? []);
    try {
      await archive({ ...args, archived: true });
      stopServer(p._id);
      toast(`Archived ${p.name}`, { action: { label: "Undo", onClick: () => void restore() } });
    } catch {
      failed("archive the project");
    } finally {
      setBusy(false);
    }
  };
  const deleteForever = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await remove(args);
      stopServer(p._id);
    } catch {
      failed("delete the project");
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  const commit = (value: string) => {
    setEditing(false);
    const name = value.trim();
    if (name && name !== p.name) void rename({ ...args, name }).catch(() => failed("rename the project"));
  };
  const pinLabel = (p.pinned ? "Unpin " : "Pin ") + p.name;
  const count = p.openThreadCount;
  return (
    <article className="project-card" ref={card} data-flip-id={p._id}>
      <div className="project-cover" aria-hidden>
        {p.coverUrl ? (
          <img className="cover-img" src={p.coverUrl} alt="" loading="lazy" decoding="async" />
        ) : p.coverScreens.length ? (
          <ScreensCover screens={p.coverScreens} seed={p._id} />
        ) : (
          <span className="cover-empty">No screens yet</span>
        )}
      </div>
      {editing ? (
        <input
          className="card-rename"
          aria-label="Project name"
          defaultValue={p.name}
          autoFocus
          onFocus={(e) => e.target.select()}
          onBlur={(e) => commit(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") {
              e.currentTarget.value = p.name;
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <button
          className="card-name"
          title={p.name}
          aria-label={`Open ${p.name}`}
          disabled={confirm && p.canDelete}
          onClick={() => open()}
        >
          {p.name}
        </button>
      )}
      {p.archivedAt ? (
        <div
          className="meta archive-options"
          onKeyDown={(e) => {
            if (e.key === "Escape") setConfirm(false);
          }}
        >
          {confirm && p.canDelete ? (
            <>
              <p>Delete all screens, comments, tests and agent sessions? This is permanent.</p>
              <button className="btn" autoFocus disabled={busy} onClick={() => setConfirm(false)}>
                Keep project
              </button>
              <button className="btn ghost danger" disabled={busy} onClick={deleteForever}>
                Delete forever
              </button>
            </>
          ) : (
            <>
              <span>Archived {timeAgo(p.archivedAt)} ago</span>
              <button className="btn restore-btn" onClick={restore}>
                Restore
              </button>
              {p.canDelete && (
                <button className="btn ghost danger" onClick={() => setConfirm(true)}>
                  Delete
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          <div className="card-actions">
            <button
              className={`btn ghost icon-btn card-edit ${p.pinned ? "pinned" : ""}`}
              aria-label={pinLabel}
              title={pinLabel}
              onClick={() => void pin(args).catch(() => failed("update the pin"))}
            >
              <Icon name="pin" size={14} />
            </button>
            <button
              className="btn ghost icon-btn card-edit"
              title="Rename"
              aria-label={`Rename ${p.name}`}
              onClick={() => setEditing(true)}
            >
              <Icon name="pen" size={14} />
            </button>
            <button
              className="btn ghost icon-btn card-edit"
              title="Change cover"
              aria-label={`Change cover for ${p.name}`}
              onClick={() => onCover(p._id)}
            >
              <Icon name="image" size={14} />
            </button>
            <button
              className="btn ghost icon-btn card-edit"
              title="Archive and pause guest access"
              aria-label={`Archive ${p.name}`}
              disabled={busy}
              onClick={putAway}
            >
              <Icon name="archive" size={14} />
            </button>
          </div>
          <div className="meta">
            {p.visibility === "private" && (
              <span title="Private project" aria-label="Private">
                <Icon name="lock" size={13} />
              </span>
            )}
            <span>{stackLabel(p.framework)}</span>
            {p.creator && p.creator._id !== userId && <span className="card-creator">by {p.creator.name}</span>}
            <span title={new Date(p.lastActivityAt).toLocaleString()}>{timeAgo(p.lastActivityAt)} ago</span>
          </div>
          {p.openThread && (
            <button className="card-said" title="Go to this thread" onClick={() => open(p.openThread?.threadId)}>
              <b>{p.openThread.author}</b> {p.openThread.body}
            </button>
          )}
          <div className="foot">
            <div className="foot-signals">
              <label className="status-chip">
                <span className="status-swatch" data-status={p.status} />
                {p.status ? STATUSES[p.status] : "Set status"}
                <Icon name="chevron" size={12} />
                <select
                  aria-label={`Status of ${p.name}`}
                  value={p.status ?? ""}
                  onChange={(e) => {
                    const value = e.currentTarget.value as keyof typeof STATUSES | "";
                    void status({ ...args, status: value || undefined }).catch(() => failed("change the status"));
                  }}
                >
                  <option value="">No status</option>
                  {Object.entries(STATUSES).map(([value, label]) => (
                    <option value={value} key={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {count > 0 ? (
                <button
                  className="signal comment"
                  title="Review open threads"
                  onClick={() => open(p.openThread?.threadId)}
                >
                  <Icon name="message" size={14} /> {count > 200 ? "200+" : count} open
                </button>
              ) : !p.frameCount ? (
                <span className="signal warn">Needs setup</span>
              ) : null}
            </div>
            <Presence userId={userId} id={p._id} />
          </div>
        </>
      )}
    </article>
  );
});
