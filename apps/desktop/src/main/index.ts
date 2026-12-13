import { app, shell, BrowserWindow, ipcMain, dialog, nativeTheme } from "electron";
import path from "path";
import { isRendererDocument } from "./rendererTrust";
import { isWebUrl } from "@commons/shared";
import fs from "fs";
import { randomUUID } from "crypto";
import { execFile } from "child_process";
import { DEEP_LINK_PROTOCOL, parseAuthCallback, parseDeepLink } from "@commons/shared";
import type { AgentStartOptions, AnnotationGenerateRequest } from "@commons/shared";
import { discoverRouteLinks, inspectRepo, listRepoApps } from "./routeDiscovery";
import { surveyApp } from "./surveyor";
import * as runner from "./projectRunner";
import * as agents from "./agents/sessionManager";
import * as annotator from "./annotator";
import { detectExternal, stopExternal } from "./externalServers";
import * as appMenu from "./appMenu";
import * as previewHarness from "./previewHarness";
import * as gitOps from "./gitOps";
import * as updater from "./updater";
import * as snapshots from "./snapshots";
import { fixPath } from "./fixPath";

// Must run before anything spawns npx/pnpm/yarn/bunx — GUI-launched apps get
// a PATH that's missing wherever those actually live (see fixPath.ts).
fixPath();

// Dev runs otherwise show the npm package name ("@commons/desktop") in the
// About/Hide/Quit items; packaged builds get it from productName.
app.setName("Commons");

// Broken-canvas forensics: GPU/renderer process failures never reach the
// in-app error reporter, so log them to userData for later inspection.
app.on("child-process-gone", (_e, details) => {
  const line = `${new Date().toISOString()} child-process-gone ${JSON.stringify(details)}\n`;
  try {
    fs.appendFileSync(path.join(app.getPath("userData"), "process-crashes.log"), line);
  } catch {
    /* best effort */
  }
});
app.on("render-process-gone", (_e, _wc, details) => {
  const line = `${new Date().toISOString()} render-process-gone ${JSON.stringify(details)}\n`;
  try {
    fs.appendFileSync(path.join(app.getPath("userData"), "process-crashes.log"), line);
  } catch {
    /* best effort */
  }
});

function dockPrefPath(): string {
  return path.join(app.getPath("userData"), "dock-appearance");
}

function setDockIcon(mode: "light" | "dark"): void {
  const dir = app.isPackaged ? process.resourcesPath : path.join(__dirname, "../../build");
  try {
    app.dock?.setIcon(path.join(dir, `dock-${mode}.png`));
  } catch {
    // Missing asset — the bundled icon stands.
  }
}

// The dock icon at launch: last run's theme if recorded, else the bundled
// default (packaged) / the repo icon (dev). Restoring before the window
// exists is the whole point — no flash.
app.whenReady().then(() => {
  try {
    const saved = fs.readFileSync(dockPrefPath(), "utf8").trim();
    if (saved === "light" || saved === "dark") {
      setDockIcon(saved);
      return;
    }
  } catch {
    // First run or unreadable — fall through.
  }
  if (!app.isPackaged) {
    try {
      app.dock?.setIcon(path.join(__dirname, "../../build/icon.png"));
    } catch {
      // Missing file in an odd checkout — the default icon is fine in dev.
    }
  }
});

// Main-process failures forward to the renderer, which owns error reporting
// (POST /api/error). Handlers keep the app alive — a background failure
// shouldn't take down the canvas someone is presenting from.
process.on("uncaughtException", (err) => {
  console.error("uncaught (main):", err);
  mainWindow?.webContents.send("main-process-error", err.message, err.stack);
});
process.on("unhandledRejection", (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  console.error("unhandled rejection (main):", err);
  mainWindow?.webContents.send("main-process-error", err.message, err.stack);
});

