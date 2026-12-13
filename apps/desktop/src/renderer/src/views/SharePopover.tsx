import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import type { Doc, Id } from "@commons/backend/convex/_generated/dataModel";
import { buildDeepLink } from "@commons/shared";
import type { Nav } from "../App";
import { PopSection } from "../components/popover";
import Icon from "../components/icons";
import { markFirst } from "../lib/firsts";
import { usePublicSiteUrl } from "../lib/publicUrl";
import { initials, sessionToken } from "../lib/session";
import { toast } from "../lib/toast";
import { useClickOutside } from "../lib/useClickOutside";

/**
 * The titlebar's one loud control. Everyone gets the links (app deep link,
 * web link when minted); the creator additionally controls visibility,
 * members, web-link minting, and workspace.
 */
export default function SharePopover({
  project,
  me,
  users,
  nav,
  open,
  onOpenChange,
}: {
  project: Doc<"projects">;
  me: Doc<"users">;
  users: Doc<"users">[];
  nav: Extract<Nav, { screen: "project" }>;
  /** Controlled by ProjectView so it shares the one-surface-at-a-time slot. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const setOpen = onOpenChange;
  const setVisibility = useMutation(api.projects.setVisibility);
  const setMembers = useMutation(api.projects.setMembers);
  const moveProject = useMutation(api.workspaces.moveProject);
  const setShareToken = useMutation(api.projects.setShareToken);
  const [copied, setCopied] = useState<"app" | "web" | null>(null);
  const invite = useMutation(api.invites.create);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteNote, setInviteNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const changeAccess = async (save: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await save();
    } catch {
      toast("Couldn’t update sharing. Check your access and try again.", { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const sendInvite = async () => {
    const email = inviteEmail.trim();
    if (!email || sending) return;
    setSending(true);
    const result = await invite({
      email,
      invitedBy: me._id,
      projectId: project._id,
      sessionToken: sessionToken(),
    }).catch(() => null);
    setSending(false);
    if (!result) {
      setInviteNote("Couldn’t send the invitation. Check your connection and try again.");
      return;
    }
    if (result.ok) {
      markFirst("invite");
      setInviteNote(
        isPrivate
          ? "Workspace invitation sent. The creator can grant private access once they join."
          : `Invitation sent with a link to ${project.name}.`
      );
      setInviteEmail("");
    } else {
      setInviteNote(
        result.reason === "already_member"
          ? "They already have an account. Check workspace membership and project access."
          : result.reason === "already_invited"
            ? "An invitation is already pending."
            : "That doesn't look like an email address."
      );
    }
  };
  const isCreator = project.createdBy === me._id;
  const myWorkspaces = useQuery(
    api.workspaces.mine,
    open && isCreator ? { userId: me._id, sessionToken: sessionToken() } : "skip"
  );
  const wrapRef = useRef<HTMLDivElement>(null);
  useClickOutside(wrapRef, () => setOpen(false), open);
  const publicSite = usePublicSiteUrl();
  const suffix = nav.threadId ? `?thread=${encodeURIComponent(nav.threadId)}` : "";
  const shareUrl = project.shareToken ? `${publicSite}/g/${project.shareToken}${suffix}` : null;
  const args = { projectId: project._id, userId: me._id, sessionToken: sessionToken() };
  const copiedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(copiedTimer.current), []);
  const copy = async (kind: "app" | "web", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      toast("Couldn’t copy the link. Allow clipboard access and try again.", { tone: "error" });
      return;
    }
    markFirst("share");
    setCopied(kind);
    clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(null), 1500);
  };

  const memberIds = project.memberIds ?? [];
  const isPrivate = project.visibility === "private";
  const toggleMember = (userId: Id<"users">) => {
    const next = memberIds.includes(userId) ? memberIds.filter((id) => id !== userId) : [...memberIds, userId];
    const members = new Set(users.map((u) => u._id));
    void changeAccess(() => setMembers({ ...args, memberIds: next.filter((id) => members.has(id)) }));
  };

  return (
    <div style={{ position: "relative" }} ref={wrapRef}>
      {/* The project chrome's one ember action, labelled like the site's calls
          to action; it stays pressed while the popover is open. */}
      <button
        className="btn primary share-btn"
        aria-expanded={open}
        title={
          shareUrl && !project.archivedAt ? "Anyone with the web link can view and comment" : "Share this project"
        }
        onClick={() => setOpen(!open)}
      >
        <Icon name="share" />
        Share
      </button>
      {open && (
        <div className="titlebar-popover">
          <PopSection label="Links" />
          <button
            className="link-row"
            onClick={() =>
              copy(
                "app",
                buildDeepLink({
                  projectId: nav.projectId,
                  view: nav.view,
                  frameId: nav.frameId,
                  threadId: nav.threadId,
                })
              )
            }
          >
            <Icon name={copied === "app" ? "check" : "link"} />
            <span className="lr-text">
              <span className="lr-title">
                {copied === "app" ? "Copied" : nav.threadId ? "Copy thread link" : "Copy app link"}
              </span>
              <span className="lr-sub">Opens in Commons for members with access.</span>
            </span>
          </button>
          {shareUrl ? (
            <div className="share-link-row">
              <button
                className="link-row"
                disabled={!!project.archivedAt || busy}
                onClick={() => void copy("web", shareUrl)}
              >
                <Icon name={copied === "web" ? "check" : "link"} />
                <span className="lr-text">
                  <span className="lr-title">
                    {copied === "web" ? "Copied" : nav.threadId ? "Copy web link to thread" : "Copy web link"}
                  </span>
                  <span className="lr-sub">
                    {project.archivedAt
                      ? "Guest access is paused while archived."
                      : "Anyone with the link can view the project and comment."}
                  </span>
                </span>
              </button>
              {isCreator && (
                <button
                  className="btn ghost quiet-action"
                  disabled={busy}
                  title="Stop guest access immediately"
                  onClick={() => void changeAccess(() => setShareToken({ ...args, enable: false }))}
                >
                  Revoke
                </button>
              )}
            </div>
          ) : isCreator && !project.archivedAt ? (
            <button
              className="link-row"
              disabled={busy}
              onClick={() => void changeAccess(() => setShareToken({ ...args, enable: true }))}
            >
              <Icon name="share" />
              <span className="lr-text">
                <span className="lr-title">Create web link</span>
                <span className="lr-sub">Anyone with the link will be able to view the project and comment.</span>
              </span>
            </button>
          ) : (
            <div className="hint" style={{ padding: "0 14px 8px" }}>
              {project.archivedAt
                ? "Guest access is paused while archived."
                : "The project creator can enable a web link."}
            </div>
          )}
          <PopSection label="Invite" />
          <div className="reveal-form" style={{ paddingTop: 0 }}>
            {/* ID-11: an invite sent from here carries this project — the
                email deep-links into this canvas and acceptance lands in its
                workspace, so "come see this" is one send, not a tour. */}
            <div className="reveal-form-row">
              <input
                aria-label="Teammate email"
                type="email"
                disabled={sending}
                placeholder="teammate@company.com"
                value={inviteEmail}
                onChange={(e) => {
                  setInviteEmail(e.target.value);
                  setInviteNote(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void sendInvite();
                }}
              />
              <button className="btn" disabled={sending || !inviteEmail.trim()} onClick={() => void sendInvite()}>
                {sending ? "Sending…" : "Invite"}
              </button>
            </div>
            {inviteNote && (
              <span className="hint" role="status">
                {inviteNote}
              </span>
            )}
          </div>
          {isCreator && (
            <>
              <PopSection label="Access" />
              <div style={{ padding: "0 14px 10px" }}>
                <div className="seg" style={{ display: "flex", marginBottom: 8 }}>
                  <button
                    className={!isPrivate ? "on" : ""}
                    style={{ flex: 1 }}
                    disabled={busy}
                    aria-pressed={!isPrivate}
                    onClick={() => void changeAccess(() => setVisibility({ ...args, visibility: "team" }))}
                  >
                    Team
                  </button>
                  <button
                    className={isPrivate ? "on" : ""}
                    style={{ flex: 1 }}
                    disabled={busy}
                    aria-pressed={isPrivate}
                    onClick={() => void changeAccess(() => setVisibility({ ...args, visibility: "private" }))}
                  >
                    Private
                  </button>
                </div>
                {shareUrl && !project.archivedAt && (
                  <p className="hint access-note">
                    Private limits workspace access. Revoke the web link separately to stop guest access.
                  </p>
                )}
                {isPrivate ? (
                  <>
                    <div className="hint" style={{ marginBottom: 6 }}>
                      Choose who can view and comment.
                    </div>
                    {users
                      .filter((u) => u._id !== me._id)
                      .map((u) => (
                        <label key={u._id} className="member-row">
                          <input
                            type="checkbox"
                            disabled={busy}
                            checked={memberIds.includes(u._id)}
                            onChange={() => toggleMember(u._id)}
                          />
                          <span className="avatar" style={{ background: u.avatarColor }}>
                            {u.avatarUrl ? <img src={u.avatarUrl} alt="" /> : initials(u.name)}
                          </span>
                          {u.name}
                        </label>
                      ))}
                  </>
                ) : (
                  <div className="hint">Everyone in this workspace can see and comment.</div>
                )}
              </div>
              {myWorkspaces && myWorkspaces.length > 1 && (
                <div className="field-row">
                  <span className="hint">Workspace</span>
                  <span className="select-wrap">
                    <select
                      aria-label="Project workspace"
                      disabled={busy}
                      value={project.workspaceId ?? ""}
                      onChange={(e) => {
                        const workspaceId = e.target.value as Id<"workspaces">;
                        void changeAccess(() => moveProject({ ...args, workspaceId }));
                      }}
                    >
                      {myWorkspaces.map((w) => (
                        <option key={w._id} value={w._id}>
                          {w.name}
                          {w.kind === "personal" ? " (just you)" : ` (${w.members.length} members)`}
                        </option>
                      ))}
                    </select>
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
