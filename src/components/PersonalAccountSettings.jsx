import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiShield, FiX } from 'react-icons/fi';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap.js';
import { formatPhoneE164PH, validatePasswordStrength } from '../services/customerAuth.js';
import { changePersonalPassword, prepareAvatar, requestPersonalEmailChange, requestPersonalPasswordCode,
  saveEmployeeDetails, savePersonalAvatar, savePersonalTheme } from '../services/personalProfileService.js';
import { formatRoleLabel } from '../utils/portalLabels.js';
import ProfileAvatar from './ProfileAvatar.jsx';
import PhonePHInput from './PhonePHInput.jsx';
import './personalAccount.css';

function ProfilePictureForm({ account, profile, pending, run, onProfileUpdated }) {
  const [picture, setPicture] = useState(undefined);
  const [preview, setPreview] = useState('');
  const fileInput = useRef(null);
  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);

  const reset = () => {
    setPreview('');
    setPicture(undefined);
    if (fileInput.current) fileInput.current.value = '';
  };

  return (
    <section className="ab-account-section">
      <h3>Profile picture</h3>
      <div className="ab-account-avatar-row">
        <ProfileAvatar name={profile.name} src={picture === null ? '' : picture ? preview : account.avatarUrl} className="ab-account-avatar-preview" />
        <div className="ab-account-avatar-meta">
          <label className="ab-account-field">Choose a picture
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" disabled={Boolean(pending)} onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) run('Preparing picture…', async () => {
                const prepared = await prepareAvatar(file);
                setPreview(URL.createObjectURL(prepared));
                setPicture(prepared);
              });
              event.target.value = '';
            }} />
          </label>
          <small>JPEG, PNG, or WebP, up to 5 MB. Cropped to a square automatically.</small>
        </div>
      </div>
      <div className="ab-account-actions">
        <button type="button" disabled={Boolean(pending) || (!account.avatarUrl && !profile.avatar_path && !picture)} onClick={() => { reset(); setPicture(null); }}>Remove</button>
        <button type="button" disabled={Boolean(pending) || picture === undefined} onClick={reset}>Cancel</button>
        <button type="button" className="ab-account-primary" disabled={Boolean(pending) || picture === undefined} onClick={() =>
          run('Saving profile…', async (progress) => {
            await savePersonalAvatar(account.userId, profile.avatar_path, picture, progress);
            reset();
            account.reload();
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('aquabest:profile-updated', { detail: { userId: account.userId } }));
            }
            onProfileUpdated?.();
          }, picture === null ? 'Profile picture removed.' : 'Profile picture saved.')}>Save picture</button>
      </div>
    </section>
  );
}

