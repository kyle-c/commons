import { pathToFileURL } from "node:url";

/** Only the entry document owns the desktop bridge. Fragments carry deep links. */
export function isRendererDocument(target: string, entry: string, devServer?: string): boolean {
  try {
    const candidate = new URL(target);
    const allowed = devServer ? new URL(devServer) : pathToFileURL(entry);
    candidate.hash = "";
    allowed.hash = "";
    return candidate.href === allowed.href;
  } catch {
    return false;
  }
}
