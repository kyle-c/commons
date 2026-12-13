import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import type { Doc } from "@commons/backend/convex/_generated/dataModel";
import { sessionToken } from "../lib/session";

const SEEN_KEY = "commons.welcomeSeen";

/**
 * First run asks exactly one question — what brings you here — because the
 * fastest path to value is different for the three people Commons serves.
 * The answer tunes the getting-started card on home (and stores on the
 * user, so later surfaces can default sensibly). No tour, no steps: each
 * door is one sentence of promise, and the real teaching happens where the
 * features live.
 */
export default function Welcome({ me }: { me: Doc<"users"> }) {
  // Per-user, not per-machine: the machine-wide key from the old welcome
  // card silently skipped the question for every later account on this Mac.
  const [seen, setSeen] = useState(() => localStorage.getItem(`${SEEN_KEY}.${me._id}`) === "1");
  const setOrientation = useMutation(api.users.setOrientation);
  const modal = useRef<HTMLDialogElement>(null);
  const show = !seen && !me.orientation;
  useEffect(() => {
    if (!show || !modal.current) return;
    const dialog = modal.current;
    dialog.showModal();
    return () => dialog.close();
  }, [show]);
  if (!show) return null;

  const close = () => {
    localStorage.setItem(`${SEEN_KEY}.${me._id}`, "1");
    setSeen(true);
  };
  const choose = (orientation: "designer" | "pm" | "engineer") => {
    void setOrientation({ orientation, userId: me._id, sessionToken: sessionToken() }).catch(() => {});
    close();
  };

  return (
    <dialog className="overlay-card welcome" ref={modal} aria-labelledby="welcome-title" onCancel={close}>
      <header>
        <span id="welcome-title">Welcome, {me.name.split(" ")[0]} 👋</span>
      </header>
      <div className="welcome-body">
        <p className="welcome-lead">What would you like to do first?</p>
        <div className="welcome-doors">
          <button className="welcome-door" onClick={() => choose("designer")}>
            <strong>Design</strong>
            <span>Mark up screens and ask an agent to try a variation.</span>
          </button>
          <button className="welcome-door" onClick={() => choose("pm")}>
            <strong>Review</strong>
            <span>Follow a discussion, leave feedback, or run a user test.</span>
          </button>
          <button className="welcome-door" onClick={() => choose("engineer")}>
            <strong>Build</strong>
            <span>Connect a repository and bring its screens onto the canvas.</span>
          </button>
        </div>
        <p className="hint">
          <kbd>?</kbd> shows every shortcut, whoever you are.
        </p>
      </div>
      <div className="welcome-actions">
        <button className="btn ghost" onClick={close}>
          Just looking
        </button>
      </div>
    </dialog>
  );
}
