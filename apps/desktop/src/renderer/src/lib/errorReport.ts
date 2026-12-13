import { getConvexUrl } from "./session";

/**
 * Crash/error reporting (#3): posts to the deployment's /api/error route so
 * a bad over-the-air release is noticed before a teammate reports a blank
 * screen. Fire-and-forget — reporting must never cause its own failure loop.
 */

let appVersion = "dev";

function endpoint(): string | null {
  const url = getConvexUrl();
  return url ? `${url.replace(".convex.cloud", ".convex.site")}/api/error` : null;
}

/** Remove common credentials, share URLs and local identity from diagnostics.
 * Keep source coordinates so minified failures still point to a useful line. */
export function redactDiagnostic(value: string): string {
  return value
    .slice(0, 16384)
    .replace(
      /(?:https?|wss?|commons|file):\/\/[^\s)"'<>]+/gi,
      (url) => "[url]" + (url.match(/:\d+:\d+$/)?.[0] ?? "")
    )
    .replace(/\/(?:Users|home)\/[^/\s]+/g, "~")
    .replace(/\/(g|p|preview)\/[^/\s?"']+/g, "/$1/[private]")
    .replace(/\bbearer\s+[^\s"']+/gi, "Bearer [private]")
    .replace(/(\b(?:\w*token|password|secret|api[_-]?key)\b["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi, "$1[private]")
    .replace(/\b[\da-f]{32,}\b/gi, "[private]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[email]");
}

export function reportError(surface: "main" | "renderer" | "react", message: string, stack?: string): void {
  try {
    const url = endpoint();
    if (!url) return;
    void fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        version: appVersion,
        surface,
        message: redactDiagnostic(message).slice(0, 500),
        stack: stack ? redactDiagnostic(stack).slice(0, 4000) : undefined,
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // never throw from the reporter
  }
}

/** Install global handlers; call once at renderer startup. */
export function initErrorReporting(): void {
  if (window.commons) {
    window.commons
      .getAppVersion()
      .then((v) => (appVersion = v))
      .catch(() => {});
    window.commons.onMainError((message, stack) => reportError("main", message, stack));
  }
  window.addEventListener("error", (event) => {
    reportError("renderer", event.message ?? "unknown error", event.error?.stack);
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    reportError(
      "renderer",
      reason instanceof Error ? reason.message : String(reason ?? "unhandled rejection"),
      reason instanceof Error ? reason.stack : undefined
    );
  });
}
