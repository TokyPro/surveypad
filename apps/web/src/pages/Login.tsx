import { useState } from "react";
import { useAuth } from "../auth";
import { ApiError } from "../api";

export default function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState("surveyor@surveypad.local");
  const [password, setPassword] = useState("surveypad-demo");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(email.trim().toLowerCase(), password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="card login-card stack" onSubmit={submit}>
        <div>
          <div className="brand"><span className="brand-dot">S</span>SurveyPad</div>
          <p className="muted small" style={{ marginTop: 4 }}>Sign in to manage requests, surveys and quotes.</p>
        </div>
        {error && <div className="alert error">{error}</div>}
        <label className="field">
          <span>E-mail</span>
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        <button className="primary" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="muted small" style={{ marginBottom: 0 }}>
          Development accounts (password <code>surveypad-demo</code>): surveyor@, manager@, admin@surveypad.local
        </p>
      </form>
    </div>
  );
}
