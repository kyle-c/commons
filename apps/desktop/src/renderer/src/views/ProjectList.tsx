import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import type { Doc, Id } from "@commons/backend/convex/_generated/dataModel";
import { type AppCandidate, type RepoInspection } from "@commons/shared";
import type { Nav } from "../App";
import { sessionToken } from "../lib/session";
import { toast } from "../lib/toast";
import { layoutFrames } from "../lib/frameLayout";
import GitSetupBanner from "./GitSetupBanner";
import { useMachineId } from "../lib/machine";
import ServersMenu from "./ServersMenu";
import WorkspacesMenu from "./WorkspacesMenu";
import Team from "./Team";
import Inbox from "./Inbox";
import AccountMenu from "./AccountMenu";
import Icon from "../components/icons";
import ProjectCard from "../components/ProjectCard";
import { registerShortcut } from "../lib/shortcuts";
import {
  projectLibrary,
  STATUSES,
  type LibraryView,
  type ProjectFilter,
  type ProjectOrder,
} from "../lib/projectLibrary";
import { makeThumb, uploadBlob } from "../lib/thumbs";
import { AppChoice } from "./AppChoice";
import GettingStarted from "./GettingStarted";
import { useFlip } from "../lib/flip";

const FILTERS = { all: "All", pinned: "Pinned", discussions: "Open threads", archived: "Archived" } as const;

