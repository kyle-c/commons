import { useEffect, useRef, useState } from "react";
import { listShortcuts, registerShortcut } from "../lib/shortcuts";

const KEY_LABELS: Record<string, string> = { escape: "esc", "=": "+", arrowleft: "←", arrowright: "→" };

/** "?" opens a cheat sheet generated from whatever shortcuts are registered. */
export default function ShortcutsHelp() {
  const [open, setOpen] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);

  useEffect(() => registerShortcut("?", () => setOpen((o) => !o), { description: "Keyboard shortcuts" }), []);
  // Help > Keyboard Shortcuts opens the same sheet.
  useEffect(() => {
    const onMenu = (e: Event) => {
      if ((e as CustomEvent).detail?.type === "shortcuts") setOpen((o) => !o);
    };
    window.addEventListener("commons:menu", onMenu);
    return () => window.removeEventListener("commons:menu", onMenu);
  }, []);
  useEffect(() => {
    const dialog = modal.current;
    if (!open || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  if (!open) return null;
  const items = listShortcuts().filter((s) => s.key !== "?");

  return (
    <dialog
      className="overlay-card"
      ref={modal}
      onCancel={() => setOpen(false)}
      aria-label="Keyboard shortcuts"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "?") {
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      <header>
        <span>Keyboard shortcuts</span>
        <button className="btn ghost" aria-label="Close shortcuts" onClick={() => setOpen(false)}>
          ✕
        </button>
      </header>
      <div className="shortcut-list">
        {items.map((s) => (
          <div key={`${s.meta}-${s.key}`} className="shortcut-row">
            <span>{s.description}</span>
            <span className="keys">
              {s.meta && <kbd>⌘</kbd>}
              <kbd>{(KEY_LABELS[s.key] ?? s.key).toUpperCase()}</kbd>
            </span>
          </div>
        ))}
        <div className="shortcut-row">
          <span>Release focused frame / close panels</span>
          <span className="keys">
            <kbd>ESC</kbd>
          </span>
        </div>
      </div>
      <div className="hint" style={{ padding: "0 16px 14px" }}>
        Press ? to toggle this sheet.
      </div>
    </dialog>
  );
}
