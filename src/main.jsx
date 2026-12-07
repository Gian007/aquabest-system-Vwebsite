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
import { changeEmployeePassword, completeBusinessPasswordRecovery, getBusinessSession, loginBusinessAccount, logoutBusinessAccount, peekBusinessSession } from './services/businessAuth.js';
import { getCustomerSession } from './services/customerAuth.js';
import { supabase, supabaseConfigured } from './services/supabaseClient.js';
import { applyThemeToDocument } from './hooks/useTheme.js';

// Web routing:
// - `?view=business` (or login/manager/staff/owner) => Business Workspace
// - `?view=dbtest` => Supabase BaaS connection test
// - `/` (default) => Customer Online Ordering Website
const urlParams = new URLSearchParams(window.location.search);
const view = urlParams.get('view');
const isRecoveryQuery = urlParams.get('recovery') === '1';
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
  const [recoveryMode, setRecoveryMode] = useState(isRecoveryQuery);
  const [loginNotice, setLoginNotice] = useState('');

  useEffect(() => {
    let active = true;
    if (!businessViews.includes(view)) {
      // If an authenticated Staff/Manager/Owner visits `/` directly (with no customer session),
      // route them cleanly to their business dashboard without ever signing out customer accounts.
      if (!getCustomerSession()) {
        peekBusinessSession()
          .then((empSession) => {
            if (active && empSession) setSession(empSession);
          })
          .catch(() => {})
          .finally(() => {
            if (active) setSessionReady(true);
          });
      } else {
        setSessionReady(true);
      }
      return () => { active = false; };
    }
    getBusinessSession()
      .then((businessSession) => { if (active) setSession(businessSession); })
      .catch(() => { if (active) setSession(null); })
      .finally(() => { if (active) setSessionReady(true); });
    if (!supabaseConfigured || !supabase) return () => { active = false; };
    const { data: listener } = supabase.auth.onAuthStateChange((event, authSession) => {
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true);
      }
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
    const result = recoveryMode
      ? await completeBusinessPasswordRecovery(password)
      : await changeEmployeePassword(password);
    if (result?.requiresSignIn) {
      setSession(null);
      setRecoveryMode(false);
      setLoginNotice('Your password was changed. Sign in with your new password to continue.');
      return;
    }
    const updated = await getBusinessSession();
    if (!updated) throw new Error('Password changed, but this employee account is no longer active. Contact the administrator.');
    setRecoveryMode(false);
    setSession(updated);
    window.history.replaceState({}, '', businessUrl());
  };

  if (view === 'dbtest') {
    return <SupabaseTest />;
  }

  // If authenticated business user opened `/` directly, render their role workspace seamlessly
  if (!businessViews.includes(view) && session) {
    return session.mustChangePassword || recoveryMode ? (
      <EmployeePasswordReset
        session={session}
        isRecoveryMode={recoveryMode && !session.mustChangePassword}
        onPasswordChanged={saveEmployeePassword}
        onLogout={signOut}
      />
    ) : session.role === 'staff' ? (
      <StaffOperations key={session.userId} staffSession={session} onLogout={signOut} />
    ) : (
      <ManagementWeb key={session.role + ':' + session.userId} session={session} role={session.role} onLogout={signOut} />
    );
  }

  if (!businessViews.includes(view)) {
    return <CustomerWeb />;
  }

  if (!sessionReady) return <div className="business-auth-loading" role="status">Connecting to AquaBest…</div>;

  return session && (session.mustChangePassword || recoveryMode) ? (
    <EmployeePasswordReset
      session={session}
      isRecoveryMode={recoveryMode && !session.mustChangePassword}
      onPasswordChanged={saveEmployeePassword}
      onLogout={signOut}
    />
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
