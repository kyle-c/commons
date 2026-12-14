import { SESSION_STORAGE_KEY } from "@commons/shared";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import { useAgentMirror } from "./agents/useAgentMirror";
import type { Doc, Id } from "@commons/backend/convex/_generated/dataModel";
import SignIn from "./views/SignIn";
import GuestView from "./views/GuestView";
import type { LibraryView } from "./lib/projectLibrary";
import ProjectList from "./views/ProjectList";
import ProjectView from "./views/ProjectView";
import Welcome from "./views/Welcome";
import { setFirstsUser } from "./lib/firsts";
import ShortcutsHelp from "./views/ShortcutsHelp";
import UpdateChip from "./views/UpdateChip";
import CommandPalette from "./views/CommandPalette";
import { clearStoredSession, getStoredSession, type StoredSession } from "./lib/session";
import { getRecents } from "./lib/recents";
import { applyStoredPreviewAppearance } from "./lib/previewAppearance";
import { initPanelGlow } from "./lib/panelGlow";
import { playServerDown, playServerUp } from "./lib/sounds";
import { loadTabs, saveTabs, type ProjectTab } from "./lib/tabs";
import TabBar from "./components/TabBar";

export type Nav =
  | { screen: "home" }
  | {
      screen: "project";
      projectId: Id<"projects">;
      view: "canvas" | "prototype" | "flow";
      frameId?: Id<"frames">;
      threadId?: Id<"threads">;
    };

/**
 * A share link is served by the same bundle as the app, so the very first
 * decision is which of the two this is. Guest mode short-circuits everything
 * below it: no stored session is read, no tabs are restored, and no sign-in is
 * ever shown, because the token in the path is the entire credential.
 */
function guestToken(): string | null {
  const path = window.location.pathname;
  if (!path.startsWith("/g/")) return null;
  const token = path.slice("/g/".length).replace(/\/+$/, "");
  return token || null;
}

export default function App() {
  const shareToken = guestToken();
  if (shareToken) return <GuestView shareToken={shareToken} />;

  return <Account />;
}

function Account() {
  const [session, setSession] = useState(getStoredSession);
  const me = useQuery(api.auth.validate, session ? { sessionToken: session.token } : "skip");
  const touch = useMutation(api.auth.touch);
  const signOut = useMutation(api.auth.signOut);
  // Keep a link that arrived while credentials were being validated.
  const [link, setLink] = useState<Nav | null>(null);
  useEffect(
    () =>
      window.commons?.onDeepLink((next) =>
        setLink({
          screen: "project",
          projectId: next.projectId as Id<"projects">,
          view: next.view,
          frameId: next.frameId as Id<"frames"> | undefined,
          threadId: next.threadId as Id<"threads"> | undefined,
        })
      ),
    []
  );
  const clearNavigation = () => {
    setFirstsUser("");
    window.commons?.setMenuRecents([]);
    setLink(null);
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  };
  const reset = () => {
    clearStoredSession();
    clearNavigation();
    setSession(null);
  };
  useEffect(() => {
    const syncSession = (event: StorageEvent) => {
      if (event.key !== SESSION_STORAGE_KEY && event.key !== null) return;
      const current = getStoredSession();
      if (current?.token === session?.token) return;
      clearNavigation();
      setSession(current);
    };
    window.addEventListener("storage", syncSession);
    return () => window.removeEventListener("storage", syncSession);
  }, [session]);
  useEffect(() => {
    if (session && me === null && getStoredSession()?.token === session.token) reset();
  }, [session, me]);
  useEffect(() => {
    if (session) void touch({ sessionToken: session.token }).catch(() => {});
  }, [session, touch]);

  if (session && me === undefined) return <div className="center-screen hint">Opening Commons…</div>;
  if (!session || !me) return <SignIn onSignedIn={setSession} />;
  return (
    <Workspace
      key={me._id}
      me={me}
      session={session}
      link={link}
      doSignOut={() => {
        void signOut({ sessionToken: session.token }).catch(() => {});
        reset();
      }}
    />
  );
}

