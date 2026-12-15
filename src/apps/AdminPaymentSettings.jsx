import { useEffect, useState } from 'react';
import {
  FiActivity,
  FiAlertTriangle,
  FiCheckCircle,
  FiLock,
  FiSave,
  FiTrash2,
  FiUpload
} from 'react-icons/fi';
import {
  FIXED_PAYMENT_METHODS,
  loadPaymentConfigAuditLogsWithStatus,
  loadPaymentConfigsWithStatus,
  removePaymentQrImage,
  savePaymentConfig,
  uploadPaymentQrImage,
  validateQrImageFile
} from '../services/paymentConfigService.js';
import { PaymentMethodIcon, formatPaymentMethodLabel } from '../components/PaymentMethodIcons.jsx';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import {
  loadDownPaymentPolicy,
  loadDownPaymentPolicyRemote,
  persistDownPaymentPolicy
} from '../utils/paymentBalance.js';

export default function AdminPaymentSettings({ isOwner = false, actorName = 'Admin', onNotify }) {
  const [configs, setConfigs] = useState(null);
  const [downPaymentDraft, setDownPaymentDraft] = useState(() => loadDownPaymentPolicy());
  const [dpFeedback, setDpFeedback] = useState('');
  const [auditLogs, setAuditLogs] = useState([]);
  const [backendWarning, setBackendWarning] = useState('');
  const [savingId, setSavingId] = useState('');
  const [errorByMethod, setErrorByMethod] = useState({});
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([
      loadPaymentConfigsWithStatus(),
      loadPaymentConfigAuditLogsWithStatus(),
      loadDownPaymentPolicyRemote()
    ]).then(([cfgRes, logRes, dpPolicy]) => {
      if (!active) return;
      setConfigs(cfgRes.configs);
      setAuditLogs(logRes.logs);
      if (dpPolicy) setDownPaymentDraft(dpPolicy);
      const warnings = [cfgRes.error, logRes.error].filter(Boolean);
      setBackendWarning(warnings.join(' | '));
    });
    return () => {
      active = false;
    };
  }, []);

  if (!isOwner) {
    return (
      <div className="mgmt-card" role="alert">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <FiLock size={20} />
          <div>
            <strong>Admin Access Required</strong>
            <p className="mgmt-sub" style={{ margin: '4px 0 0' }}>
              Payment Settings can only be edited by an authorized Admin account.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const updateDraft = (methodId, field, value) => {
    setConfigs((prev) => ({
      ...prev,
      [methodId]: {
        ...(prev?.[methodId] || {}),
        [field]: value
      }
    }));
    setErrorByMethod((prev) => ({ ...prev, [methodId]: '' }));
  };

  const handleSaveDetails = async (methodMeta) => {
    const entry = configs?.[methodMeta.id];
    if (!entry) return;
    setSavingId(methodMeta.id);
    setFeedback('');
    try {
      const { configs: updated, auditEntry } = await savePaymentConfig(
        methodMeta.id,
        {
          enabled: entry.enabled,
          accountName: entry.accountName,
          accountNumber: entry.accountNumber,
          instructions: entry.instructions,
          _auditAction: `Saved ${methodMeta.label} account settings`
        },
        { name: actorName }
      );
      setConfigs(updated);
      setAuditLogs((prev) => [auditEntry, ...prev].slice(0, 50));
      setBackendWarning('');
      const msg = `${methodMeta.label} payment settings saved and logged.`;
      setFeedback(msg);
      onNotify?.(msg);
    } catch (err) {
      setErrorByMethod((prev) => ({ ...prev, [methodMeta.id]: err?.message || 'Could not save settings.' }));
    } finally {
      setSavingId('');
    }
  };

  const handleQrFileChange = async (methodMeta, e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const validation = validateQrImageFile(file);
    if (!validation.valid) {
      setErrorByMethod((prev) => ({ ...prev, [methodMeta.id]: validation.error }));
      return;
    }
    setSavingId(methodMeta.id);
    setErrorByMethod((prev) => ({ ...prev, [methodMeta.id]: '' }));
    try {
      const { configs: updated, auditEntry } = await uploadPaymentQrImage(methodMeta.id, file, { name: actorName });
      setConfigs(updated);
      setAuditLogs((prev) => [auditEntry, ...prev].slice(0, 50));
      setBackendWarning('');
      const msg = `${methodMeta.label} QR image uploaded successfully.`;
      setFeedback(msg);
      onNotify?.(msg);
    } catch (err) {
      setErrorByMethod((prev) => ({ ...prev, [methodMeta.id]: err?.message || 'QR upload failed.' }));
    } finally {
      setSavingId('');
    }
  };

  const handleRemoveQr = async (methodMeta) => {
    setSavingId(methodMeta.id);
    try {
      const { configs: updated, auditEntry } = await removePaymentQrImage(methodMeta.id, { name: actorName });
      setConfigs(updated);
      setAuditLogs((prev) => [auditEntry, ...prev].slice(0, 50));
      setBackendWarning('');
      const msg = `${methodMeta.label} QR image removed.`;
      setFeedback(msg);
      onNotify?.(msg);
    } catch (err) {
      setErrorByMethod((prev) => ({ ...prev, [methodMeta.id]: err?.message || 'Could not remove QR.' }));
    } finally {
      setSavingId('');
    }
  };

  return (
    <div className="ab-pay-settings">
      {backendWarning && (
        <div className="mgmt-notice" role="alert" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <FiAlertTriangle aria-hidden="true" />
          <span>{formatUserFacingSupabaseError(backendWarning, 'payment-settings-sync')}</span>
        </div>
      )}

      {feedback && (
        <div className="mgmt-toast" role="status" style={{ position: 'static', marginBottom: 14 }}>
          <FiCheckCircle aria-hidden="true" /> {feedback}
        </div>
      )}

      <div className="mgmt-card ab-pay-settings-intro">
        <strong>Fixed 4-Method AquaBest Payment System</strong>
        <p className="mgmt-sub" style={{ margin: '6px 0 0' }}>
          Configure station account details and upload QR images (PNG, JPG, or WEBP · max 5 MB) for{' '}
          <strong>GCash</strong>, <strong>BPI</strong>, and <strong>BDO</strong>. Cash requires no QR or account
          details. Past orders keep an immutable payment snapshot so changing details here never alters historical
          records.
        </p>
      </div>

      <div className="ab-pay-settings-grid">
        {FIXED_PAYMENT_METHODS.map((m) => {
          const entry = configs?.[m.id] || {};
          const isCash = m.id === 'cash';
          const isSaving = savingId === m.id;
          const errMsg = errorByMethod[m.id];

          return (
            <section
              key={m.id}
              className="mgmt-card ab-pay-config-card"
              style={{ '--pay-brand': m.brandColor, '--pay-brand-bg': m.brandBg }}
            >
              <div className="ab-pay-config-head">
                <div className="ab-pay-config-brand">
                  <span className="ab-pay-icon-wrap">
                    <PaymentMethodIcon method={m.id} size={26} useBrandColor />
                  </span>
                  <div>
                    <h3>{m.label}</h3>
                    <small>
                      {isCash
                        ? 'Always active · No QR or account required'
                        : entry.qrImageUrl
                          ? 'QR image active'
                          : 'No QR uploaded yet'}
                    </small>
                  </div>
                </div>
                {!isCash && (
                  <label className="ab-pay-toggle">
                    <input
                      type="checkbox"
                      checked={entry.enabled !== false}
                      onChange={(e) => updateDraft(m.id, 'enabled', e.target.checked)}
                    />
                    <span>{entry.enabled !== false ? 'Enabled' : 'Disabled'}</span>
                  </label>
                )}
              </div>

              {isCash ? (
                <p className="mgmt-sub" style={{ margin: '10px 0 0' }}>
                  Cash payments are accepted directly at the walk-in counter and by riders on delivery handover.
                </p>
              ) : (
                <div className="ab-pay-config-body">
                  <div className="ab-pay-field-row">
                    <div className="mgmt-field">
                      <label htmlFor={`cfg-name-${m.id}`}>Account Name</label>
                      <input
                        id={`cfg-name-${m.id}`}
                        type="text"
                        value={entry.accountName || ''}
                        onChange={(e) => updateDraft(m.id, 'accountName', e.target.value)}
                        placeholder={`AquaBest ${m.label} Account Name`}
                      />
                    </div>
                    <div className="mgmt-field">
                      <label htmlFor={`cfg-num-${m.id}`}>{m.accountNumberLabel || 'Account Number'}</label>
                      <input
                        id={`cfg-num-${m.id}`}
                        type="text"
                        value={entry.accountNumber || ''}
                        onChange={(e) => updateDraft(m.id, 'accountNumber', e.target.value)}
                        placeholder={m.accountNumberPlaceholder || 'Enter account number'}
                      />
                    </div>
                  </div>

                  <div className="mgmt-field">
                    <label htmlFor={`cfg-inst-${m.id}`}>Payment Instructions</label>
                    <textarea
                      id={`cfg-inst-${m.id}`}
                      rows={2}
                      value={entry.instructions || ''}
                      onChange={(e) => updateDraft(m.id, 'instructions', e.target.value)}
                      placeholder={`Instructions shown to staff and customers for ${m.label}`}
                    />
                  </div>

                  <div className="ab-pay-qr-admin-box">
                    {entry.qrImageUrl ? (
                      <div className="ab-pay-qr-preview">
                        <img src={entry.qrImageUrl} alt={`${m.label} QR preview`} />
                        <div className="ab-pay-qr-preview-actions">
                          <label className="mgmt-btn secondary ab-upload-label">
                            <FiUpload aria-hidden="true" /> Replace QR
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={(e) => handleQrFileChange(m, e)}
                              disabled={isSaving}
                              hidden
                            />
                          </label>
                          <button
                            type="button"
                            className="mgmt-btn secondary ab-remove-qr-btn"
                            disabled={isSaving}
                            onClick={() => handleRemoveQr(m)}
                          >
                            <FiTrash2 aria-hidden="true" /> Remove QR
                          </button>
                        </div>
                      </div>
                    ) : (
                      <label className="ab-pay-qr-dropzone">
                        <FiUpload size={20} aria-hidden="true" />
                        <strong>Upload {m.label} QR Image</strong>
                        <small>PNG, JPG, or WEBP · Max 5 MB</small>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => handleQrFileChange(m, e)}
                          disabled={isSaving}
                          hidden
                        />
                      </label>
                    )}
                  </div>

                  {errMsg && (
                    <p className="mgmt-err" role="alert" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <FiAlertTriangle aria-hidden="true" /> {errMsg}
                    </p>
                  )}

                  <div className="ab-pay-config-footer">
                    <small className="mgmt-sub">
                      {entry.updatedAt
                        ? `Updated ${new Date(entry.updatedAt).toLocaleString('en-PH')} by ${entry.updatedByName}`
                        : 'Not saved yet'}
                    </small>
                    <button
                      type="button"
                      className="mgmt-btn"
                      disabled={isSaving}
                      onClick={() => handleSaveDetails(m)}
                    >
                      <FiSave aria-hidden="true" /> {isSaving ? 'Saving…' : `Save ${m.label}`}
                    </button>
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>

      <section className="mgmt-card" style={{ marginTop: 14, marginBottom: 14 }} aria-label="Down payment configuration">
        <div className="ab-switch-row">
          <div>
            <strong style={{ display: 'block', fontSize: 15, color: 'var(--a-navy)' }}>
              Down Payment Policy ({downPaymentDraft.enabled ? 'Enabled' : 'Disabled'})
            </strong>
            <small className="mgmt-sub">
              Optional configurable down payment rule. Orders with a verified down payment remain Partially Paid until the remaining balance is collected.
            </small>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(downPaymentDraft.enabled)}
            aria-label="Toggle down payment policy"
            className={'ab-switch-btn' + (downPaymentDraft.enabled ? ' is-on' : '')}
            onClick={() => {
              setDpFeedback('');
              setDownPaymentDraft((prev) => ({ ...prev, enabled: !prev.enabled }));
            }}
          >
            <span className="ab-switch-knob" />
          </button>
        </div>

        <div className="mgmt-formgrid" style={{ marginTop: 12 }}>
          <div className="mgmt-field">
            <label htmlFor="dp-mode">Down Payment Calculation Mode</label>
            <select
              id="dp-mode"
              disabled={!downPaymentDraft.enabled}
              value={downPaymentDraft.mode}
              onChange={(e) => setDownPaymentDraft((p) => ({ ...p, mode: e.target.value }))}
            >
              <option value="percent">Percentage of Order Total (%)</option>
              <option value="fixed">Fixed Peso Amount (₱)</option>
            </select>
          </div>
          <div className="mgmt-field">
            <label htmlFor="dp-value">
              {downPaymentDraft.mode === 'fixed' ? 'Fixed Down Payment (₱)' : 'Down Payment Percentage (%)'}
            </label>
            <input
              id="dp-value"
              type="number"
              min="0"
              max={downPaymentDraft.mode === 'fixed' ? '100000' : '100'}
              step="1"
              disabled={!downPaymentDraft.enabled}
              value={downPaymentDraft.value}
              onChange={(e) => setDownPaymentDraft((p) => ({ ...p, value: e.target.value }))}
            />
          </div>
          <div className="mgmt-field">
            <label htmlFor="dp-applies">Applies To</label>
            <select
              id="dp-applies"
              disabled={!downPaymentDraft.enabled}
              value={downPaymentDraft.appliesTo}
              onChange={(e) => setDownPaymentDraft((p) => ({ ...p, appliesTo: e.target.value }))}
            >
              <option value="delivery">Delivery Orders</option>
              <option value="online_payment">Online / Digital Payments Only</option>
              <option value="all">All Orders</option>
            </select>
          </div>
          <div className="mgmt-field">
            <label htmlFor="dp-min-order">Minimum Order Amount (₱)</label>
            <input
              id="dp-min-order"
              type="number"
              min="0"
              step="1"
              disabled={!downPaymentDraft.enabled}
              value={downPaymentDraft.minOrderAmount}
              onChange={(e) => setDownPaymentDraft((p) => ({ ...p, minOrderAmount: e.target.value }))}
            />
          </div>
        </div>

        <div className="ab-switch-row" style={{ marginTop: 10 }}>
          <div>
            <strong style={{ display: 'block', fontSize: 13.5 }}>
              Allow Zero-Down-Payment Online Delivery ({downPaymentDraft.allowZeroDownOnlineDelivery ? 'Allowed' : 'Blocked — Standard Policy'})
            </strong>
            <small className="mgmt-sub">
              Keep OFF to block unpaid online delivery requests and require either full electronic payment or the configured electronic down payment (default 30%). Self-pickup and POS are never forced into delivery down payment rules.
            </small>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(downPaymentDraft.allowZeroDownOnlineDelivery)}
            aria-label="Toggle zero down payment online delivery"
            className={'ab-switch-btn' + (downPaymentDraft.allowZeroDownOnlineDelivery ? ' is-on' : '')}
            onClick={() => setDownPaymentDraft((p) => ({ ...p, allowZeroDownOnlineDelivery: !p.allowZeroDownOnlineDelivery }))}
          >
            <span className="ab-switch-knob" />
          </button>
        </div>

        <div className="mgmt-field" style={{ marginTop: 10 }}>
          <label htmlFor="dp-instructions">Customer Down Payment Instructions</label>
          <input
            id="dp-instructions"
            type="text"
            maxLength={300}
            disabled={!downPaymentDraft.enabled}
            value={downPaymentDraft.instructions}
            onChange={(e) => setDownPaymentDraft((p) => ({ ...p, instructions: e.target.value }))}
          />
        </div>

        {dpFeedback && <p className="mgmt-notice" role="status" style={{ marginTop: 10 }}>{dpFeedback}</p>}

        <div className="owner-actions" style={{ marginTop: 10 }}>
          <button
            type="button"
            className="mgmt-btn"
            onClick={async () => {
              const res = await persistDownPaymentPolicy(downPaymentDraft, { actorName });
              const saved = res.policy;
              setDownPaymentDraft(saved);
              const msg = saved.enabled
                ? `Down payment policy saved (${saved.mode === 'fixed' ? `₱${saved.value}` : `${saved.value}%`})${res.persistedToSupabase ? ' to Supabase' : ' locally'}.`
                : 'Down payment policy disabled.';
              setDpFeedback(msg);
              onNotify?.(msg);
            }}
          >
            <FiSave aria-hidden="true" /> Save Down Payment Policy
          </button>
        </div>
      </section>

      <section className="mgmt-card ab-pay-audit-section">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <FiActivity aria-hidden="true" />
          <h3 style={{ margin: 0, fontSize: 16 }}>Payment Configuration Audit Trail</h3>
        </div>
        {auditLogs.length ? (
          <div className="ab-pay-audit-list">
            {auditLogs.slice(0, 15).map((log) => (
              <div key={log.id} className="ab-pay-audit-row">
                <div>
                  <strong>{log.action}</strong>
                  <small>
                    Method: {formatPaymentMethodLabel(log.methodId || 'cash')} · By {log.changedByName}
                  </small>
                </div>
                <small className="tnum">
                  {log.createdAt ? new Date(log.createdAt).toLocaleString('en-PH') : ''}
                </small>
              </div>
            ))}
          </div>
        ) : (
          <p className="mgmt-sub" style={{ margin: 0 }}>
            No payment configuration edits recorded yet. Every account or QR update is logged here automatically.
          </p>
        )}
      </section>
    </div>
  );
}