export default function ProjectList({
  me,
  setNav,
  onSignOut,
  tabStrip,
  library,
}: {
  library: React.MutableRefObject<LibraryView>;
  me: Doc<"users">;
  setNav: (nav: Nav) => void;
  onSignOut: () => void;
  /** The open-project tab strip (App owns the tab state). */
  tabStrip?: React.ReactNode;
}) {
  const projects = useQuery(api.projects.listWithActivity, { userId: me._id, sessionToken: sessionToken() });
  const machineId = useMachineId();
  const workspaces = useQuery(api.workspaces.mine, { userId: me._id, sessionToken: sessionToken() }) ?? [];
  const create = useMutation(api.projects.create);
  const linkRepo = useMutation(api.repoLinks.link);
  const setCover = useMutation(api.projects.setCover);
  // Collapsed workspace sections — per machine, survives restarts. A live
  // search overrides collapse so matches can never hide.
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(`commons.collapsedWorkspaces.${me._id}`) ?? "{}");
    } catch {
      return {};
    }
  });
  const toggleSection = (key: string) => {
    setCollapsedSections((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(`commons.collapsedWorkspaces.${me._id}`, JSON.stringify(next));
      } catch {
        /* In-memory only. */
      }
      return next;
    });
  };
  const generateUploadUrl = useMutation(api.comments.generateUploadUrl);
  const attachFrameThumb = useMutation(api.projects.attachFrameThumb);
  // Screens captured before thumbnails existed come down full size. Shrink
  // each one once, quietly and one at a time, so the next visit is light.
  const thumbed = useRef(new Set<string>());
  useEffect(() => {
    const todo = (projects ?? []).flatMap((p) =>
      p.coverScreens.filter((s) => s.thumbFrom && s.url && !thumbed.current.has(s.frameId))
    );
    if (todo.length === 0) return;
    let stopped = false;
    void (async () => {
      for (const screen of todo) {
        if (stopped || !screen.url || !screen.thumbFrom) return;
        thumbed.current.add(screen.frameId);
        try {
          const full = await fetch(screen.url).then((r) => (r.ok ? r.blob() : null));
          const thumb = full && (await makeThumb(full));
          if (!thumb) continue;
          const uploaded = await uploadBlob(
            await generateUploadUrl({ userId: me._id, sessionToken: sessionToken() }),
            thumb
          );
          if (!uploaded) continue;
          await attachFrameThumb({
            frameId: screen.frameId,
            fromStorageId: screen.thumbFrom,
            thumbStorageId: uploaded,
            userId: me._id,
            sessionToken: sessionToken(),
          });
        } catch {
          // The card already shows the full capture; a later visit tries again.
        }
      }
    })();
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects]);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const coverTarget = useRef<Id<"projects"> | null>(null);
  const chooseCover = useCallback((id: Id<"projects">) => {
    coverTarget.current = id;
    coverInputRef.current?.click();
  }, []);
  const uploadCover = async (file: File) => {
    const projectId = coverTarget.current;
    if (!projectId) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 10 * 1024 * 1024) {
      toast("Choose a PNG, JPEG or WebP up to 10 MB.", { tone: "error" });
      return;
    }
    const viewer = { userId: me._id, sessionToken: sessionToken() };
    try {
      const storageId = await uploadBlob(await generateUploadUrl(viewer), file);
      if (!storageId) throw new Error("Upload failed");
      await setCover({ ...viewer, projectId, storageId });
    } catch {
      toast("The cover couldn’t be saved. Check your connection and try again.", { tone: "error" });
    }
  };

  /**
   * Where each project's code sits on *this* machine, so archiving can stop
   * the server it left running.
   *
   * Leaving a project only releases its server on a grace timer, because
   * coming straight back is common and a five-minute-old server is instant.
   * Archiving is the opposite kind of act: it says this is finished. Waiting
   * out a grace period there means a port stays held by something the user has
   * explicitly put away, and the port viewer keeps listing it.
   *
   * Per machine by definition — a repoLink from another laptop points at a
   * path whose server is not the one running here.
   */
  const myRepoLinks =
    useQuery(api.repoLinks.mine, {
      userId: me._id,
      machineId: machineId ?? undefined,
      sessionToken: sessionToken(),
    }) ?? [];
  const stopServerFor = useCallback(
    (projectId: Id<"projects">) => {
      const link = myRepoLinks.find((row) => row.projectId === projectId);
      // Nothing running, no working copy here, or web build: all no-ops.
      if (link?.repoPath) void window.commons?.stopDevServer?.(link.repoPath).catch(() => {});
    },
    [myRepoLinks]
  );

  const [adding, setAdding] = useState(false);
  // A monorepo picked at creation time: the apps found, and the workspace the
  // project is destined for. Held here rather than resolved silently, because
  // one repo with a web app and a mobile app is two projects, not one.
  const [appChoice, setAppChoice] = useState<{
    workspaceId: Id<"workspaces">;
    apps: AppCandidate[];
    suggested: string;
  } | null>(null);

  const createFrom = async (inspection: RepoInspection, workspaceId: Id<"workspaces">) => {
    const projectId = await create({
      name: inspection.name,
      createdBy: me._id,
      sessionToken: sessionToken(),
      workspaceId,
      visibility: "team",
      gitRemote: inspection.gitRemote,
      framework: inspection.framework,
      brandColors: inspection.brandColors,
      frames: layoutFrames(inspection),
    });
    // The creator's working copy is the one we just inspected.
    await linkRepo({
      projectId,
      userId: me._id,
      repoPath: inspection.repoPath,
      machineId: machineId ?? undefined,
      sessionToken: sessionToken(),
    }).catch(() =>
      toast("Project created. Link this Mac’s folder from the project menu to start the preview.", {
        tone: "error",
      })
    );
    setAppChoice(null);
    setNav({ screen: "project", projectId, view: "canvas" });
  };

  const addProject = async (workspaceId: Id<"workspaces">) => {
    if (adding) return;
    if (!window.commons) {
      window.dispatchEvent(new CustomEvent("commons:github", { detail: workspaceId }));
      return;
    }
    setAdding(true);
    try {
      const inspection = await window.commons.pickRepo();
      if (!inspection) return;
      // inspectRepo already descends into a monorepo and adopts its best guess.
      // Ask before that guess becomes the project: the alternative is someone
      // expecting a phone app and getting six web pages with no explanation.
      const apps = await window.commons.listRepoApps(inspection.repoPath).catch(() => []);
      if (apps.length > 1) {
        setAppChoice({ workspaceId, apps, suggested: inspection.repoPath });
        return;
      }
      await createFrom(inspection, workspaceId);
    } catch {
      toast("Couldn’t add that folder. Check the repo and your connection, then try again.", { tone: "error" });
    } finally {
      setAdding(false);
    }
  };

  const [query, setQuery] = useState(library.current.query);
  const [filter, setFilter] = useState<ProjectFilter>(library.current.filter);
  const [order, setOrder] = useState<ProjectOrder>(library.current.order);
  const [status, setStatus] = useState(library.current.status);
  const grid = useRef<HTMLElement>(null);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!grid.current || !projects) return;
    if (!restored.current) {
      grid.current.scrollTop = library.current.scrollTop;
      restored.current = true;
    }
    library.current = { query, filter, status, order, scrollTop: grid.current.scrollTop };
  }, [projects, query, filter, status, order, library]);
  const search = useRef<HTMLInputElement>(null);
  const filtered = !!query.trim() || !!status || filter !== "all";
  const reset = () => {
    setFilter("all");
    setStatus("");
    setQuery("");
  };
  useEffect(() => registerShortcut("/", () => search.current?.focus(), { description: "Filter projects" }), []);
  const { sections, counts } = useMemo(
    () => projectLibrary(projects ?? [], workspaces, query, filter, status, order),
    [projects, workspaces, query, filter, status, order]
  );
  useFlip(
    sections
      .map((s) =>
        [s.key, collapsedSections[s.key] && !filtered ? "folded" : s.projects.map((p) => p._id).join(",")].join(
          "-"
        )
      )
      .join("|")
  );

  const review = useMemo(
    () =>
      (projects ?? [])
        .filter((p) => !p.archivedAt && p.newThreadsSinceVisit > 0)
        .sort((a, b) => b.lastActivityAt - a.lastActivityAt),
    [projects]
  );
  const isDesktop = !!window.commons;
  const createButton = (workspaceId: string, primary = false) => {
    const workspace = workspaces.find((w) => w._id === workspaceId);
    if (!workspace) return null;
    const label = isDesktop
      ? adding
        ? "Inspecting…"
        : "New project"
      : workspace.githubAccounts.length
        ? "Manage GitHub"
        : "Connect GitHub";
    return (
      <button
        className={`btn ${primary ? "primary" : "ghost"}`}
        title={`${label} · ${workspace.name}`}
        disabled={adding}
        onClick={() => void addProject(workspace._id)}
      >
        <Icon name={isDesktop ? "plus" : "branch"} size={15} />
        {label}
      </button>
    );
  };
  return (
    <div className="app">
      <div className="titlebar">
        {tabStrip}
        <span className="spacer" />
        <button
          className="btn ghost jump-trigger"
          aria-label="Jump to project"
          title="Jump to project (⌘K)"
          onClick={() => window.dispatchEvent(new Event("commons:palette"))}
        >
          <Icon name="search" />
          <span>Jump to…</span>
          <kbd>⌘K</kbd>
        </button>
        <ServersMenu
          me={me}
          onOpenProject={(projectId) => setNav({ screen: "project", projectId, view: "prototype" })}
        />
        <WorkspacesMenu me={me} />
        <Team me={me} />
        <Inbox me={me} setNav={setNav} />
        <AccountMenu me={me} onSignOut={onSignOut} />
      </div>
      <main
        className="home"
        ref={grid}
        onScroll={(e) => {
          library.current.scrollTop = e.currentTarget.scrollTop;
        }}
      >
        <input
          ref={coverInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void uploadCover(file);
          }}
        />
        <div className="home-header">
          <h1>Projects</h1>
          {!!projects?.length && (
            <div className="library-tools">
              <label className="library-search">
                <Icon name="search" size={15} />
                <input
                  ref={search}
                  type="search"
                  aria-label="Filter projects"
                  placeholder="Filter projects"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setQuery("");
                      e.currentTarget.blur();
                    }
                  }}
                />
                {!query && <kbd>/</kbd>}
              </label>
              <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">All statuses</option>
                {Object.entries(STATUSES).map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Sort projects"
                value={order}
                onChange={(e) => setOrder(e.target.value as ProjectOrder)}
              >
                <option value="recent">{filter === "archived" ? "Recently archived" : "Recent activity"}</option>
                <option value="name">Name A–Z</option>
                <option value="threads">Most threads</option>
              </select>
            </div>
          )}
        </div>
        <GitSetupBanner me={me} probeRemote={projects?.find((p) => p.gitRemote && !p.archivedAt)?.gitRemote} />
        {projects === undefined ? (
          <div className="project-grid" role="status" aria-label="Loading projects">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="project-card skeleton-card" aria-hidden>
                <div className="project-cover skeleton" />
                <div className="skeleton" style={{ height: 16, width: "55%", margin: 16 }} />
                <div className="skeleton" style={{ height: 12, width: "40%", marginLeft: 16 }} />
              </div>
            ))}
          </div>
        ) : !projects.length ? (
          <section className="empty-hero library-empty">
            <h2>Bring your first project to the canvas</h2>
            <p className="hint">
              {isDesktop
                ? "Choose a local repo to discover its screens and start reviewing together."
                : "Connect GitHub to bring deployed projects here, or open Commons on your Mac to add a local folder."}
            </p>
            {workspaces.map((w) => (
              <div key={w._id} className="library-create">
                {workspaces.length > 1 && <span>{w.name}</span>}
                {createButton(w._id, workspaces.length === 1)}
              </div>
            ))}
          </section>
        ) : (
          <>
            <div className="library-filters" role="group" aria-label="Project collections">
              {(Object.keys(FILTERS) as ProjectFilter[]).map((key) => (
                <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  {FILTERS[key]} <span>{counts[key]}</span>
                </button>
              ))}
            </div>
            {!filtered && counts.all > 0 && <GettingStarted me={me} hasProjects />}
            {!filtered && review.length > 0 && (
              <section className="review-strip">
                <strong>Since your last visit</strong>
                {review.map((p) => (
                  <button
                    key={p._id}
                    className="btn ghost"
                    title={`Review new threads in ${p.name}`}
                    onClick={() =>
                      setNav({ screen: "project", projectId: p._id, view: "canvas", threadId: p.newThreadId })
                    }
                  >
                    <Icon name="message" size={14} />
                    <span>{p.name}</span>
                    <b>{p.newThreadsSinceVisit > 200 ? "200+" : p.newThreadsSinceVisit} new</b>
                    <Icon name="next" size={12} />
                  </button>
                ))}
              </section>
            )}
            {!sections.length && (
              <section className="empty-hero library-empty" role="status">
                <h2>
                  {!filtered
                    ? "All projects are archived"
                    : query || status
                      ? "No matching projects"
                      : filter === "pinned"
                        ? "No pinned projects"
                        : filter === "archived"
                          ? "No archived projects"
                          : "No open threads"}
                </h2>
                <p className="hint">
                  {filter === "pinned" && !query && !status
                    ? "Pin a project from its cover to keep it close."
                    : filtered
                      ? "Try another filter or return to all projects."
                      : "Open the archive to restore a project."}
                </p>
                <button className="btn" onClick={() => (filtered ? reset() : setFilter("archived"))}>
                  {filtered ? "Show all projects" : "View archive"}
                </button>
                {!filtered &&
                  workspaces.map((w) => (
                    <div key={w._id} className="library-create">
                      {w.name}
                      {createButton(w._id)}
                    </div>
                  ))}
              </section>
            )}
            {sections.map((section) => {
              const collapsible = !filtered && sections.length > 1 && !!section.projects.length;
              const folded = collapsible && !!collapsedSections[section.key];
              return (
                <section key={section.key} className="workspace-section">
                  <div className="library-section-head">
                    <h2 className="workspace-heading">
                      {collapsible ? (
                        <button
                          className={`workspace-toggle ${folded ? "folded" : ""}`}
                          aria-expanded={!folded}
                          onClick={() => toggleSection(section.key)}
                        >
                          <Icon name="chevron" size={14} />
                          {section.name}
                        </button>
                      ) : (
                        section.name
                      )}
                    </h2>
                    <span className="ws-count">{section.projects.length}</span>
                    <span className="spacer" />
                    {!filtered && createButton(section.key)}
                  </div>
                  {!folded && !!section.projects.length && (
                    <div className="project-grid">
                      {section.projects.map((p) => (
                        <ProjectCard
                          key={p._id}
                          project={p}
                          userId={me._id}
                          setNav={setNav}
                          onCover={chooseCover}
                          stopServer={stopServerFor}
                        />
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </>
        )}
      </main>
      {appChoice && (
        <AppChoice
          apps={appChoice.apps}
          suggested={appChoice.suggested}
          onChoose={(inspection) => createFrom(inspection, appChoice.workspaceId)}
          onCancel={() => setAppChoice(null)}
        />
      )}
    </div>
  );
}
