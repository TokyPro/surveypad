import { Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useAuth } from "./auth";
import LoginPage from "./pages/Login";
import JobsPage from "./pages/JobsPage";
import JobPage from "./pages/JobPage";
import RatesPage from "./pages/RatesPage";
import SettingsPage from "./pages/SettingsPage";

function Shell({ children }: { children: ReactNode }) {
  const { user, logout, can } = useAuth();
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand"><span className="brand-dot">S</span>SurveyPad</div>
        <nav className="nav">
          <NavLink to="/" end>Dossiers</NavLink>
          <NavLink to="/rates">Tarifs</NavLink>
          <NavLink to="/settings">Réglages</NavLink>
        </nav>
        <div className="topbar-right">
          <div className="who">
            <div className="name">{user?.name}</div>
            <div className="role">{user?.role}{can("approve") ? " · peut approuver" : ""}</div>
          </div>
          <button className="small" onClick={logout}>Déconnexion</button>
        </div>
      </header>
      <main className="main">{children}</main>
    </div>
  );
}

function Protected({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div className="main"><span className="spinner" /></div>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Shell>{children}</Shell>;
}

export default function App() {
  const { user } = useAuth();
  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <LoginPage />} />
      <Route path="/" element={<Protected><JobsPage /></Protected>} />
      <Route path="/jobs/:id" element={<Protected><JobPage /></Protected>} />
      <Route path="/rates" element={<Protected><RatesPage /></Protected>} />
      <Route path="/settings" element={<Protected><SettingsPage /></Protected>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