let mainWindow: BrowserWindow | null = null;
let pendingDeepLink: string | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1560,
    height: 1000,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: "#1a1b17",
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      // The preload only touches contextBridge and ipcRenderer, so it costs
      // nothing to run it sandboxed — and it caps the damage if the renderer
      // is ever compromised.
      sandbox: true,
    },
  });

  mainWindow.on("ready-to-show", () => mainWindow?.show());

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // The canvas embeds pages we don't control (the user's app, deploy
    // previews). A window.open from any of them lands here, so hand the OS
    // only schemes that mean "a web page" — file:// and custom schemes hand
    // whatever is registered for them a launch.
    if (isWebUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  // Nothing may navigate the top frame off the app. The preload bridge is
  // attached here, and it can start dev servers, clone repos, run git, and
  // start agents with arbitrary paths — remote content must never inherit it.
  // (Subframes are unaffected: nodeIntegrationInSubFrames is off, so iframes
  // never receive the preload at all.)
  const blockOffAppNavigation = (event: { preventDefault: () => void }, url: string) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (isWebUrl(url)) void shell.openExternal(url);
  };
  mainWindow.webContents.on("will-navigate", blockOffAppNavigation);
  mainWindow.webContents.on("will-redirect", (event) => {
    if (event.isMainFrame) blockOffAppNavigation(event, event.url);
  });

  if (devServer) {
    mainWindow.loadURL(devServer);
  } else {
    mainWindow.loadFile(rendererEntry);
  }

  mainWindow.webContents.on("did-finish-load", () => {
    if (pendingDeepLink) {
      dispatchDeepLink(pendingDeepLink);
      pendingDeepLink = null;
    }
  });
}

const rendererEntry = path.join(__dirname, "../renderer/index.html");
const devServer = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const isAppUrl = (url: string) => isRendererDocument(url, rendererEntry, devServer);

function trustedSender(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
  const frame = event.senderFrame;
  return !!frame && frame === event.sender.mainFrame && isAppUrl(frame.url);
}

// A preload restriction alone isn't a sender check. All invocations, including
// new channels, go through this single boundary.
const handle: typeof ipcMain.handle = (channel, listener) => {
  ipcMain.handle(channel, (event, ...args) => {
    if (!trustedSender(event)) throw new Error("Untrusted desktop request");
    return listener(event, ...args);
  });
};

function dispatchDeepLink(raw: string): void {
  const auth = parseAuthCallback(raw);
  const link = auth ? null : parseDeepLink(raw);
  if (!auth && !link) return;
  if (mainWindow) {
    if (auth) mainWindow.webContents.send("auth-callback", auth);
    else mainWindow.webContents.send("deep-link", link);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    // Coming back from the OAuth browser tab: pull the app in front of it.
    app.focus({ steal: true });
  } else {
    pendingDeepLink = raw;
  }
}

