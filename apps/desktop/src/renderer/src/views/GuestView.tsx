import { useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import type { Id } from "@commons/backend/convex/_generated/dataModel";
import CanvasView from "../canvas/CanvasView";

/** Guests can read approved notes and comment on the shared canvas.
 * All guest writes use the token-scoped endpoints. */
export default function GuestView({ shareToken }: { shareToken: string }) {
  const data = useQuery(api.projects.sharePage, { shareToken });
  // Same freshness rule as the member app: lastDeployAt streams in live, so
  // newer-than-opened means the frames predate the deploy.
  const [target] = useState(() => ({
    threadId: (new URLSearchParams(window.location.search).get("thread") as Id<"threads"> | null) ?? undefined,
  }));
  const [openedAt, setOpenedAt] = useState(() => Date.now());
  const [reloadToken, setReloadToken] = useState(0);
  const frameReloadTokens = useMemo(
    () => Object.fromEntries((data?.frames ?? []).map((f) => [f._id, reloadToken])),
    [data?.frames, reloadToken]
  );
  const staleDeploy = Boolean(data?.project.lastDeployAt && data.project.lastDeployAt > openedAt);

  if (data === undefined) {
    return (
      <div className="guest-shell">
        <p className="guest-message">Loading…</p>
      </div>
    );
  }

  if (data === null) {
    return (
      <div className="guest-shell">
        <div className="guest-message">
          <h1>This link no longer works</h1>
          <p>It was revoked, or the project it pointed to was archived. Ask whoever shared it for a new link.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="guest-shell">
      <header className="guest-bar">
        <span className="guest-project">{data.project.name}</span>
        <span className="guest-note">Shared link. Look around, read the discussion, leave comments.</span>
        {staleDeploy && (
          <button
            className="btn guest-reload"
            onClick={() => {
              setReloadToken((t) => t + 1);
              setOpenedAt(Date.now());
            }}
          >
            Newer version deployed — reload
          </button>
        )}
      </header>
      <div className="guest-canvas">
        <CanvasView
          me={null}
          target={target}
          guestToken={shareToken}
          projectId={data.project._id as Id<"projects">}
          frames={data.frames}
          threads={data.threads}
          users={[]}
          devStatus={{ state: "stopped" }}
          frameReloadTokens={frameReloadTokens}
          previewUrl={data.project.previewUrl}
          annotations={data.annotations}
        />
      </div>
    </div>
  );
}
