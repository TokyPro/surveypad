import { useState } from "react";
import { useAuth } from "../auth";
import { ApiError } from "../api";
import Logo from "../components/Logo";

export default function LoginPage() {
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
    <main className="wrap" id="main">
      <div className="login panel stack">
        <div className="stack" style={{ gap: 10 }}><Logo height={44} /><h1>Sign in to SurveyPad.ai</h1></div>
        <form className="stack" onSubmit={submit}>
          <label className="field">
            <span>E-mail</span>
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="field">
            <span>Password</span>
            <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <button className="btn primary" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
          {error && <div className="err" role="alert">{error}</div>}
        </form>
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>Forgotten your password? Ask an admin to reset it on the Team tab.</p>
      </div>
    </main>
  );
}