// Packaged builds register commons:// via CFBundleURLTypes from electron-builder's
// `protocols` config; dev runs must register the bare Electron binary explicitly.
if (process.defaultApp && process.argv.length >= 2) {
  app.setAsDefaultProtocolClient(DEEP_LINK_PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
} else {
  app.setAsDefaultProtocolClient(DEEP_LINK_PROTOCOL);
}

app.on("open-url", (event, url) => {
  event.preventDefault();
  if (app.isReady() && mainWindow) dispatchDeepLink(url);
  else pendingDeepLink = url;
});

app.whenReady().then(() => {
  appMenu.install(() => mainWindow);
  ipcMain.on("menu-recents", (_e, recents: { id: string; name: string }[]) => {
    if (!trustedSender(_e) || !Array.isArray(recents)) return;
    appMenu.setRecents(recents.filter((r) => typeof r?.id === "string" && typeof r?.name === "string").slice(0, 6));
  });
  handle("pick-repo", async () => {
    if (!mainWindow) return null;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: "Choose a project repo",
      properties: ["openDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return await inspectRepo(result.filePaths[0]);
  });

  handle("inspect-repo", (_e, repoPath: string) => inspectRepo(repoPath));
  handle("list-repo-apps", (_e, fromPath: string) => listRepoApps(fromPath));
  handle("discover-route-links", (_e, repoPath: string) => discoverRouteLinks(repoPath));
  /**
   * A real window for signing in to previews. The prototype-iframe route
   * breaks on exactly the auth that matters: OAuth redirects refuse to be
   * framed (X-Frame-Options), popups from iframes are blocked by the
   * navigation lockdown, and 2FA flows lean on both. This window shares the
   * default session with the canvas iframes — same cookie jar — so a
   * sign-in completed here signs in every frame. Resolves when the person
   * closes it; the renderer reloads frames then.
   */
  handle("open-signin-window", (_e, url: string) => {
    if (!isWebUrl(url)) return false;
    return new Promise<boolean>((resolve) => {
      const win = new BrowserWindow({
        width: 520,
        height: 720,
        title: "Sign in to previews",
        webPreferences: { sandbox: true },
      });
      // Auth popups (OAuth chooser windows) are the point — allow them, in
      // this window's session, sized like the popups they are.
      win.webContents.setWindowOpenHandler(({ url }) => !isWebUrl(url) && url !== "about:blank" ? { action: "deny" } : ({
        action: "allow",
        overrideBrowserWindowOptions: { width: 480, height: 640, webPreferences: { sandbox: true } },
      }));
      win.on("closed", () => resolve(true));
      void win.loadURL(url);
    });
  });

  handle("survey-app", (e, baseUrl: string, routes: { path: string; dynamic: boolean }[]) =>
    surveyApp(baseUrl, routes, (p) => e.sender.send("survey-progress", p))
  );
  handle("start-dev-server", (_e, repoPath: string, name?: string) => runner.start(repoPath, name));
  handle("list-dev-servers", () => runner.list());
  handle("stop-dev-server", (_e, repoPath: string) => runner.stop(repoPath));
  handle("release-dev-server", (_e, repoPath: string) => runner.release(repoPath));
  handle("get-dev-server-status", (_e, repoPath: string) => runner.getStatus(repoPath));
  handle("open-external", (_e, url: string) => {
    if (!isWebUrl(url)) return;
    return shell.openExternal(url);
  });
  handle(
    "wrap-preview-url",
    (_e, url: string, opts: { width: number; height: number; title?: string }) =>
      previewHarness.wrapUrl(url, opts)
  );

  handle("git-status", (_e, repoPath: string) => gitOps.status(repoPath));
  handle("git-merge-preview", (_e, repoPath: string, draftBranch: string, baseBranch: string) =>
    gitOps.mergePreview(repoPath, draftBranch, baseBranch)
  );
  handle("git-pull", (_e, repoPath: string) => gitOps.pullFastForward(repoPath));
  handle("git-pending", (_e, repoPath: string) => gitOps.pendingChanges(repoPath));
  handle("git-publish", (_e, repoPath: string, message?: string) => gitOps.publish(repoPath, message));
  handle("git-setup-check", (_e, probeRemote?: string) => gitOps.checkSetup(probeRemote));
  handle("git-set-identity", (_e, name: string, email: string) => gitOps.setIdentity(name, email));
  handle("clone-repo", async (_e, gitRemote: string, suggestedName: string) => {
    if (!mainWindow) return null;
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: `Choose where to put ${suggestedName}`,
      buttonLabel: "Clone here",
      properties: ["openDirectory", "createDirectory"],
    });
    if (picked.canceled || picked.filePaths.length === 0) return null;
    const pickedDir = picked.filePaths[0];
    // Pointing at a folder that already IS this repo means "link it", not
    // "clone into it" — the natural misread that used to nest a fresh,
    // dependency-less clone inside an existing working copy.
    const norm = (r: string) => r.replace(/\.git$/, "").replace(/\/+$/, "").toLowerCase();
    const existingRemote = await gitOps.originOf(pickedDir);
    if (existingRemote && norm(existingRemote) === norm(gitRemote)) {
      return { repoPath: pickedDir, linkedExisting: true };
    }
    if (await gitOps.insideRepo(pickedDir)) {
      return {
        error: "That folder is inside another git repo — pick a clean spot (like ~/Code) and Commons will clone into it.",
      };
    }
    // An empty picked folder IS the destination (no felix-mobile-app/
    // felix-mobile-app nesting); otherwise clone into a kebab-named child.
    const entries = await fs.promises.readdir(pickedDir).catch(() => null);
    const pickedIsEmpty = entries !== null && entries.filter((e) => !e.startsWith(".")).length === 0;
    const dirName = suggestedName.trim().replace(/\s+/g, "-").replace(/[^a-zA-Z0-9-_.]/g, "").toLowerCase() || "repo";
    const target = pickedIsEmpty ? pickedDir : path.join(pickedDir, dirName);
    const result = await gitOps.clone(gitRemote, target);
    return result.ok ? { repoPath: result.message } : { error: result.message };
  });

  handle(
    "capture-snapshot",
    async (_e, url: string, opts: { width: number; height: number; waitForDeploy?: boolean }) => {
      if (!isWebUrl(url) || ![opts.width, opts.height].every((n) => Number.isFinite(n) && n > 0 && n <= 8192)) return null;
      if (opts.waitForDeploy && !(await snapshots.waitForDeploy(url))) return null;
      try {
        return await snapshots.capture(url, opts);
      } catch (err) {
        console.warn("snapshot failed:", err);
        return null;
      }
    }
  );

  handle("get-app-version", () => (app.isPackaged ? app.getVersion() : "dev"));
  // Stable per-device id: working-copy paths (repoLinks) are scoped to it so
  // a second laptop never inherits this one's filesystem paths.
  handle("get-machine-id", () => {
    const file = path.join(app.getPath("userData"), "machine-id");
    try {
      const existing = fs.readFileSync(file, "utf8").trim();
      if (existing) return existing;
    } catch {
      // first run on this device
    }
    const id = randomUUID();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, id);
    return id;
  });
  handle("get-update-status", () => updater.status());
  handle("install-update", () => updater.installNow());

  handle("agent-start", (_e, options: AgentStartOptions) => agents.start(options));
  handle("agent-prompt", (_e, sessionId: string, prompt: string) => agents.prompt(sessionId, prompt));
  handle("agent-stop", (_e, sessionId: string) => agents.stop(sessionId));
  handle("agent-list", () => agents.list());

  handle("annotate-project", (_e, request: AnnotationGenerateRequest) => annotator.generate(request));

  handle(
    "stop-external-server",
    (_e, repoPath: string, port: number, pid: number) => stopExternal(repoPath, port, pid)
  );
  handle("detect-external-servers", (_e, repoPaths: string[]) =>
    detectExternal(repoPaths, runner.ownedPorts())
  );

  // Preview appearance: what useColorScheme() reports inside embedded frames.
  // The renderer applies the stored preference on launch (default light — the
  // apps being previewed usually design light-first, and Commons's dark
  // chrome shouldn't leak into them).
  handle("set-preview-appearance", (_e, mode: "light" | "dark" | "system") => {
    if (mode === "light" || mode === "dark" || mode === "system") nativeTheme.themeSource = mode;
  });

  // Dock icon follows the app theme. Runtime-only: Finder and the DMG keep
  // the bundled icns; a truly adaptive icon awaits Icon Composer support.
  // The choice persists to userData so the NEXT launch can wear it before
  // the renderer boots — without that, the bundled (dark) icon stood in for
  // a beat and light-mode users watched it flip on every launch.
  handle("set-dock-appearance", (_e, mode: "light" | "dark") => {
    if (mode !== "light" && mode !== "dark") return;
    setDockIcon(mode);
    try {
      fs.writeFileSync(dockPrefPath(), mode);
    } catch {
      // Unwritable userData — the flash returns, nothing else breaks.
    }
    // The QUIT-state icon: a stopped app's dock tile shows the bundle's
    // static icon, and rewriting the bundle would break its signature. The
    // Finder custom-icon lives in extended attributes OUTSIDE the signing
    // seal — the sanctioned "paste an icon on an app" mechanism — so light
    // mode pins the light icon there, and dark clears it back to the
    // bundled dark. Best-effort: if the Dock's cache lags, it catches up
    // on its own; nothing here is load-bearing.
    if (app.isPackaged && process.platform === "darwin") {
      const appRoot = path.resolve(app.getPath("exe"), "../../..");
      const iconPng = path.join(process.resourcesPath, `dock-${mode}.png`);
      const script =
        mode === "light"
          ? `ObjC.import('AppKit'); const i = $.NSImage.alloc.initWithContentsOfFile(${JSON.stringify(iconPng)}); $.NSWorkspace.sharedWorkspace.setIconForFileOptions(i, ${JSON.stringify(appRoot)}, 0);`
          : `ObjC.import('AppKit'); $.NSWorkspace.sharedWorkspace.setIconForFileOptions($(), ${JSON.stringify(appRoot)}, 0);`;
      execFile("osascript", ["-l", "JavaScript", "-e", script], () => {
        // Failure leaves the bundled icon — never worth surfacing.
      });
    }
  });

  runner.onStatusChange((repoPath, status) => {
    mainWindow?.webContents.send("dev-server-status", repoPath, status);
  });

  agents.onEvent((sessionId, event, context) => {
    mainWindow?.webContents.send("agent-event", sessionId, event, context);
  });

  annotator.onProgress((repoPath, summary) => {
    mainWindow?.webContents.send("annotator-progress", repoPath, summary);
  });

  updater.start((status) => {
    mainWindow?.webContents.send("update-status", status);
  });

  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  runner.stopAll();
  agents.stopAll();
  previewHarness.stop();
  app.quit();
});

app.on("before-quit", () => {
  runner.stopAll();
  agents.stopAll();
});