// Mount navigation only after identity has been verified. Changing accounts
// drops the previous user's in-memory tabs, selections and event listeners.
function Workspace({
  me,
  session,
  link,
  doSignOut,
}: {
  me: Doc<"users">;
  session: StoredSession;
  link: Nav | null;
  doSignOut: () => void;
}) {
  useLayoutEffect(() => {
    setFirstsUser(me._id);
    return () => setFirstsUser("");
  }, [me._id]);
  useAgentMirror(me._id, session.token);
  // Preserve the library when jumping into a project, without leaving
  // the grid or its subscriptions mounted behind the canvas.
  const library = useRef<LibraryView>({ query: "", filter: "all", status: "", order: "recent", workspace: "", scrollTop: 0 });
  const [stored] = useState(() => loadTabs(me._id));
  const [nav, setNavState] = useState<Nav>(() => {
    if (link) return link;
    // Browser links target app state via the hash (#p=<id>&view=…&thread=…);
    // the desktop app uses commons:// deep links instead.
    const params = new URLSearchParams(window.location.hash.slice(1));
    const projectId = params.get("p");
    if (projectId) {
      return {
        screen: "project",
        projectId: projectId as Id<"projects">,
        view: params.get("view") === "prototype" ? "prototype" : params.get("view") === "flow" ? "flow" : "canvas",
        threadId: (params.get("thread") as Id<"threads">) ?? undefined,
        frameId: (params.get("frame") as Id<"frames">) ?? undefined,
      };
    }
    // No deep link: land on the last active tab from the previous session.

    if (stored.active !== "home") {
      return { screen: "project", projectId: stored.active as Id<"projects">, view: "canvas" };
    }
    return { screen: "home" };
  });

  // Open-project tabs (Figma-style). Tabs are navigation state only: the
  // active tab mounts, background tabs are just entries. Each tab remembers
  // its own view/frame/thread so switching back lands where you left.
  const [tabs, setTabs] = useState<ProjectTab[]>(() => {
    if (nav.screen !== "project" || stored.tabs.some((tab) => tab.id === nav.projectId)) return stored.tabs;
    return [
      ...stored.tabs,
      { id: nav.projectId, name: getRecents(me._id).find((r) => r.id === nav.projectId)?.name ?? "Project" },
    ];
  });
  const navRef = useRef(nav);
  navRef.current = nav;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const navByTabRef = useRef<Record<string, Nav>>({});
  const activeId = nav.screen === "project" ? (nav.projectId as string) : "home";

  const setNav = (next: Nav | ((prev: Nav) => Nav)) => {
    const prev = navRef.current;
    const resolved = typeof next === "function" ? next(prev) : next;
    if (prev.screen === "project") navByTabRef.current[prev.projectId] = prev;
    if (resolved.screen === "project") {
      const id = resolved.projectId as string;
      setTabs((t) =>
        t.some((tab) => tab.id === id)
          ? t
          : [...t, { id, name: getRecents(me._id).find((r) => r.id === id)?.name ?? "Project" }]
      );
    }
    setNavState(resolved);
  };

  const selectTab = (id: string) => {
    if (id === "home") setNav({ screen: "home" });
    else setNav(navByTabRef.current[id] ?? { screen: "project", projectId: id as Id<"projects">, view: "canvas" });
  };

  const closeTab = (id: string) => {
    const current = tabsRef.current;
    const index = current.findIndex((t) => t.id === id);
    setTabs(current.filter((t) => t.id !== id));
    delete navByTabRef.current[id];
    if (navRef.current.screen === "project" && navRef.current.projectId === id) {
      const neighbor = current[index + 1] ?? current[index - 1];
      if (neighbor) selectTab(neighbor.id);
      else setNav({ screen: "home" });
    }
  };

  const cycleTab = (dir: 1 | -1) => {
    const order = ["home", ...tabsRef.current.map((t) => t.id)];
    const from = navRef.current.screen === "project" ? (navRef.current.projectId as string) : "home";
    const i = order.indexOf(from);
    selectTab(order[(i + dir + order.length) % order.length]);
  };

  useEffect(() => saveTabs(me._id, tabs, activeId), [me._id, tabs, activeId]);

  // Cursor-following warmth on panels and popovers (one delegated listener).
  useEffect(() => initPanelGlow(), []);

  // Server sounds live at the app root, not in a view: ports start and stop
  // while any screen is showing (grace-timer releases, archive stops), and
  // the sound belongs to the event, not to whichever panel happens to be
  // open. Only true transitions speak — up when a server reaches ready,
  // down when a *ready* server stops. A cancelled start and an error both
  // stay silent: nothing succeeded, so there is nothing to announce.
  useEffect(() => {
    if (!window.commons?.onDevServerStatus) return;
    const prev = new Map<string, string>();
    return window.commons.onDevServerStatus((repoPath, status) => {
      const was = prev.get(repoPath);
      prev.set(repoPath, status.state);
      if (status.state === "ready" && was !== "ready") playServerUp();
      // Any known live state → stopped speaks: stopping a server that was
      // still starting is as deliberate as stopping a ready one. Unknown →
      // stopped stays silent (state that was already history at subscribe).
      else if (status.state === "stopped" && (was === "ready" || was === "starting")) playServerDown();
    });
  }, []);

  // ⌃Tab / ⌃⇧Tab and ⌘⇧[ / ⌘⇧] cycle tabs (the browser/Figma idiom; ⌘1/⌘2
  // stay with Canvas/Prototype).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector("dialog[open]")) return;
      if (e.ctrlKey && !e.metaKey && e.key === "Tab") {
        e.preventDefault();
        cycleTab(e.shiftKey ? -1 : 1);
      } else if (e.metaKey && e.shiftKey && (e.key === "[" || e.key === "{" || e.key === "]" || e.key === "}")) {
        e.preventDefault();
        cycleTab(e.key === "[" || e.key === "{" ? -1 : 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tabStrip = <TabBar tabs={tabs} active={activeId} onSelect={selectTab} onClose={closeTab} />;
  useEffect(() => {
    if (link && link !== navRef.current) setNav(link);
  }, [link]);

  // Native menu bar: navigation actions land here; view-local ones (zoom,
  // overlays) re-broadcast as window events for whichever surface is mounted.
  useEffect(() => {
    applyStoredPreviewAppearance();
    if (!window.commons) return;
    window.commons.setMenuRecents(getRecents(me._id));
    return window.commons.onMenuAction((action) => {
      switch (action.type) {
        case "new-project":
          setNav({ screen: "home" });
          break;
        case "open-project":
          setNav({ screen: "project", projectId: action.projectId as Id<"projects">, view: "canvas" });
          break;
        case "set-view":
          setNav((prev) =>
            prev.screen === "project" ? { screen: "project", projectId: prev.projectId, view: action.view } : prev
          );
          break;
        case "cycle-tab":
          cycleTab(action.dir);
          break;
        default:
          window.dispatchEvent(new CustomEvent("commons:menu", { detail: action }));
      }
    });
  }, []);

  if (nav.screen === "project") {
    return (
      <>
        <ShortcutsHelp />
        <ProjectView
          key={nav.projectId}
          me={me}
          nav={nav}
          setNav={setNav}
          tabStrip={tabStrip}
          onProjectName={(id, name) => setTabs((t) => t.map((x) => (x.id === id ? { ...x, name } : x)))}
          onSignOut={doSignOut}
        />
        <UpdateChip />
      </>
    );
  }

  return (
    <>
      <ProjectList library={library} me={me} setNav={setNav} onSignOut={doSignOut} tabStrip={tabStrip} />
      <ShortcutsHelp />
      <Welcome me={me} />
      <CommandPalette me={me} setNav={setNav} />
      <UpdateChip />
    </>
  );
}
