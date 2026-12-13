import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import type { Doc, Id } from "@commons/backend/convex/_generated/dataModel";
import type { Nav } from "../App";
import type { ThreadWithMessages } from "../comments/types";
import Icon from "../components/icons";
import { sessionToken, timeAgo } from "../lib/session";
import { registerShortcut } from "../lib/shortcuts";
import { searchScore } from "../lib/search";
import { projectScore } from "../lib/projectLibrary";
import { claimSurface } from "../lib/surfaces";

type Props = {
  me: Doc<"users">;
  setNav: (nav: Nav) => void;
  projectId?: Id<"projects">;
  frames?: Doc<"frames">[];
  threads?: ThreadWithMessages[];
};
const scopes = {
  all: "All",
  projects: "Projects",
  screens: "Screens",
  threads: "Open threads",
  resolved: "Resolved",
};
type Scope = keyof typeof scopes;
type Result = { key: string; icon: string; title: string; detail: string; nav: Nav; score: number; time: number };

/** Reuse the already-loaded project data. Index messages only while searching. */
export default function CommandPalette(props: Props) {
  const [scope, setScope] = useState<Scope | null>(null);
  useEffect(() => {
    const open = (next: Scope) => {
      claimSurface("palette");
      setScope(next);
    };
    const show = () => open("all");
    const review = () => open("threads");
    window.addEventListener("commons:palette", show);
    const off = registerShortcut("k", show, {
      meta: true,
      description: props.projectId ? "Find projects, screens and threads" : "Jump to project",
    });
    const offReview = props.projectId
      ? registerShortcut("d", review, { description: "Browse discussions" })
      : undefined;
    if (props.projectId) window.addEventListener("commons:discussions", review);
    return () => {
      off();
      offReview?.();
      window.removeEventListener("commons:palette", show);
      window.removeEventListener("commons:discussions", review);
    };
  }, [props.projectId]);

  return scope && <SearchDialog {...props} initial={scope} close={() => setScope(null)} />;
}

