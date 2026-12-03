import { useEffect, useState } from 'react';
import logo from '../assets/AquaBest logo.png';
import {
  completeBusinessPasswordReset,
  DEMO_BUSINESS_ACCOUNTS,
  requestBusinessPasswordReset
} from '../services/demoBusinessAuth.js';
import { supabase } from '../services/supabaseClient.js';
import ThemeToggle from '../components/ThemeToggle.jsx';
import './businessLogin.css';

export default function BusinessLogin({ onLogin }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetStep, setResetStep] = useState('request');
  const [resetCode, setResetCode] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [hasRecoverySession, setHasRecoverySession] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');
  const [showDemoAccounts, setShowDemoAccounts] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!supabase) return undefined;
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setHasRecoverySession(true);
        setResetEmail(session?.user?.email || '');
        setResetStep('confirm');
        setRecovering(true);
        setError('');
        setStatusMsg('Recovery link verified. Enter your new employee password below.');
      }
    });
    return () => {
      sub?.subscription?.unsubscribe?.();
    };
  }, []);

  const openRecovery = () => {
    setResetEmail(username.includes('@') ? username.trim() : '');
    setResetStep('request');
    setResetCode('');
    setResetPassword('');
    setResetConfirmPassword('');
    setHasRecoverySession(false);
    setRecovering(true);
    setError('');
    setStatusMsg('');
  };

  const handleRequestReset = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setError('');
    setStatusMsg('');
    setSubmitting(true);
    try {
      await requestBusinessPasswordReset(resetEmail);
      setResetStep('confirm');
      setStatusMsg(`Password reset instructions sent to ${resetEmail.trim().toLowerCase()}. Enter the 6-digit code or click the link in your email.`);
    } catch (err) {
      setError(err?.message || 'Could not send password reset email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCompleteReset = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      await completeBusinessPasswordReset({
        email: resetEmail,
        code: resetCode,
        newPassword: resetPassword,
        confirmPassword: resetConfirmPassword,
        recoverySession: hasRecoverySession
      });
      setUsername(resetEmail.trim().toLowerCase());
      setPassword('');
      setHasRecoverySession(false);
      setRecovering(false);
      setResetStep('request');
      setStatusMsg('Password updated! You can now sign in with your new password.');
    } catch (err) {
      setError(err?.message || 'Could not update your password.');
    } finally {
      setSubmitting(false);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    if(submitting)return;
    setError('');
    const identity=username.trim();
    if (!identity || !password) {
      setError('Enter your email (or demo username) and password.');
      return;
    }
    // Backend-ready format check, NOT server-side identity verification.
    if(identity.includes('@')&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity)){
      setError('Enter a valid email address.');
      return;
    }
    setSubmitting(true);
    try {
      const accepted=await onLogin(identity,password);
      if(!accepted)setError('Invalid credentials. Check your details and try again.');
    }catch(err){
      setError(err?.message || 'Could not sign in. Please try again.');
    }finally{
      setSubmitting(false);
    }
  };

  return (
    <div className="business-auth">
      <div className="business-auth-layout">
        <section className="business-auth-intro" aria-label="AquaBest business portal">
          <div className="business-auth-brand">
            <img src={logo} alt="AquaBest" />
            <span>BUSINESS OPERATIONS</span>
          </div>
          <div className="business-auth-intro-copy">
            <p className="business-auth-kicker">YOUR WORKSPACE, SIMPLIFIED</p>
            <h1>One station.<br />One connected <em>team.</em></h1>
            <p className="business-auth-description">Manage orders, coordinate refills, track deliveries, and keep daily operations running smoothly—all from one place.</p>
            <div className="business-auth-benefits" aria-label="Workspace features">
              <span>Role-based workspaces</span>
              <span>Daily operations at a glance</span>
              <span>Designed for your team</span>
            </div>
          </div>
          <p className="business-auth-intro-footer">AquaBest Management System <span aria-hidden="true">·</span> Internal workspace</p>
        </section>
        <main className="business-auth-right">
          <div className="business-auth-mobile-brand">
            <img src={logo} alt="AquaBest" />
            <span>BUSINESS OPERATIONS</span>
            <ThemeToggle className="business-auth-theme" />
          </div>
          <div className="business-auth-card">
            {recovering ? (
              <>
                <div className="business-auth-heading">
                  <span className="business-auth-eyebrow">ACCOUNT RECOVERY</span>
                  <h2>{resetStep === 'request' ? 'Forgot your password?' : 'Set a new password'}</h2>
                  <p>
                    {resetStep === 'request'
                      ? 'Enter your registered employee work email to receive a password reset email.'
                      : hasRecoverySession
                        ? 'Your recovery link is verified. Choose a new password below.'
                        : `Enter the 6-digit recovery code sent to ${resetEmail} and set a new password.`}
                  </p>
                </div>

                {statusMsg && <p className="business-auth-success" role="status">{statusMsg}</p>}

                {resetStep === 'request' ? (
                  <form noValidate onSubmit={handleRequestReset}>
                    <label htmlFor="business-reset-email">Work email address</label>
                    <div className="business-auth-input">
                      <input
                        id="business-reset-email"
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        placeholder="staff@aquabest.com"
                        value={resetEmail}
                        onChange={(e) => { setResetEmail(e.target.value); setError(''); }}
                        required
                      />
                    </div>
                    {error && <p className="business-auth-error" role="alert">{error}</p>}
                    <button className="business-auth-button" type="submit" disabled={submitting || !resetEmail.trim()}>
                      {submitting ? 'Sending reset email…' : 'Send reset email'}
                    </button>
                  </form>
                ) : (
                  <form noValidate onSubmit={handleCompleteReset}>
                    {!hasRecoverySession && (
                      <>
                        <label htmlFor="business-reset-code">6-digit recovery code</label>
                        <div className="business-auth-input">
                          <input
                            id="business-reset-code"
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            placeholder="123456"
                            value={resetCode}
                            onChange={(e) => { setResetCode(e.target.value.replace(/\D/g, '')); setError(''); }}
                            required
                          />
                        </div>
                      </>
                    )}
                    <label htmlFor="business-reset-password">New password</label>
                    <div className="business-auth-input business-auth-password-input">
                      <input
                        id="business-reset-password"
                        type={showResetPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder="Min 8 chars, letters & numbers"
                        value={resetPassword}
                        onChange={(e) => { setResetPassword(e.target.value); setError(''); }}
                        required
                      />
                      <button
                        type="button"
                        className="business-auth-eye"
                        aria-label={showResetPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowResetPassword((v) => !v)}
                      >
                        {showResetPassword ? 'Hide' : 'Show'}
                      </button>
                    </div>
                    <label htmlFor="business-reset-confirm">Confirm new password</label>
                    <div className="business-auth-input">
                      <input
                        id="business-reset-confirm"
                        type={showResetPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        placeholder="Re-enter new password"
                        value={resetConfirmPassword}
                        onChange={(e) => { setResetConfirmPassword(e.target.value); setError(''); }}
                        required
                      />
                    </div>
                    {error && <p className="business-auth-error" role="alert">{error}</p>}
                    <button
                      className="business-auth-button"
                      type="submit"
                      disabled={submitting || (!hasRecoverySession && resetCode.length !== 6) || !resetPassword || !resetConfirmPassword}
                    >
                      {submitting ? 'Updating password…' : 'Update password'}
                    </button>
                  </form>
                )}

                <div className="business-auth-help" style={{ marginTop: 18 }}>
                  <strong>Need a new employee account?</strong>
                  <p>Staff accounts cannot self-register. Contact your Owner / Admin to have your business account created.</p>
                </div>
                <button
                  type="button"
                  className="business-auth-text-button"
                  style={{ marginTop: 14 }}
                  onClick={() => { setRecovering(false); setError(''); setStatusMsg(''); }}
                >
                  ← Back to sign in
                </button>
              </>
            ) : (
              <>
                <div className="business-auth-heading">
                  <span className="business-auth-eyebrow">WELCOME BACK</span>
                  <h2>Sign in to your workspace</h2>
                  <p>Enter your employee credentials to continue.</p>
                </div>
                <form noValidate onSubmit={submit}>
                  <label htmlFor="business-username">Email address or demo username</label>
                  <div className="business-auth-input">
                    <input id="business-username" type="text" inputMode="email" autoComplete="username" placeholder="Email or demo username" value={username} onChange={e => { setUsername(e.target.value); setError(''); }} required />
                  </div>
                  <div className="business-auth-password-label">
                    <label htmlFor="business-password">Password</label>
                    <button type="button" className="business-auth-text-button" onClick={openRecovery}>Forgot password?</button>
                  </div>
                  <div className="business-auth-input business-auth-password-input">
                    <input id="business-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" value={password} onChange={e => { setPassword(e.target.value); setError(''); }} required />
                    <button type="button" className="business-auth-eye" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(v => !v)}>{showPassword ? 'Hide' : 'Show'}</button>
                  </div>
                  {statusMsg && <p className="business-auth-success" role="status">{statusMsg}</p>}
                  {error && <p className="business-auth-error" role="alert">{error}</p>}
                  <button className="business-auth-button" type="submit" disabled={submitting}>{submitting?'Checking…':'Sign in'}</button>
                </form>
              </>
            )}
            <div className="business-auth-demo">
              <strong>Temporary demo login</strong>
              <p>Email/password verification is not connected yet. Existing demo usernames are still available for testing; the server will verify real employee email and password later.</p>
              {!recovering && (
                <>
                  <button type="button" className="business-auth-demo-toggle" aria-expanded={showDemoAccounts} onClick={() => setShowDemoAccounts(v => !v)}>
                    {showDemoAccounts ? 'Hide demo accounts' : 'View demo accounts'}
                  </button>
                  {showDemoAccounts && (
                    <div className="business-auth-demo-accounts">
                      {DEMO_BUSINESS_ACCOUNTS.map(a => (
                        <button key={a.username} type="button" onClick={() => { setUsername(a.username); setPassword(a.password); setError(''); }}>
                          <span>{a.label}</span><code>{a.username} / {a.password}</code>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="business-auth-bottom">
            For AquaBest Milan Residenze personnel <span aria-hidden="true">·</span> <a href="./">Customer website</a>
          </div>
        </main>
      </div>
    </div>
  );
}
