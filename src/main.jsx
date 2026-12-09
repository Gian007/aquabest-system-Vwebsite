import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import 'bootstrap/dist/css/bootstrap.min.css';
import './index.css';
import { changeEmployeePassword, completeBusinessPasswordRecovery, getBusinessSession, loginBusinessAccount, loginDemoBusinessRole, logoutBusinessAccount, peekBusinessSession } from './services/businessAuth.js';
import { getCustomerSession } from './services/customerAuth.js';
import { supabase, supabaseConfigured } from './services/supabaseClient.js';
import { applyThemeToDocument } from './hooks/useTheme.js';

const CustomerWeb = lazy(() => import('./apps/CustomerWeb.jsx'));
const ManagementWeb = lazy(() => import('./apps/ManagementWeb.jsx'));
const StaffOperations = lazy(() => import('./apps/StaffOperations.jsx'));
const BusinessLogin = lazy(() => import('./apps/BusinessLogin.jsx'));
const EmployeePasswordReset = lazy(() => import('./apps/EmployeePasswordReset.jsx'));
const SupabaseTest = lazy(() => import('./apps/SupabaseTest.jsx'));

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

export default function App() {
  const [session, setSession] = useState(null);
  const [sessionReady, setSessionReady] = useState(() => !businessViews.includes(view) && Boolean(getCustomerSession()));
  const [recoveryMode, setRecoveryMode] = useState(isRecoveryQuery);
  const [loginNotice, setLoginNotice] = useState('');

  useEffect(() => {
    let active = true;
    if (!businessViews.includes(view)) {
      // Check the Supabase user even when a customer profile is cached locally. A browser can
      // retain that customer profile after the same user signs in as an employee; the employee
      // workspace should take precedence when the active Supabase identity is an employee.
      peekBusinessSession()
        .then((empSession) => {
          if (active && empSession) setSession(empSession);
        })
        .catch(() => {})
        .finally(() => {
          if (active) setSessionReady(true);
        });
      // Also detect employee sign-ins that happen after the public customer app has mounted
      // (for example, when the browser returned to the site root after authentication).
      if (supabaseConfigured && supabase) {
        const { data: listener } = supabase.auth.onAuthStateChange((event) => {
          if (event === 'SIGNED_OUT') {
            setSession(null);
            return;
          }
          if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
            window.setTimeout(() => {
              peekBusinessSession()
                .then((empSession) => { if (active && empSession) setSession(empSession); })
                .catch(() => {});
            }, 0);
          }
        });
        return () => {
          active = false;
          listener.subscription.unsubscribe();
        };
      }
      return () => { active = false; };
    }
    getBusinessSession()
       .then((businessSession) => {
        if (!active) return;
        setSession(businessSession);
        if (!businessSession && isRecoveryQuery) setLoginNotice('This reset link is invalid or expired. Open Forgot Password to request a fresh link.');
      })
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

  const demoSignIn = (role) => {
    const next = loginDemoBusinessRole(role);
    setLoginNotice('');
    setSession(next);
    window.history.replaceState({}, '', businessUrl());
    return true;
  };

  const updateSession = (patch) => {
    setSession((prev) => (prev ? { ...prev, ...patch } : prev));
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
      window.history.replaceState({}, '', businessUrl());
      return;
    }
    const updated = await getBusinessSession();
    if (!updated) throw new Error('Password changed, but this employee account is no longer active. Contact the administrator.');
    setRecoveryMode(false);
    setSession(updated);
    window.history.replaceState({}, '', businessUrl());
  };

  if (view === 'dbtest' && (import.meta.env.DEV || import.meta.env.MODE === 'staging' || import.meta.env.MODE === 'demo')) {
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
      <StaffOperations key={session.userId} staffSession={session} onSessionUpdate={updateSession} onLogout={signOut} />
    ) : (
      <ManagementWeb key={session.role + ':' + session.userId} session={session} role={session.role} onSessionUpdate={updateSession} onLogout={signOut} />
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
      <StaffOperations key={session.userId} staffSession={session} onSessionUpdate={updateSession} onLogout={signOut} />
    ) : (
      <ManagementWeb key={session.role + ':' + session.userId} session={session} role={session.role} onSessionUpdate={updateSession} onLogout={signOut} />
    )
  ) : (
    <BusinessLogin onLogin={signIn} onDemoLogin={demoSignIn} notice={loginNotice} />
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Suspense fallback={<div className="business-auth-loading" role="status">Loading AquaBest…</div>}>
      <App />
    </Suspense>
  </StrictMode>
);
