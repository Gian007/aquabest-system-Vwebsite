import { useState } from 'react';
import { FiCheckCircle, FiEye, FiEyeOff, FiMail } from 'react-icons/fi';
import logo from '../assets/AquaBest logo.png';
import ThemeToggle from '../components/ThemeToggle.jsx';
import { requestBusinessPasswordReset } from '../services/businessAuth.js';
import './businessLogin.css';

export default function BusinessLogin({ onLogin, notice = '' }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState('');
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
      const msg = String(err?.message || '');
      setError(/not linked to an active|unavailable|internet/i.test(msg) ? msg : 'Invalid email or password');
    } finally {
      setSubmitting(false);
    }
  };

  const submitRecovery = async (event) => {
    event.preventDefault();
    if (submitting) return;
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
      setRecoverySent(`If an active employee account exists for ${targetEmail}, a password reset link has been sent. Check your inbox and spam folder.`);
    } catch (err) {
      setError(err?.message || 'Could not send reset email right now.');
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
          <div className="business-auth-mobile-brand">
            <img src={logo} alt="AquaBest" />
            <span>BUSINESS OPERATIONS</span>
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
                  <button type="submit" className="business-auth-button" disabled={submitting}>
                    <FiMail size={15} style={{ marginRight: 6, verticalAlign: -2 }} aria-hidden="true" />
                    {submitting ? 'Sending reset link…' : 'Send Password Reset Link'}
                  </button>
                </form>
                <div className="business-auth-help" style={{ marginTop: 14 }}>
                  <strong>Need immediate help?</strong>
                  <p>You can also ask your Owner / Admin to send a temporary password from Employee Management.</p>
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