export default function PersonalAccountSettings({ account, showDetails = false, onBusy, onProfileUpdated }) {
  const [pending, setPending] = useState('');
  const [feedback, setFeedback] = useState(null);
  const lock = useRef(false);
  const { profile } = account;

  const run = async (progress, action, success) => {
    if (lock.current) return;
    lock.current = true;
    setPending(progress);
    setFeedback(null);
    onBusy?.(true);
    try {
      await action(setPending);
      if (success) setFeedback({ message: success });
    } catch (error) {
      setFeedback({ message: error?.message || 'Could not complete the account update.', error: true });
    } finally {
      lock.current = false;
      setPending('');
      onBusy?.(false);
    }
  };

  if (!account.enabled) return <p>Sign in to a connected AquaBest account to edit these settings.</p>;
  if (account.loading) return <p role="status">Loading account…</p>;
  if (account.error || !profile) return (
    <div><p role="alert">{account.error || 'The account profile is unavailable.'}</p>
      <button type="button" onClick={account.reload}>Retry</button></div>
  );
  if (!profile.email_verified) return <p>Verify your sign-in email before editing these account settings.</p>;

  return (
    <div className="ab-account-settings">
      {showDetails && (
        <section className="ab-account-identity-card" aria-label="Account identity summary">
          <div className="ab-account-identity-row">
            <strong>{profile.name}</strong>
            <span className="ab-account-role-badge">
              <FiShield size={12} aria-hidden="true" /> {formatRoleLabel(profile.role)} (Read-only)
            </span>
          </div>
          <small>Sign-in email: <strong>{profile.email}</strong>{account.isDemo ? ' · Local Demo Mode' : ''}</small>
        </section>
      )}
      {pending && <p className="ab-account-feedback" role="status">{pending}</p>}
      {feedback && <p className="ab-account-feedback" role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
      <ProfilePictureForm account={account} profile={profile} pending={pending} run={run} onProfileUpdated={onProfileUpdated} />
      {showDetails && (
        <form className="ab-account-section" key={(profile.name || '') + (profile.phone || '')} onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const inputName = String(form.get('name') || '').trim();
          const inputPhone = String(form.get('phone') || '').trim();
          const phone = inputPhone && formatPhoneE164PH(inputPhone);
          run('Saving contact details…', async () => {
            if (inputName.length < 2) throw new Error('Enter your full name.');
            if (inputPhone && !phone) throw new Error('Enter a valid Philippine mobile number.');
            await saveEmployeeDetails(inputName, phone || null, account.userId);
            onProfileUpdated?.({ label: inputName, phone: phone || '' });
            account.reload();
          }, 'Contact details saved.');
        }}>
          <h3>Personal details</h3>
          <label className="ab-account-field">Full name
            <input name="name" autoComplete="name" defaultValue={profile.name} maxLength={180} required />
          </label>
          <PhoneField phone={profile.phone} />
          <div className="ab-account-actions"><button type="submit" className="ab-account-primary" disabled={Boolean(pending)}>Save personal details</button></div>
        </form>
      )}
      <form key={profile.theme} className="ab-account-section" onSubmit={(event) => {
        event.preventDefault();
        const theme = new FormData(event.currentTarget).get('theme');
        run('Saving appearance…', async () => {
          await savePersonalTheme(theme, account.userId);
          window.dispatchEvent(new CustomEvent('aquabest:theme', { detail: theme }));
          account.reload();
        }, 'Appearance saved.');
      }}>
        <h3>Appearance</h3>
        <label className="ab-account-field">Theme
          <select name="theme" defaultValue={profile.theme || document.documentElement.dataset.theme || 'light'}>
            <option value="light">Light</option><option value="dark">Dark</option>
          </select>
        </label>
        <div className="ab-account-actions"><button type="submit" className="ab-account-primary" disabled={Boolean(pending)}>Save theme</button></div>
      </form>
      <details className="ab-account-section">
        <summary>Change sign-in email</summary>
        <p>Current email: <strong>{profile.email}</strong></p>
        <form onSubmit={(event) => {
          event.preventDefault();
          const email = String(new FormData(event.currentTarget).get('email') || '').trim();
          run('Requesting confirmation…', () => requestPersonalEmailChange(email, profile.role !== 'customer'),
            'Follow the confirmation links sent by AquaBest to complete the change.');
        }}>
          <label className="ab-account-field">New email <input name="email" type="email" required autoComplete="email" /></label>
          <div className="ab-account-actions"><button type="submit" disabled={Boolean(pending)}>Send confirmation</button></div>
        </form>
      </details>
      <details className="ab-account-section">
        <summary>Change password</summary>
        <form onSubmit={(event) => {
          event.preventDefault();
          const element = event.currentTarget;
          const form = new FormData(element);
          run('Changing password…', async () => {
            const password = String(form.get('password') || '');
            const strength = validatePasswordStrength(password);
            if (!strength.valid) throw new Error(`Password requirements: ${strength.errors.join(', ')}.`);
            if (password !== form.get('confirm')) throw new Error('The new passwords do not match.');
            await changePersonalPassword(form.get('current'), password, String(form.get('code') || '').trim());
            element.reset();
          }, account.isDemo ? 'Demo password check passed (live password updates persist in Supabase Auth).' : 'Password changed.');
        }}>
          <label className="ab-account-field">Current password <input name="current" type="password" autoComplete="current-password" required /></label>
          <label className="ab-account-field">New password <input name="password" type="password" autoComplete="new-password" minLength={8} required /></label>
          <label className="ab-account-field">Confirm new password <input name="confirm" type="password" autoComplete="new-password" minLength={8} required /></label>
          <label className="ab-account-field">Security code (if requested) <input name="code" inputMode="numeric" autoComplete="one-time-code" /></label>
          <div className="ab-account-actions">
            <button type="button" disabled={Boolean(pending)} onClick={() => run('Requesting security code…', requestPersonalPasswordCode, account.isDemo ? 'Demo mode: live security codes are sent via Supabase Auth.' : 'Check your verified inbox for the security code.')}>Request security code</button>
            <button type="submit" className="ab-account-primary" disabled={Boolean(pending)}>Save new password</button>
          </div>
        </form>
      </details>
    </div>
  );
}

function PhoneField({ phone }) {
  const [value, setValue] = useState(phone || '');
  return (
    <div className="ab-account-field">
      <label htmlFor="ab-employee-account-phone">Philippine mobile number</label>
      <PhonePHInput id="ab-employee-account-phone" value={value} onChange={setValue} />
      <input type="hidden" name="phone" value={value} />
    </div>
  );
}

export function BusinessAccountDialog({ account, onClose, onProfileUpdated }) {
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const [busy, setBusy] = useState(false);
  const close = () => { if (!busy) onClose(); };
  useModalFocusTrap(true, dialog, { onClose: close, initialFocusRef: closeButton });
  return createPortal(
    <div className="ab-account-backdrop" onClick={close}>
      <article className="ab-account-dialog" role="dialog" aria-modal="true" aria-labelledby="ab-business-account-title"
        ref={dialog} onClick={(event) => event.stopPropagation()} tabIndex={-1}>
        <header><h2 id="ab-business-account-title">My Account</h2>
          <button ref={closeButton} type="button" onClick={close} disabled={busy} aria-label="Close account settings"><FiX /></button>
        </header>
        <div className="ab-account-dialog-body"><PersonalAccountSettings account={account} showDetails onBusy={setBusy} onProfileUpdated={onProfileUpdated} /></div>
      </article>
    </div>, document.body
  );
}
