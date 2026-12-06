import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import 'bootstrap/dist/css/bootstrap.min.css';
import CustomerWeb from './apps/CustomerWeb.jsx';
import ManagementWeb from './apps/ManagementWeb.jsx';
import StaffOperations from './apps/StaffOperations.jsx';
import BusinessLogin from './apps/BusinessLogin.jsx';
import EmployeePasswordReset from './apps/EmployeePasswordReset.jsx';
import SupabaseTest from './apps/SupabaseTest.jsx';
import './index.css';
import { changeEmployeePassword, getBusinessSession, loginBusinessAccount, logoutBusinessAccount } from './services/businessAuth.js';
import { supabase, supabaseConfigured } from './services/supabaseClient.js';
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
  const [session, setSession] = useState(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [loginNotice, setLoginNotice] = useState('');

  useEffect(() => {
    if (!businessViews.includes(view)) {
      setSessionReady(true);
      return undefined;
    }
    let active = true;
    getBusinessSession()
      .then((businessSession) => { if (active) setSession(businessSession); })
      .catch(() => { if (active) setSession(null); })
      .finally(() => { if (active) setSessionReady(true); });
    if (!supabaseConfigured || !supabase) return () => { active = false; };
    const { data: listener } = supabase.auth.onAuthStateChange((_event, authSession) => {
      if (!authSession) setSession(null);
      else window.setTimeout(() => getBusinessSession().then(setSession).catch(() => setSession(null)), 0);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  const signIn = async (username, password) => {
    const next = await loginBusinessAccount(username, password);
    if (!next) return false;
    setLoginNotice('');
    setSession(next);
    window.history.replaceState({}, '', businessUrl());
    return true;
  };

  const signOut = async () => {
    await logoutBusinessAccount().catch(() => {});
    setSession(null);
    window.history.replaceState({}, '', businessUrl());
  };

  const saveEmployeePassword = async (password) => {
    const result = await changeEmployeePassword(password);
    if (result?.requiresSignIn) {
      setSession(null);
      setLoginNotice('Your password was changed. Sign in with your new password to continue.');
      return;
    }
    const updated = await getBusinessSession();
    if (!updated) throw new Error('Password changed, but this employee account is no longer active. Contact the administrator.');
    setSession(updated);
  };

  if (view === 'dbtest') {
    return <SupabaseTest />;
  }

  if (!businessViews.includes(view)) {
    return <CustomerWeb />;
  }

  if (!sessionReady) return <div className="business-auth-loading" role="status">Connecting to AquaBest…</div>;

  return session?.mustChangePassword ? (
    <EmployeePasswordReset session={session} onPasswordChanged={saveEmployeePassword} onLogout={signOut} />
  ) : session ? (
    session.role === 'staff' ? (
      <StaffOperations key={session.userId} staffSession={session} onLogout={signOut} />
    ) : (
      <ManagementWeb key={session.role + ':' + session.userId} session={session} role={session.role} onLogout={signOut} />
    )
  ) : (
    <BusinessLogin onLogin={signIn} notice={loginNotice} />
  );
}

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
