import { useCallback, useEffect, useRef, useState } from "react";
import { COMMONS_FAVICON_HREF } from "@commons/shared";
import { useMutation, useQuery } from "convex/react";
import { api } from "@commons/backend/convex/_generated/api";
import { setStoredSession, type StoredSession } from "../lib/session";
import { openUrl } from "../lib/openUrl";

const FAIL_MESSAGES: Record<string, string> = {
  expired: "That sign-in link expired. Start again to get a fresh link.",
  unverified_email: "That Google account has no verified email address.",
};

type Attempt =
  | { method: "google"; state: string; url: string }
  | { method: "email"; state: string; email: string };

export default function SignIn({ onSignedIn }: { onSignedIn: (session: StoredSession) => void }) {
  const start = useMutation(api.auth.start);
  const startEmail = useMutation(api.auth.startEmailSignIn);
  const claim = useMutation(api.auth.claim);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [busy, setBusy] = useState<Attempt["method"] | "claim" | null>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const status = useQuery(api.auth.status, attempt ? { state: attempt.state } : "skip");
  const claiming = useRef(false);
  const state = attempt?.state;

  // The native callback and the live status can arrive in either order.
  // Only exchange a given sign-in once, and never finish a cancelled attempt.
  const finish = useCallback(
    async (id: string) => {
      if (claiming.current || id !== state) return;
      claiming.current = true;
      setBusy("claim");
      try {
        const session = await claim({ state: id });
        if (!session) throw new Error("No session");
        const stored = { userId: session.userId, token: session.token };
        setStoredSession(stored);
        onSignedIn(stored);
      } catch {
        setAttempt(null);
        setError("Couldn’t finish signing in. Check your connection and try again.");
        setBusy(null);
        claiming.current = false;
      }
    },
    [claim, onSignedIn, state]
  );

  useEffect(
    () =>
      window.commons?.onAuthCallback((auth) => {
        if (state === auth.state) void finish(auth.state);
      }),
    [state, finish]
  );

  useEffect(() => {
    if (!state || status === undefined || claiming.current) return;
    if (status?.status === "authorized") {
      void finish(state);
    } else if (!status || status.status === "failed" || status.status === "claimed") {
      setAttempt(null);
      setError(FAIL_MESSAGES[status?.error ?? "expired"] ?? "Sign-in failed. Try again.");
    }
  }, [state, status, finish]);

  const begin = async (method: Attempt["method"]) => {
    if (busy || attempt) return;
    setError(null);
    setBusy(method);
    try {
      if (method === "email") {
        const address = email.trim();
        const result = await startEmail({ email: address });
        if (!result.ok) {
          setError("Enter a valid email address.");
          return;
        }
        setAttempt({ method, email: address, state: result.state });
      } else {
        const { state, url } = await start({});
        setAttempt({ method, state, url });
        openUrl(url);
      }
    } catch {
      setError(
        method === "email" ? "Couldn’t send the link. Try again." : "Couldn’t open Google. Try again or use email."
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <main className="center-screen">
      <section className="center-card sign-in" aria-labelledby="signin-heading" aria-busy={!!busy}>
        <h1 id="signin-heading">
          <img src={COMMONS_FAVICON_HREF} width={38} height={38} alt="" /> Commons
        </h1>
        {!attempt ? (
          <>
            <p className="lede">Review live screens with your team.</p>
            <button className="btn primary" disabled={!!busy} onClick={() => void begin("google")}>
              {busy === "google" ? "Opening Google…" : "Continue with Google"}
            </button>
            <div className="signin-divider">or</div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void begin("email");
              }}
            >
              <label htmlFor="signin-email">Email address</label>
              <input
                id="signin-email"
                type="email"
                autoComplete="email"
                required
                disabled={!!busy}
                placeholder="you@company.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError(null);
                }}
              />
              <button className="btn" type="submit" disabled={!!busy || !email.trim()}>
                {busy === "email" ? "Sending…" : "Email me a sign-in link"}
              </button>
            </form>
            <p className="hint">New to Commons? Signing in creates your account.</p>
          </>
        ) : (
          <div className="signin-wait" role="status">
            {busy === "claim" ? (
              <p>Signing you in…</p>
            ) : (
              <>
                {attempt.method === "email" ? (
                  <p>
                    Check <strong>{attempt.email}</strong> and open the one-time link. You’ll be signed in here
                    automatically.
                  </p>
                ) : (
                  <>
                    <p>Finish signing in with Google in your browser. This window will update automatically.</p>
                    <button className="btn" onClick={() => openUrl(attempt.url)}>
                      Open Google again
                    </button>
                  </>
                )}
                <button className="btn ghost" onClick={() => setAttempt(null)}>
                  Back to sign in
                </button>
              </>
            )}
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  );
}
