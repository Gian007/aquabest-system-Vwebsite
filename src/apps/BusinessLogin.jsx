import { useResendCooldown } from '../hooks/useResendCooldown.js';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import { useState } from 'react';
import { FiCheckCircle, FiEye, FiEyeOff, FiMail } from 'react-icons/fi';
import logo from '../assets/AquaBest logo.png';
import ThemeToggle from '../components/ThemeToggle.jsx';
import { DEMO_BUSINESS_ACCOUNTS, isDemoBusinessMode, requestBusinessPasswordReset } from '../services/businessAuth.js';
import './businessLogin.css';

export default function BusinessLogin({ onLogin, onDemoLogin, notice = '' }) {
  const demoMode = isDemoBusinessMode();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [cooldown, startCooldown] = useResendCooldown();
  const [recoverySent, setRecoverySent] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (submitting) return;
    setError('');
    const identity = email.trim();
    if (!identity || !password) {
      setError('Invalid email or password');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity)) {
      setError('Enter a valid email address.');
      return;
    }
    setSubmitting(true);
    try {
      const accepted = await onLogin(identity, password);
      if (!accepted) setError('Invalid email or password');
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'business-sign-in'));
      setPassword('');
    } finally {
      setSubmitting(false);
    }
  };

  const submitRecovery = async (event) => {
    event.preventDefault();
    if (submitting || cooldown) return;
    setError('');
    setRecoverySent('');
    const targetEmail = (recoveryEmail || email).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
      setError('Enter your registered employee email address.');
      return;
    }
    setSubmitting(true);
    try {
      await requestBusinessPasswordReset(targetEmail);
      startCooldown();
      setRecoverySent('If an account exists for this email, password reset instructions will be sent. Check your inbox and spam folder.');
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'business-password-reset'));
    } finally {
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
          <div className="business-auth-top-bar">
            <div className="business-auth-mobile-brand">
              <img src={logo} alt="AquaBest" />
              <span>BUSINESS OPERATIONS</span>
            </div>
            <ThemeToggle className="business-auth-theme" />
          </div>
          <div className="business-auth-card">
            {recovering ? (
              <>
                <div className="business-auth-heading">
                  <span className="business-auth-eyebrow">PASSWORD RECOVERY</span>
                  <h2>Reset your password</h2>
                  <p>Enter your employee email address and we&apos;ll send a secure password reset link.</p>
                </div>
                {recoverySent && (
                  <p className="business-auth-success" role="status" style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <FiCheckCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden="true" />
                    <span>{recoverySent}</span>
                  </p>
                )}
                <form noValidate onSubmit={submitRecovery}>
                  <label htmlFor="business-recovery-email">Employee email address</label>
                  <div className="business-auth-input">
                    <input
                      id="business-recovery-email"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      placeholder="you@aquabest.com"
                      value={recoveryEmail}
                      onChange={(e) => { setRecoveryEmail(e.target.value); setError(''); }}
                      required
                    />
                  </div>
                  {error && <p className="business-auth-error" role="alert">{error}</p>}
                  <button type="submit" className="business-auth-button" disabled={submitting || cooldown > 0}>
                    <FiMail size={15} style={{ marginRight: 6, verticalAlign: -2 }} aria-hidden="true" />
                    {submitting ? 'Sending reset link…' : cooldown ? 'Resend in ' + cooldown + 's' : recoverySent ? 'Resend link' : 'Send Password Reset Link'}
                  </button>
                </form>
                <div className="business-auth-help" style={{ marginTop: 14 }}>
                  <strong>Need immediate help?</strong>
                  <p>For employee access, contact your Owner or Admin.</p>
                  <a href={import.meta.env.BASE_URL + 'register'}>Create a customer account</a>
                </div>
                <button
                  type="button"
                  className="business-auth-text-button"
                  style={{ marginTop: 10 }}
                  onClick={() => { setRecovering(false); setRecoverySent(''); setError(''); }}
                >
                  Back to sign in
                </button>
              </>
            ) : (
              <>
                <div className="business-auth-heading">
                  <span className="business-auth-eyebrow">WELCOME BACK</span>
                  <h2>Sign in to your workspace</h2>
                  <p>Enter your employee credentials to continue.</p>
                </div>
                {notice && <p className="business-auth-success" role="status">{notice}</p>}
                <form noValidate onSubmit={submit}>
                  <label htmlFor="business-email">Employee email address</label>
                  <div className="business-auth-input">
                    <input id="business-email" type="email" inputMode="email" autoComplete="username" placeholder="you@aquabest.com" value={email} onChange={e => { setEmail(e.target.value); setError(''); }} required />
                  </div>
                  <div className="business-auth-password-label">
                    <label htmlFor="business-password">Password</label>
                    <button
                      type="button"
                      className="business-auth-text-button"
                      onClick={() => {
                        setRecoveryEmail(email.trim());
                        setRecoverySent('');
                        setRecovering(true);
                        setError('');
                      }}
                    >
                      Forgot password?
                    </button>
                  </div>
                  <div className="business-auth-input business-auth-password-input">
                    <input id="business-password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" value={password} onChange={e => { setPassword(e.target.value); setError(''); }} required />
                    <button
                      type="button"
                      className="business-auth-eye"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowPassword(v => !v)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      {showPassword ? <FiEyeOff size={16} aria-hidden="true" /> : <FiEye size={16} aria-hidden="true" />}
                    </button>
                  </div>
                  {error && <p className="business-auth-error" role="alert">{error}</p>}
                  <button className="business-auth-button" type="submit" disabled={submitting}>{submitting ? 'Checking…' : 'Sign in'}</button>
                </form>
                {demoMode && onDemoLogin && (
                  <section className="business-auth-demo" aria-label="Local demo quick sign-in">
                    <div className="business-auth-demo-head">
                      <span>LOCAL DEMO MODE</span>
                      <small>Quick Role Sign-In · Password: Demo1234!</small>
                    </div>
                    <div className="business-auth-demo-accounts">
                      {DEMO_BUSINESS_ACCOUNTS.map((acct) => (
                        <button
                          key={acct.role}
                          type="button"
                          onClick={() => onDemoLogin(acct.role)}
                        >
                          <span>
                            <strong>{acct.roleLabel}</strong>
                            <small>{acct.label}</small>
                          </span>
                          <code>{acct.email}</code>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
          </div>
          <div className="business-auth-bottom">
            For AquaBest Milan Residenze personnel <span aria-hidden="true">·</span> <a href="./">Customer website</a>
          </div>
        </main>
      </div>
    </div>
  );
}
