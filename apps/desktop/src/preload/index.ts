import { contextBridge, ipcRenderer } from "electron";
import type {
  AgentSessionEvent,
  AgentSessionContext,
  AuthCallback,
  CommonsApi,
  DeepLink,
  DevServerStatus,
  MenuAction,
  UpdateStatus,
} from "@commons/shared";

const api: CommonsApi = {
  pickRepo: () => ipcRenderer.invoke("pick-repo"),
  inspectRepo: (repoPath) => ipcRenderer.invoke("inspect-repo", repoPath),
  listRepoApps: (fromPath) => ipcRenderer.invoke("list-repo-apps", fromPath),
  discoverRouteLinks: (repoPath) => ipcRenderer.invoke("discover-route-links", repoPath),
  surveyApp: (baseUrl, routes) => ipcRenderer.invoke("survey-app", baseUrl, routes),
  openSignInWindow: (url) => ipcRenderer.invoke("open-signin-window", url),
  onSurveyProgress: (cb) => {
    const handler = (_e: unknown, p: { visited: number; total: number; current: string }) => cb(p);
    ipcRenderer.on("survey-progress", handler);
    return () => ipcRenderer.removeListener("survey-progress", handler);
  },
  startDevServer: (repoPath, name) => ipcRenderer.invoke("start-dev-server", repoPath, name),
  listDevServers: () => ipcRenderer.invoke("list-dev-servers"),
  detectExternalServers: (repoPaths) => ipcRenderer.invoke("detect-external-servers", repoPaths),
  stopExternalServer: (repoPath, port, pid) =>
    ipcRenderer.invoke("stop-external-server", repoPath, port, pid),
  stopDevServer: (repoPath) => ipcRenderer.invoke("stop-dev-server", repoPath),
  releaseDevServer: (repoPath) => ipcRenderer.invoke("release-dev-server", repoPath),
  getDevServerStatus: (repoPath) => ipcRenderer.invoke("get-dev-server-status", repoPath),
  onDevServerStatus: (cb) => {
    const handler = (_e: unknown, repoPath: string, status: DevServerStatus) => cb(repoPath, status);
    ipcRenderer.on("dev-server-status", handler);
    return () => ipcRenderer.removeListener("dev-server-status", handler);
  },
  onDeepLink: (cb) => {
    const handler = (_e: unknown, link: DeepLink) => cb(link);
    ipcRenderer.on("deep-link", handler);
    return () => ipcRenderer.removeListener("deep-link", handler);
  },
  onAuthCallback: (cb) => {
    const handler = (_e: unknown, auth: AuthCallback) => cb(auth);
    ipcRenderer.on("auth-callback", handler);
    return () => ipcRenderer.removeListener("auth-callback", handler);
  },
  onMenuAction: (cb) => {
    const handler = (_e: unknown, action: MenuAction) => cb(action);
    ipcRenderer.on("menu-action", handler);
    return () => ipcRenderer.removeListener("menu-action", handler);
  },
  setMenuRecents: (recents) => ipcRenderer.send("menu-recents", recents),
  setPreviewAppearance: (mode) => ipcRenderer.invoke("set-preview-appearance", mode),
  setDockAppearance: (mode) => ipcRenderer.invoke("set-dock-appearance", mode),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  wrapPreviewUrl: (url, opts) => ipcRenderer.invoke("wrap-preview-url", url, opts),
  getGitStatus: (repoPath) => ipcRenderer.invoke("git-status", repoPath),
  mergePreview: (repoPath, draftBranch, baseBranch) =>
    ipcRenderer.invoke("git-merge-preview", repoPath, draftBranch, baseBranch),
  pullRepo: (repoPath) => ipcRenderer.invoke("git-pull", repoPath),
  pendingChanges: (repoPath) => ipcRenderer.invoke("git-pending", repoPath),
  publishRepo: (repoPath, message) => ipcRenderer.invoke("git-publish", repoPath, message),
  cloneRepo: (gitRemote, suggestedName) => ipcRenderer.invoke("clone-repo", gitRemote, suggestedName),
  checkGitSetup: (probeRemote) => ipcRenderer.invoke("git-setup-check", probeRemote),
  setGitIdentity: (name, email) => ipcRenderer.invoke("git-set-identity", name, email),
  generateAnnotations: (request) => ipcRenderer.invoke("annotate-project", request),
  onAnnotatorProgress: (cb) => {
    const handler = (_e: unknown, repoPath: string, summary: string) => cb(repoPath, summary);
    ipcRenderer.on("annotator-progress", handler);
    return () => ipcRenderer.removeListener("annotator-progress", handler);
  },
  startAgentSession: (options) => ipcRenderer.invoke("agent-start", options),
  sendAgentPrompt: (sessionId, prompt) => ipcRenderer.invoke("agent-prompt", sessionId, prompt),
  stopAgentSession: (sessionId) => ipcRenderer.invoke("agent-stop", sessionId),
  listAgentSessions: () => ipcRenderer.invoke("agent-list"),
  onAgentEvent: (cb) => {
    const handler = (_e: unknown, sessionId: string, event: AgentSessionEvent, context: AgentSessionContext) =>
      cb(sessionId, event, context);
    ipcRenderer.on("agent-event", handler);
    return () => ipcRenderer.removeListener("agent-event", handler);
  },
  captureSnapshot: (url, opts) => ipcRenderer.invoke("capture-snapshot", url, opts),
  getAppVersion: () => ipcRenderer.invoke("get-app-version"),
  getMachineId: () => ipcRenderer.invoke("get-machine-id"),
  onMainError: (cb) => {
    const handler = (_e: unknown, message: string, stack?: string) => cb(message, stack);
    ipcRenderer.on("main-process-error", handler);
    return () => ipcRenderer.removeListener("main-process-error", handler);
  },
  getUpdateStatus: () => ipcRenderer.invoke("get-update-status"),
  onUpdateStatus: (cb) => {
    const handler = (_e: unknown, status: UpdateStatus) => cb(status);
    ipcRenderer.on("update-status", handler);
    return () => ipcRenderer.removeListener("update-status", handler);
  },
  installUpdate: () => ipcRenderer.invoke("install-update"),
};

contextBridge.exposeInMainWorld("commons", api);
