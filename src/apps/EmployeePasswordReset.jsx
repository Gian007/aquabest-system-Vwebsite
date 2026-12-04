import { useState } from 'react';
import logo from '../assets/AquaBest logo.png';
import ThemeToggle from '../components/ThemeToggle.jsx';
import './businessLogin.css';

export default function EmployeePasswordReset({ session, onPasswordChanged, onLogout }) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (password.length < 12) return setError('Use at least 12 characters for your new password.');
    if (password !== confirmation) return setError('The passwords do not match.');
    setBusy(true);
    try {
      await onPasswordChanged(password);
    } catch (changeError) {
      setError(changeError?.message || 'Could not update your password. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return <div className="business-auth">
    <div className="business-auth-layout">
      <section className="business-auth-intro" aria-label="AquaBest business portal">
        <div className="business-auth-brand"><img src={logo} alt="AquaBest" /><span>BUSINESS OPERATIONS</span></div>
        <div className="business-auth-intro-copy">
          <p className="business-auth-kicker">SECURE YOUR ACCOUNT</p>
          <h1>One quick step.<br />Then get to <em>work.</em></h1>
          <p className="business-auth-description">Choose a private password for your AquaBest employee account. Your workspace unlocks after it is updated.</p>
        </div>
        <p className="business-auth-intro-footer">AquaBest Management System <span aria-hidden="true">·</span> Internal workspace</p>
      </section>
      <main className="business-auth-right">
        <div className="business-auth-mobile-brand"><img src={logo} alt="AquaBest" /><span>BUSINESS OPERATIONS</span><ThemeToggle className="business-auth-theme" /></div>
        <div className="business-auth-card">
          <div className="business-auth-heading">
            <span className="business-auth-eyebrow">FIRST SIGN-IN</span>
            <h2>Set your new password</h2>
            <p>Welcome{session?.label ? `, ${session.label}` : ''}. Your temporary password must be replaced before you can access the workspace.</p>
          </div>
          <form noValidate onSubmit={submit}>
            <label htmlFor="employee-new-password">New password</label>
            <div className="business-auth-input"><input id="employee-new-password" type="password" autoComplete="new-password" value={password} onChange={(event) => { setPassword(event.target.value); setError(''); }} minLength={12} required /></div>
            <div className="business-auth-password-label"><label htmlFor="employee-confirm-password">Confirm new password</label></div>
            <div className="business-auth-input"><input id="employee-confirm-password" type="password" autoComplete="new-password" value={confirmation} onChange={(event) => { setConfirmation(event.target.value); setError(''); }} minLength={12} required /></div>
            <p className="business-auth-reset-hint">Use at least 12 characters. Do not reuse a password from another account.</p>
            {error && <p className="business-auth-error" role="alert">{error}</p>}
            <button className="business-auth-button" type="submit" disabled={busy}>{busy ? 'Updating password…' : 'Save New Password'}</button>
            <button className="business-auth-text-button business-auth-reset-logout" type="button" onClick={onLogout} disabled={busy}>Sign out</button>
          </form>
        </div>
        <div className="business-auth-bottom">AquaBest Milan Residenze <span aria-hidden="true">·</span> Secure employee access</div>
      </main>
    </div>
  </div>;
}