function SearchDialog({
  me,
  setNav,
  projectId,
  frames,
  threads,
  initial,
  close,
}: Props & { initial: Scope; close: () => void }) {
  const [scope, setScope] = useState<Scope>(initial);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const showProjects = scope === "projects" || scope === "all";
  // Home already subscribes to these cards. Reuse that subscription there.
  const viewer = { userId: me._id, sessionToken: sessionToken() };
  const home = useQuery(api.projects.listWithActivity, !projectId && showProjects ? viewer : "skip");
  const jump = useQuery(api.projects.listForJump, projectId && showProjects ? viewer : "skip");
  const projects = projectId ? jump : home;
  const searching = !!query.trim();
  const loading = (showProjects && !projects) || (projectId && scope !== "projects" && (!frames || !threads));
  const results = useMemo(() => {
    const list: Result[] = [];
    if (showProjects)
      for (const p of projects ?? []) {
        if (p.archivedAt && !searching) continue;
        const score = projectScore(query, p);
        if (!score) continue;
        list.push({
          key: p._id,
          icon: p.archivedAt ? "archive" : p.pinned ? "pin" : "folder",
          title: p.name,
          score,
          time: p.lastActivityAt,
          detail: [p.workspaceName, p.archivedAt ? "Archived" : timeAgo(p.lastActivityAt) + " ago"]
            .filter(Boolean)
            .join(" · "),
          nav: { screen: "project", projectId: p._id, view: "canvas" },
        });
      }
    if (projectId && scope !== "projects") {
      const byId = new Map((frames ?? []).map((f) => [f._id, f]));
      if (scope === "screens" || (scope === "all" && searching))
        for (const f of frames ?? []) {
          const detail = [f.section, f.stateLabel, f.routePath].filter(Boolean).join(" · ");
          const score = searchScore(query, f.title, detail);
          if (!score) continue;
          list.push({
            key: f._id,
            icon: "frames",
            title: f.title,
            detail,
            score,
            time: 0,
            nav: { screen: "project", projectId, view: f.kind === "state" ? "flow" : "canvas", frameId: f._id },
          });
        }
      if (scope !== "screens")
        for (const t of threads ?? []) {
          if (scope !== "all" && !!t.resolvedAt !== (scope === "resolved")) continue;
          if (scope === "all" && t.resolvedAt && !searching) continue;
          const frame = t.frameId ? byId.get(t.frameId) : undefined;
          if (t.frameId && !frame) continue;
          const location = frame?.title ?? "Canvas";
          let score = 0;
          let title = "";
          let author = "";
          for (const m of t.messages) {
            const sender = m.author?.name ?? m.guestName ?? "Guest";
            const rank = searching ? searchScore(query, m.body, sender + " " + location) : 1;
            if (rank <= score) continue;
            score = rank;
            title = m.body;
            author = sender;
            if (!searching || rank === 5) break;
          }
          if (!score) continue;
          list.push({
            key: t._id,
            icon: t.resolvedAt ? "check" : "message",
            title: title || "Attachment",
            detail: [author, location, t.resolvedAt && "Resolved"].filter(Boolean).join(" · "),
            score,
            time: t.messages.at(-1)?._creationTime ?? t._creationTime,
            nav: {
              screen: "project",
              projectId,
              view: frame?.kind === "state" ? "flow" : "canvas",
              threadId: t._id,
            },
          });
        }
    }
    return list.sort((a, b) => b.score - a.score || b.time - a.time);
  }, [projectId, projects, threads, frames, scope, query, searching, showProjects]);

  const current = Math.max(0, Math.min(index, results.length - 1));
  const pick = (item: Result) => {
    close();
    setNav(item.nav);
  };
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    input.current?.focus();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    modal.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current, scope, query]);
  const chooseScope = (next: Scope) => {
    setScope(next);
    setIndex(0);
    input.current?.focus();
  };

  return (
    <dialog
      className="palette"
      ref={modal}
      aria-label="Jump to"
      onCancel={close}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) {
          e.preventDefault();
          close();
        }
      }}
    >
      <div>
        <div className="palette-field">
          <Icon name="search" size={18} />
          <input
            ref={input}
            role="combobox"
            aria-label="Search"
            aria-autocomplete="list"
            aria-expanded
            aria-controls="jump-results"
            aria-activedescendant={results.length ? `jump-${current}` : undefined}
            placeholder={projectId ? "Find a project, screen or comment…" : "Find a project or workspace…"}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                if (results.length)
                  setIndex((current + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
              } else if (e.key === "Enter" && results[current]) {
                e.preventDefault();
                pick(results[current]);
              }
            }}
          />
          <button className="btn ghost icon-btn" aria-label="Close search" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        {projectId && (
          <div className="palette-scopes" role="group" aria-label="Search in">
            {(Object.keys(scopes) as Scope[]).map((key) => (
              <button key={key} aria-pressed={scope === key} onClick={() => chooseScope(key)}>
                {scopes[key]}
              </button>
            ))}
          </div>
        )}
        <div
          className="palette-results"
          id="jump-results"
          role="listbox"
          aria-label="Results"
          aria-busy={!!loading}
        >
          {results.map((item, i) => (
            <button
              key={item.key}
              role="option"
              id={`jump-${i}`}
              tabIndex={-1}
              aria-selected={i === current}
              className={i === current ? "hl" : ""}
              onMouseMove={() => setIndex(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(item)}
            >
              <Icon name={item.icon} />
              <span className="palette-name">{item.title}</span>
              <span className="hint">{item.detail}</span>
            </button>
          ))}
        </div>
        {!results.length && (
          <div className="hint palette-empty" role="status">
            {loading
              ? "Searching…"
              : searching
                ? "No matches. Try a shorter search or another filter."
                : scope === "threads"
                  ? "No open threads. Press C on the canvas to start one."
                  : scope === "resolved"
                    ? "No resolved discussions yet."
                    : scope === "screens"
                      ? "No screens yet."
                      : "No active projects yet."}
          </div>
        )}
        <footer>
          <span role="status">
            {results.length} {results.length === 1 ? "result" : "results"}
          </span>
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> Move
          </span>
          <span>
            <kbd>↵</kbd> Open
          </span>
          <span>
            <kbd>esc</kbd> Close
          </span>
        </footer>
      </div>
    </dialog>
  );
}
