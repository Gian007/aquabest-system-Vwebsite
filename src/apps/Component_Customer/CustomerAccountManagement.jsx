import { useState } from 'react';
import { FiArrowLeft, FiMapPin, FiSave } from 'react-icons/fi';
import PersonalAccountSettings from '../../components/PersonalAccountSettings.jsx';
import PhonePHInput from '../../components/PhonePHInput.jsx';
import { formatPhoneE164PH } from '../../services/customerAuth.js';
import { formatUserFacingSupabaseError } from '../../services/supabaseClient.js';

const profileFields = (customer) => ({
  firstName: customer?.firstName || '',
  lastName: customer?.lastName || '',
  suffix: customer?.suffix || '',
  phone: formatPhoneE164PH(customer?.phone) || customer?.phone || ''
});

export default function CustomerAccountManagement({ customer, account, onSave, onEditAddress, onBack }) {
  const [form, setForm] = useState(() => profileFields(customer));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const update = (key, value) => {
    setForm((current) => ({ ...current, [key]: value }));
    setError('');
    setSuccess('');
  };

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      await onSave(form);
      setSuccess('Your account details have been saved.');
    } catch (saveError) {
      setError(formatUserFacingSupabaseError(saveError, 'customer-account-save'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="customer-account-page order-screen" aria-labelledby="account-management-title">
      <button type="button" className="customer-account-back" onClick={onBack}>
        <FiArrowLeft aria-hidden="true" /> Back
      </button>
      <div className="order-page-heading">
        <span className="order-step-pill">Your Profile</span>
        <h1 id="account-management-title">Account Management</h1>
        <p>Update the contact details used for your AquaBest account and deliveries.</p>
      </div>

      <form className="order-panel customer-account-form" onSubmit={submit}>
        <h2>Personal details</h2>
        <div className="customer-signup-grid">
          <div className="customer-field-group">
            <label htmlFor="account-first-name">First name</label>
            <input id="account-first-name" className="form-control" autoComplete="given-name" maxLength={80} required value={form.firstName} onChange={(event) => update('firstName', event.target.value)} />
          </div>
          <div className="customer-field-group">
            <label htmlFor="account-last-name">Last name</label>
            <input id="account-last-name" className="form-control" autoComplete="family-name" maxLength={100} required value={form.lastName} onChange={(event) => update('lastName', event.target.value)} />
          </div>
          <div className="customer-field-group">
            <label htmlFor="account-suffix">Suffix (optional)</label>
            <select id="account-suffix" className="form-control" value={form.suffix} onChange={(event) => update('suffix', event.target.value)}>
              <option value="">None</option>
              <option value="Jr.">Jr.</option>
              <option value="Sr.">Sr.</option>
              <option value="II">II</option>
              <option value="III">III</option>
              <option value="IV">IV</option>
            </select>
          </div>
          <div className="customer-field-group">
            <label htmlFor="account-phone">Philippine mobile number</label>
            <PhonePHInput
              id="account-phone"
              value={form.phone}
              onChange={(nextPhone) => update('phone', nextPhone)}
              required
              showStatus
            />
          </div>
          <div className="customer-field-group customer-account-email">
            <label htmlFor="account-email">Sign-in email</label>
            <input id="account-email" className="form-control" type="email" value={customer?.email || ''} disabled readOnly />
            <small>Email address is verified and managed by secure sign-in.</small>
          </div>
        </div>

        {error && <p className="onboarding-error" role="alert">{error}</p>}
        {success && <p className="customer-account-success" role="status">{success}</p>}

        <div className="customer-account-actions">
          <button type="submit" className="btn order-primary" disabled={saving}>
            <FiSave aria-hidden="true" /> {saving ? 'Saving…' : 'Save Account Details'}
          </button>
          {onEditAddress && (
            <button type="button" className="btn customer-account-address" onClick={onEditAddress}>
              <FiMapPin aria-hidden="true" /> Update Saved Address &amp; Map Pin
            </button>
          )}
        </div>
      </form>
      <PersonalAccountSettings account={account} />
    </section>
  );
}
