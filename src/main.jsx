import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import 'bootstrap/dist/css/bootstrap.min.css';
import CustomerWeb from './apps/CustomerWeb.jsx';
import ManagementWeb from './apps/ManagementWeb.jsx';
import StaffOperations from './apps/StaffOperations.jsx';
import BusinessLogin from './apps/BusinessLogin.jsx';
import SupabaseTest from './apps/SupabaseTest.jsx';
import './index.css';
import { getDemoBusinessSession, loginBusinessAccount, logoutDemoBusiness } from './services/demoBusinessAuth.js';
import { applyThemeToDocument } from './hooks/useTheme.js';

// Web routing:
// - `?view=business` (or login/manager/staff/owner) => Business Workspace
// - `?view=dbtest` => Supabase BaaS connection test
// - `/` (default) => Customer Online Ordering Website
const view = new URLSearchParams(window.location.search).get('view');
const businessViews = ['business', 'login', 'manager', 'staff', 'owner'];
const businessUrl = () => `${window.location.pathname || '/'}?view=business`;

// Hydrate persisted Light/Dark theme before first paint
try {
  const savedTheme = window.localStorage.getItem('aquabest-theme-v1');
  applyThemeToDocument(savedTheme === 'dark' ? 'dark' : 'light');
} catch {
  applyThemeToDocument('light');
}

function App() {
  const [session, setSession] = useState(getDemoBusinessSession);

  const signIn = async (username, password) => {
    const next = await loginBusinessAccount(username, password);
    if (!next) return false;
    setSession(next);
    window.history.replaceState({}, '', businessUrl());
    return true;
  };

  const signOut = () => {
    logoutDemoBusiness();
    setSession(null);
    window.history.replaceState({}, '', businessUrl());
  };

  if (view === 'dbtest') {
    return <SupabaseTest />;
  }

  if (!businessViews.includes(view)) {
    return <CustomerWeb />;
  }

  return session ? (
    session.role === 'staff' ? (
      <StaffOperations staffSession={session} onLogout={signOut} />
    ) : (
      <ManagementWeb key={session.role + ':' + session.username} role={session.role} onLogout={signOut} />
    )
  ) : (
    <BusinessLogin onLogin={signIn} />
  );
}

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
