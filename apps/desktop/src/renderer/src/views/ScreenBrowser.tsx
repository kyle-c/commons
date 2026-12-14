import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQuery } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import type { Id } from "@commons/backend/convex/_generated/dataModel";
import { isPortraitScreen } from "@commons/shared";
import type { Nav } from "../App";
import Icon from "../components/icons";
import { projectTint, type ProjectCardData } from "../lib/projectLibrary";
import { screenIndex, stepIndex } from "../lib/screenIndex";
import { sessionToken, timeAgo } from "../lib/session";
import { useSurfaceExclusivity } from "../lib/surfaces";

/** Only mounted while browsing. The active project already subscribes to
 * these frames. From Home we can inspect them without starting a dev server,
 * marking a visit, or mounting an iframe for every route. */
export default function ScreenBrowser({
  project,
  userId,
  initialFrame,
  onOpen,
  onClose,
}: {
  project: Pick<ProjectCardData, "_id" | "name" | "brandColors">;
  userId: Id<"users">;
  initialFrame?: Id<"frames">;
  onOpen: (nav: Nav) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [selection, setSelection] = useState(initialFrame);
  const [failed, setFailed] = useState<string>();
  const [actualSize, setActualSize] = useState(false);
  const mount = useRef<HTMLDivElement>(null);
  const frames = useQuery(api.projects.frames, {
    projectId: project._id,
    userId,
    sessionToken: sessionToken(),
  });
  const results = useMemo(() => screenIndex(frames ?? [], query), [frames, query]);
  const index = Math.max(
    0,
    results.findIndex((f) => f._id === selection)
  );
  const current = results[index];
  const snapshot = current?.snapshotUrl;
  const captured = !!snapshot && failed !== snapshot;
  useSurfaceExclusivity("screen-browser", true, onClose);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.focus();
    return () => el.close();
  }, []);
  useEffect(() => {
    const row = rows.current?.querySelector<HTMLButtonElement>('[aria-current="true"]');
    if (rows.current?.contains(document.activeElement)) row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (mount.current) {
      mount.current.scrollTop = 0;
      mount.current.scrollLeft = 0;
    }
  }, [current?._id]);
  const step = (direction: number) => setSelection(results[stepIndex(index, direction, results.length)]?._id);
  const open = () => {
    if (!current) return;
    onClose();
    onOpen({
      screen: "project",
      projectId: project._id,
      view: current.kind === "state" ? "flow" : "canvas",
      frameId: current._id,
    });
  };
  return (
    <dialog
      className="screen-browser"
      ref={dialog}
      tabIndex={-1}
      aria-label={`Screens in ${project.name}`}
      style={{ "--tint": projectTint(project) } as CSSProperties}
      onCancel={onClose}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.metaKey || e.altKey || e.ctrlKey) return;
        if (e.repeat && e.key === " ") {
          e.preventDefault();
          return;
        }
        const typing = e.target === search.current;
        if (
          e.key === "ArrowDown" ||
          e.key === "ArrowUp" ||
          (!typing && ["ArrowLeft", "ArrowRight"].includes(e.key))
        ) {
          e.preventDefault();
          step(e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : -1);
        } else if (
          e.key === "Enter" &&
          (rows.current?.contains(e.target as Node) || !(e.target as HTMLElement).closest("button"))
        ) {
          e.preventDefault();
          open();
        } else if (e.key === "/" && !typing) {
          e.preventDefault();
          search.current?.focus();
        } else if (e.key === "Escape" && actualSize && captured && !typing) {
          e.preventDefault();
          setActualSize(false);
        } else if (e.key === "Escape" && query) {
          e.preventDefault();
          setQuery("");
        } else if (e.key === " " && !typing && !(e.target as HTMLElement).closest("button")) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <header>
        <Icon name="screens" size={18} />
        <h2>{project.name}</h2>
        <span className="spacer" />
        <button
          className="btn ghost icon-btn"
          aria-label="Close screen browser"
          title="Close (Esc)"
          onClick={onClose}
        >
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className="screen-content">
        <aside>
          <label className="library-search">
            <Icon name="search" />
            <input
              aria-label="Find a screen"
              type="search"
              ref={search}
              value={query}
              placeholder="Find a screen"
              onChange={(e) => {
                setQuery(e.target.value);
                setSelection(undefined);
              }}
            />
            {!query && <kbd>/</kbd>}
          </label>
          <div className="screen-rows" ref={rows}>
            {results.map((f, i) => (
              <button
                key={f._id}
                aria-current={i === index}
                title={f.routePath || f.title}
                onClick={() => setSelection(f._id)}
                onDoubleClick={open}
                tabIndex={i === index ? 0 : -1}
              >
                <Icon name={f.kind === "state" ? "flow" : isPortraitScreen(f) ? "smartphone" : "monitor"} />
                <span>
                  {f.title}
                  <small>{f.stateLabel || f.routePath || f.section}</small>
                </span>
              </button>
            ))}
          </div>
        </aside>
        <section className="screen-inspection">
          <div
            className={`screen-mount ${actualSize && captured ? "actual-size" : ""}`}
            ref={mount}
            aria-live="polite"
          >
            {!frames ? (
              <div className="screen-loading skeleton" aria-label="Loading screens" role="status" />
            ) : !current ? (
              <p>{query ? "No matching screens" : "No screens in this project yet"}</p>
            ) : captured ? (
              <button
                className="screen-zoom"
                aria-label={actualSize ? "Fit screen to preview" : "View at actual size"}
                onClick={() => setActualSize((size) => !size)}
              >
                <img
                  key={snapshot}
                  className="screen-capture"
                  src={snapshot}
                  alt={current.title}
                  draggable={false}
                  style={{ width: actualSize ? current.width : undefined }}
                  onError={() => setFailed(snapshot)}
                />
              </button>
            ) : (
              <div className="missing-snapshot">
                <Icon name={isPortraitScreen(current) ? "smartphone" : "monitor"} size={24} />
                <strong>{current.title}</strong>
                <p>No capture yet. Open this screen in {current.kind === "state" ? "Flow" : "Canvas"}.</p>
              </div>
            )}
          </div>
          {current && (
            <div className="screen-caption">
              <div>
                <strong>{current.title}</strong>
                <span>
                  {current.width} × {current.height}
                  {captured && current.snapshotAt ? ` · Captured ${timeAgo(current.snapshotAt)} ago` : ""}
                </span>
              </div>
              {captured && (
                <button
                  className="btn ghost screen-size"
                  aria-pressed={actualSize}
                  onClick={() => setActualSize((size) => !size)}
                >
                  {actualSize ? "Fit" : "Actual size"}
                </button>
              )}
              <button
                className="btn ghost icon-btn"
                disabled={results.length < 2}
                aria-label="Previous screen"
                onClick={() => step(-1)}
              >
                <Icon name="previous" />
              </button>
              <span aria-live="polite">
                {index + 1} / {results.length}
              </span>
              <button
                className="btn ghost icon-btn"
                disabled={results.length < 2}
                aria-label="Next screen"
                onClick={() => step(1)}
              >
                <Icon name="next" />
              </button>
            </div>
          )}
        </section>
      </div>
      <footer>
        <span className="hint">
          <kbd>↑</kbd> <kbd>↓</kbd> Browse screens
        </span>
        <span className="spacer" />
        <button className="btn primary" disabled={!current} onClick={open}>
          {current?.kind === "state" ? "Show in flow" : "Show on canvas"} <Icon name="arrow" />
        </button>
      </footer>
    </dialog>
  );
}
