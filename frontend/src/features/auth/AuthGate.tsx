import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "../../components/ui/Form";
import {
  getAuthSession,
  logout,
  UNAUTHENTICATED_EVENT,
  type AuthMode,
} from "../../lib/auth";
import { ACCOUNT_PATHS, clearToken, readToken } from "../../lib/accountLinks";
import {
  ForgotPasswordPage,
  RegisterPage,
  ResetPasswordPage,
  VerifyEmailPage,
} from "./AccountPages";
import { AuthContext } from "./AuthContext";
import { LoginPage } from "./LoginPage";

type State =
  | { status: "loading" }
  | { status: "error" }
  | { status: "login"; mode: AuthMode; notice?: string }
  | { status: "ready"; mode: AuthMode };

// Links from emails work whether or not someone is signed in on this browser.
const LINK_PATHS = new Set(["/verify-email", "/reset-password"]);

export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });
  const [path, setPath] = useState(() => window.location.pathname);
  const pathRef = useRef(path);
  useLayoutEffect(() => {
    pathRef.current = path;
  }, [path]);
  const [token] = useState(readToken);
  useEffect(() => {
    clearToken();
    // Only a change of path concerns this gate. Setting state on every popstate (even to
    // the same value) is an urgent update that raced React Router's transition for the
    // query change, which then could leave the page on the old query (e.g. Back on ?month).
    const back = () => {
      const next = window.location.pathname;
      if (next !== pathRef.current) setPath(next);
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  const navigate = useCallback((next: string) => {
    window.history.pushState(null, "", next);
    setPath(next);
  }, []);
  const apply = useCallback((notice?: string) => {
    return getAuthSession().then(
      (session) =>
        setState(
          session.authenticated
            ? { status: "ready", mode: session.mode }
            : { status: "login", mode: session.mode, notice },
        ),
      () => setState({ status: "error" }),
    );
  }, []);
  const refresh = useCallback(
    (notice?: string) => {
      setState({ status: "loading" });
      return apply(notice);
    },
    [apply],
  );
  useEffect(() => {
    void apply();
    const expired = () =>
      setState((current) => ({
        status: "login",
        mode:
          current.status === "ready" || current.status === "login"
            ? current.mode
            : "remote",
        notice:
          "ログインの有効期限が切れました。もう一度ログインしてください。",
      }));
    window.addEventListener(UNAUTHENTICATED_EVENT, expired);
    return () => window.removeEventListener(UNAUTHENTICATED_EVENT, expired);
  }, [apply]);
  const signOut = useCallback(async () => {
    await logout();
    setState((current) => ({
      status: "login",
      mode: current.status === "ready" ? current.mode : "remote",
      notice: "ログアウトしました。",
    }));
  }, []);
  const signedIn = useCallback(() => {
    if ((ACCOUNT_PATHS as readonly string[]).includes(window.location.pathname))
      navigate("/");
    return apply();
  }, [apply, navigate]);

  // Stable while signed in: route changes (popstate) re-render this gate, not the app.
  const readyMode = state.status === "ready" ? state.mode : "local";
  const context = useMemo(
    () => ({ mode: readyMode, signOut }),
    [readyMode, signOut],
  );

  const publicMode =
    (state.status === "login" || state.status === "ready") &&
    state.mode === "public";
  if (publicMode && (state.status === "login" || LINK_PATHS.has(path))) {
    if (path === "/verify-email")
      return <VerifyEmailPage token={token} onNavigate={navigate} />;
    if (path === "/reset-password")
      return <ResetPasswordPage token={token} onNavigate={navigate} />;
    if (path === "/register") return <RegisterPage onNavigate={navigate} />;
    if (path === "/forgot-password")
      return <ForgotPasswordPage onNavigate={navigate} />;
  }

  if (state.status === "loading")
    return (
      <p className="auth-loading" role="status">
        接続を確認しています…
      </p>
    );
  if (state.status === "error")
    return (
      <main className="login-page" id="main">
        <div className="login-card">
          <h1>接続できません</h1>
          <p role="alert">LifeSyncのサーバーに接続できませんでした。</p>
          <Button variant="primary" onClick={() => void refresh()}>
            再試行
          </Button>
        </div>
      </main>
    );
  if (state.status === "login")
    return (
      <LoginPage
        notice={state.notice}
        onSuccess={signedIn}
        mode={state.mode === "public" ? "public" : "remote"}
        onNavigate={navigate}
      />
    );
  return (
    <AuthContext.Provider value={context}>{children}</AuthContext.Provider>
  );
}
