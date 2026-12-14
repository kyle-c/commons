import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import type { Doc, Id } from "@commons/backend/convex/_generated/dataModel";
import { type AppCandidate, type RepoInspection } from "@commons/shared";
import type { Nav } from "../App";
import { initials, sessionToken } from "../lib/session";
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
import ScreenBrowser from "./ScreenBrowser";
import { getRecents } from "../lib/recents";
import { useSurfaceExclusivity } from "../lib/surfaces";
import { useClickOutside } from "../lib/useClickOutside";
import { useFlip } from "../lib/flip";

const FILTERS = {
  all: "All projects",
  pinned: "Pinned",
  discussions: "Open threads",
  archived: "Archived",
} as const;
const FILTER_ICONS = { all: "frames", pinned: "pin", discussions: "message", archived: "archive" };
const filterKeys = Object.keys(FILTERS) as ProjectFilter[];
const viewKey = "commons.projectLayout.";

function navigateCards(e: React.KeyboardEvent<HTMLElement>) {
  if (e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing || !e.key.startsWith("Arrow")) return;
  const target = e.target as HTMLElement;
  const fromSearch = target.matches(".library-search input");
  if (fromSearch ? e.key !== "ArrowDown" : !target.matches(".card-name")) return;
  const cards = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(".card-name:enabled"));
  const index = cards.indexOf(target as HTMLButtonElement);
  if (!cards.length || (!fromSearch && index === -1)) return;
  e.preventDefault();
  if (fromSearch) {
    cards[0].focus();
    return;
  }
  const dir = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 1;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    cards[index + dir]?.focus();
    return;
  }
  // Workspace rows may end early. In the adjacent visible row, aim for
  // the same column and clamp to the last project if it is shorter.
  const item = (i: number) => cards[i].closest<HTMLElement>(".project-card")!;
  const origin = item(index);
  let best: number | undefined;
  for (let i = index + dir; cards[i]; i += dir) {
    const candidate = item(i);
    if (candidate.offsetTop === origin.offsetTop) continue;
    if (best !== undefined && candidate.offsetTop !== item(best).offsetTop) break;
    if (
      best === undefined ||
      Math.abs(candidate.offsetLeft - origin.offsetLeft) < Math.abs(item(best).offsetLeft - origin.offsetLeft)
    )
      best = i;
  }
  if (best !== undefined) cards[best].focus();
}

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
      toast("Couldn’t add that folder. Check the repo and your connection, then try again.", {
        tone: "error",
      });
    } finally {
      setAdding(false);
    }
  };

  const [query, setQuery] = useState(library.current.query);
  const [filter, setFilter] = useState<ProjectFilter>(library.current.filter);
  const [order, setOrder] = useState<ProjectOrder>(library.current.order);
  const [status, setStatus] = useState(library.current.status);
  const [workspace, setWorkspace] = useState(library.current.workspace);
  const [layout, setLayout] = useState<"grid" | "list">(() => {
    try {
      return localStorage.getItem(viewKey + me._id) === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  const [preview, setPreview] = useState<Id<"projects">>();
  const previewProject = preview && projects?.find((p) => p._id === preview);
  const [picker, setPicker] = useState(false);
  const createRef = useRef<HTMLDivElement>(null);
  useClickOutside(createRef, () => setPicker(false), picker);
  useSurfaceExclusivity("create-project", picker, () => setPicker(false));
  const grid = useRef<HTMLElement>(null);
  const chooseLayout = (mode: "grid" | "list") => {
    setLayout(mode);
    try {
      localStorage.setItem(viewKey + me._id, mode);
    } catch {
      /* In memory only. */
    }
  };
  const chooseWorkspace = (id: string) => {
    setWorkspace(id);
    reset();
    if (grid.current) grid.current.scrollTop = 0;
  };
  const activeWorkspace = workspaces.find((w) => w._id === workspace);
  // A collaborator can lose access while a different tab is open.
  useEffect(() => {
    if (workspace && workspaces.length && !activeWorkspace) setWorkspace("");
  }, [workspace, workspaces.length, activeWorkspace]);
  const openProject = useCallback(
    (nav: Nav) => {
      if (nav.screen === "project") library.current.returnTo = nav.projectId;
      setNav(nav);
    },
    [library, setNav]
  );
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!grid.current || !projects) return;
    if (!restored.current) {
      grid.current.scrollTop = library.current.scrollTop;
      const previous = library.current.returnTo;
      if (previous) {
        const card = Array.from(grid.current.querySelectorAll<HTMLElement>("[data-flip-id]")).find(
          (el) => el.dataset.flipId === previous
        );
        card?.querySelector<HTMLButtonElement>(".card-name")?.focus({ preventScroll: true });
      }
      restored.current = true;
    }
    library.current = { query, filter, status, order, workspace, scrollTop: grid.current.scrollTop };
  }, [projects, query, filter, status, order, workspace, library]);
  const search = useRef<HTMLInputElement>(null);
  const filtered = !!query.trim() || !!status || filter !== "all";
  const reset = () => {
    setFilter("all");
    setStatus("");
    setQuery("");
  };
  useEffect(
    () => registerShortcut("/", () => search.current?.focus(), { description: "Filter projects" }),
    []
  );
  useEffect(
    () =>
      registerShortcut("v", () => chooseLayout(layout === "grid" ? "list" : "grid"), {
        description: "Switch gallery and list",
      }),
    [layout, me._id]
  );
  useEffect(() => {
    const previewButton = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("button, a") && !target.matches(".card-name")) return;
      const card = target.closest(".project-card") ?? grid.current?.querySelector(".project-card:hover");
      return card?.querySelector<HTMLButtonElement>(".quick-look");
    };
    return registerShortcut("space", (e) => previewButton(e)?.click(), {
      description: "Preview a project’s screens",
      when: (e) => !e.repeat && !!previewButton(e),
    });
  }, []);
  const recents = useMemo(() => {
    const visible = new Map((projects ?? []).filter((p) => !p.archivedAt).map((p) => [String(p._id), p]));
    return getRecents(me._id)
      .flatMap((r) => visible.get(r.id) ?? [])
      .slice(0, 5);
  }, [projects, me._id]);
  const { sections, counts } = useMemo(
    () => projectLibrary(projects ?? [], workspaces, query, filter, status, order, workspace),
    [projects, workspaces, query, filter, status, order, workspace]
  );
  useFlip(
    layout +
      sections
        .map((s) =>
          [
            s.key,
            collapsedSections[s.key] && !filtered ? "folded" : s.projects.map((p) => p._id).join(","),
          ].join("-")
        )
        .join("|")
  );

  const review = useMemo(
    () =>
      (projects ?? [])
        .filter(
          (p) => !p.archivedAt && (!workspace || p.workspaceId === workspace) && p.newThreadsSinceVisit > 0
        )
        .sort((a, b) => b.lastActivityAt - a.lastActivityAt),
    [projects, workspace]
  );
  const isDesktop = !!window.commons;
  const createTargets = activeWorkspace ? [activeWorkspace] : workspaces;
  const addLabel = isDesktop ? (adding ? "Inspecting…" : "New project") : "GitHub";
  const createButton = (workspaceId: string, primary = false, inMenu = false) => {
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
        onClick={() => {
          setPicker(false);
          void addProject(workspace._id);
        }}
      >
        <Icon name={isDesktop ? "plus" : "branch"} size={15} />
        {inMenu ? workspace.name : label}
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
      <div className="library-shell">
        <aside className="library-rail" aria-label="Project navigation">
          <div className="rail-scroll">
            <nav className="library-filters" aria-label="Project collections">
              {filterKeys.map((key) => (
                <button
                  key={key}
                  aria-pressed={filter === key}
                  onClick={() => {
                    setFilter(key);
                    if (grid.current) grid.current.scrollTop = 0;
                  }}
                >
                  <Icon name={FILTER_ICONS[key]} size={17} />
                  {FILTERS[key]} <span className="rail-count">{projects ? counts[key] : ""}</span>
                </button>
              ))}
            </nav>
            {!!workspaces.length && (
              <nav className="rail-workspaces" aria-label="Filter by workspace">
                <h2>Workspaces</h2>
                <button aria-pressed={!workspace} onClick={() => chooseWorkspace("")}>
                  <Icon name="layers" size={17} /> All workspaces
                </button>
                {workspaces.map((w) => (
                  <button
                    key={w._id}
                    aria-pressed={workspace === w._id}
                    title={w.name}
                    onClick={() => chooseWorkspace(w._id)}
                  >
                    <span className="workspace-initial" aria-hidden>
                      {initials(w.name).slice(0, 1)}
                    </span>
                    <span className="rail-label">{w.name}</span>
                  </button>
                ))}
              </nav>
            )}
            {!!recents.length && (
              <nav className="rail-recent" aria-label="Recently opened projects">
                <h2>Recently opened</h2>
                {recents.map((p) => {
                  const image = p.coverUrl || p.coverScreens[0]?.url;
                  return (
                    <button
                      key={p._id}
                      title={p.name}
                      onClick={() => openProject({ screen: "project", projectId: p._id, view: "canvas" })}
                    >
                      {image ? <img alt="" src={image} /> : <Icon name="folder" />}
                      <span className="rail-label">{p.name}</span>
                    </button>
                  );
                })}
              </nav>
            )}
          </div>
          <button
            className="rail-help"
            onClick={() =>
              window.dispatchEvent(new CustomEvent("commons:menu", { detail: { type: "shortcuts" } }))
            }
          >
            <Icon name="keyboard" size={17} /> Keyboard shortcuts <kbd>?</kbd>
          </button>
        </aside>
        <main
          className={`home layout-${layout}`}
          onKeyDown={navigateCards}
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
            <h1>{activeWorkspace && filter === "all" ? activeWorkspace.name : FILTERS[filter]}</h1>
            {!!projects?.length && !!createTargets.length && (
              <div className="new-project" ref={createRef}>
                {createTargets.length === 1 ? (
                  createButton(createTargets[0]._id, true)
                ) : (
                  <>
                    <button
                      className="btn primary"
                      aria-expanded={picker}
                      disabled={adding}
                      onClick={() => setPicker(!picker)}
                    >
                      <Icon name={isDesktop ? "plus" : "branch"} />
                      {addLabel}
                      <Icon name="chevron" size={13} />
                    </button>
                    {picker && (
                      <div className="workspace-picker">
                        <strong>Choose a workspace</strong>
                        {workspaces.map((w) => (
                          <div key={w._id}>{createButton(w._id, false, true)}</div>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          <div className="library-mobile">
            <select
              aria-label="Project collection"
              value={filter}
              onChange={(e) => setFilter(e.target.value as ProjectFilter)}
            >
              {filterKeys.map((key) => (
                <option key={key} value={key}>
                  {FILTERS[key]} ({counts[key]})
                </option>
              ))}
            </select>
            <select
              aria-label="Workspace"
              value={workspace}
              onChange={(e) => chooseWorkspace(e.target.value)}
            >
              <option value="">All workspaces</option>
              {workspaces.map((w) => (
                <option value={w._id} key={w._id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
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
              <span className="spacer" />
              <label className="library-control">
                <Icon name="sliders" size={15} />
                {STATUSES[status as keyof typeof STATUSES] ?? "All statuses"}
                <Icon name="chevron" size={12} />
                <select
                  aria-label="Filter by status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                >
                  <option value="">All statuses</option>
                  {Object.entries(STATUSES).map(([value, label]) => (
                    <option value={value} key={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="library-control">
                <Icon name="sort" size={15} />
                {order === "name"
                  ? "Name A–Z"
                  : order === "threads"
                    ? "Most threads"
                    : filter === "archived"
                      ? "Recently archived"
                      : "Recent activity"}
                <Icon name="chevron" size={12} />
                <select
                  aria-label="Sort projects"
                  value={order}
                  onChange={(e) => setOrder(e.target.value as ProjectOrder)}
                >
                  <option value="recent">
                    {filter === "archived" ? "Recently archived" : "Recent activity"}
                  </option>
                  <option value="name">Name A–Z</option>
                  <option value="threads">Most threads</option>
                </select>
              </label>
              <div className="layout-switch" role="group" aria-label="Project layout">
                {(["grid", "list"] as const).map((mode) => (
                  <button
                    key={mode}
                    aria-label={mode === "grid" ? "Gallery view" : "List view"}
                    title={mode === "grid" ? "Gallery (V)" : "List (V)"}
                    aria-pressed={layout === mode}
                    onClick={() => chooseLayout(mode)}
                  >
                    <Icon name={mode === "grid" ? "frames" : "list"} />
                  </button>
                ))}
              </div>
            </div>
          )}
          <GitSetupBanner
            me={me}
            probeRemote={projects?.find((p) => p.gitRemote && !p.archivedAt)?.gitRemote}
          />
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
                        openProject({
                          screen: "project",
                          projectId: p._id,
                          view: "canvas",
                          threadId: p.newThreadId,
                        })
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
                      ? workspace
                        ? "No active projects here"
                        : "All projects are archived"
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
                        : counts.archived
                          ? "Open the archive to restore a project."
                          : "Add a project to this workspace or explore all workspaces."}
                  </p>
                  <button
                    className="btn"
                    onClick={() =>
                      filtered ? reset() : counts.archived ? setFilter("archived") : chooseWorkspace("")
                    }
                  >
                    {filtered ? "Clear filters" : counts.archived ? "View archive" : "All workspaces"}
                  </button>
                </section>
              )}
              {sections.map((section) => {
                if (!section.projects.length) return null;
                const collapsible = !workspace && !filtered && workspaces.length > 1;
                const folded = collapsible && !!collapsedSections[section.key];
                return (
                  <section key={section.key} className="workspace-section">
                    {!workspace && workspaces.length > 1 && (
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
                      </div>
                    )}
                    {!folded && !!section.projects.length && (
                      <div className="project-grid">
                        {section.projects.map((p) => (
                          <ProjectCard
                            key={p._id}
                            project={p}
                            userId={me._id}
                            setNav={openProject}
                            onPreview={setPreview}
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
      </div>
      {previewProject && (
        <ScreenBrowser
          project={previewProject}
          userId={me._id}
          initialFrame={previewProject.coverScreens[0]?.frameId}
          onOpen={openProject}
          onClose={() => setPreview(undefined)}
        />
      )}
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
