import { useEffect, useState } from 'react';
import { FiAlertCircle, FiCheck, FiCopy, FiDownload, FiMaximize2, FiShield, FiX } from 'react-icons/fi';
import {
  FIXED_PAYMENT_METHODS,
  getPaymentMethodMeta,
  isDigitalPaymentMethod,
  loadPaymentConfigs,
  normalizePaymentMethodKey
} from '../services/paymentConfigService.js';
import {
  PAYMENT_REFERENCE_RULES,
  isDigitalMethodConfigured,
  normalizePaymentReference,
  validatePaymentReference
} from '../utils/paymentReferenceValidation.js';
import { PaymentMethodIcon } from './PaymentMethodIcons.jsx';
import { downloadQrImage } from '../utils/mobileFileExport.js';

export default function PaymentMethodSelector({
  value = 'Cash',
  onChange,
  mode = 'pos', // 'pos' | 'delivery' | 'pickup'
  amount = null,
  reference = '',
  onReferenceChange = null,
  requireReference = false,
  referenceError = '',
  disabled = false,
  allowCash = true
}) {
  const [configs, setConfigs] = useState(null);
  const [sheetMethodId, setSheetMethodId] = useState(null);
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadNote, setDownloadNote] = useState('');
  const [refTouched, setRefTouched] = useState(false);

  useEffect(() => {
    let active = true;
    loadPaymentConfigs().then((loaded) => {
      if (active) setConfigs(loaded);
    });
    return () => {
      active = false;
    };
  }, []);

  const selectedKey = normalizePaymentMethodKey(value);
  const selectedMeta = getPaymentMethodMeta(selectedKey);
  const selectedIsDigital = isDigitalPaymentMethod(selectedKey);
  const selectedRule = PAYMENT_REFERENCE_RULES[selectedKey] || null;
  const refValidation = selectedIsDigital ? validatePaymentReference(selectedKey, reference) : { valid: true, error: '' };
  const effectiveRefError = referenceError || (requireReference && (refTouched || Boolean(reference)) && !refValidation.valid ? refValidation.error : '');
  const sheetMeta = sheetMethodId ? getPaymentMethodMeta(sheetMethodId) : null;
  const sheetCfg = sheetMethodId && configs ? configs[sheetMethodId] : null;

  const handleSelect = (methodMeta) => {
    if (disabled) return;
    if (methodMeta.id !== 'cash' && configs && !isDigitalMethodConfigured(methodMeta.id, configs[methodMeta.id])) {
      return;
    }
    onChange?.(methodMeta.label, methodMeta.id);
    if (methodMeta.requiresQr) {
      setDownloadNote('');
      setCopied(false);
      setSheetMethodId(methodMeta.id);
    } else {
      setSheetMethodId(null);
    }
  };

  const handleCopyAccount = async (text) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadQr = async () => {
    if (!sheetCfg?.qrImageUrl || downloading) return;
    setDownloading(true);
    setDownloadNote('');
    try {
      const res = await downloadQrImage(
        sheetCfg.qrImageUrl,
        `AquaBest_${sheetMeta.label}_QR.png`,
        `AquaBest ${sheetMeta.label} Payment QR`
      );
      setDownloadNote(`Downloaded ${res.filename}`);
    } catch (err) {
      setDownloadNote(err?.message || 'Could not download QR image.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="ab-pay-selector">
      <div className="ab-pay-grid" role="radiogroup" aria-label="Payment method">
        {FIXED_PAYMENT_METHODS.filter((m) => allowCash || m.id !== 'cash').map((m) => {
          const isSelected = selectedKey === m.id;
          const cfg = configs?.[m.id];
          const isDisabledByAdmin = m.id !== 'cash' && cfg && cfg.enabled === false;
          const isUnconfigured = m.id !== 'cash' && configs != null && !isDisabledByAdmin && !isDigitalMethodConfigured(m.id, cfg);
          const isMethodUnavailable = isDisabledByAdmin || isUnconfigured;
          const displayLabel =
            m.id === 'cash' && mode === 'pickup'
              ? 'Pay Upon Pickup (Cash)'
              : mode === 'delivery'
                ? m.labelDelivery
                : mode === 'pickup'
                ? m.labelPickup
                : m.label;

          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              disabled={disabled || isMethodUnavailable}
              className={`ab-pay-card${isSelected ? ' is-selected' : ''}${m.id === 'cash' ? ' is-cash' : ''}${isMethodUnavailable ? ' is-unavailable' : ''}`}
              style={{
                '--pay-brand': m.brandColor,
                '--pay-brand-bg': m.brandBg,
                '--pay-brand-border': m.brandBorder
              }}
              onClick={() => handleSelect(m)}
            >
              <span className="ab-pay-icon-wrap" aria-hidden="true">
                <PaymentMethodIcon method={m.id} size={24} useBrandColor />
              </span>
              <span className="ab-pay-copy">
                <strong>{displayLabel}</strong>
                <small>
                  {m.id === 'cash'
                    ? mode === 'delivery'
                      ? 'Pay rider on handover'
                      : 'Direct cash payment'
                    : isDisabledByAdmin
                      ? 'Disabled by station Admin'
                      : isUnconfigured
                        ? 'Unavailable — not configured yet'
                        : cfg?.qrImageUrl
                          ? 'QR ready · Tap to view'
                          : 'Account ready · Tap for details'}
                </small>
              </span>
              <span className="ab-pay-radio" aria-hidden="true" />
            </button>
          );
        })}
      </div>

      {selectedIsDigital && (
        <div className="ab-pay-digital-bar">
          <div className="ab-pay-pending-note">
            <FiShield aria-hidden="true" />
            <span>
              <strong>{selectedMeta.label}</strong> records as <strong>Pending Verification</strong> until verified by Manager/Owner.
            </span>
          </div>
          <button
            type="button"
            className="ab-pay-view-qr-btn"
            onClick={() => setSheetMethodId(selectedKey)}
          >
            <FiMaximize2 aria-hidden="true" /> View {selectedMeta.label} QR &amp; Details
          </button>
        </div>
      )}

      {selectedIsDigital && onReferenceChange && (
        <div className="ab-pay-ref-field">
          <label htmlFor={`pay-ref-${mode}`}>
            {selectedMeta.label} Reference Number{' '}
            {requireReference ? <strong style={{ color: '#b42318' }}>* (Required)</strong> : '(optional)'}
          </label>
          <input
            id={`pay-ref-${mode}`}
            type="text"
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            required={requireReference}
            aria-required={requireReference}
            aria-invalid={Boolean(effectiveRefError)}
            className="form-control tnum"
            value={reference}
            onBlur={() => {
              setRefTouched(true);
              const cleaned = normalizePaymentReference(reference);
              if (cleaned !== reference) onReferenceChange(cleaned);
            }}
            onChange={(e) => onReferenceChange(e.target.value)}
            placeholder={selectedRule?.placeholder || `Enter ${selectedMeta.label} transfer reference`}
            maxLength={36}
          />
          {selectedRule?.hint && !effectiveRefError && (
            <small className="panel-hint" style={{ display: 'block', marginTop: 4 }}>
              {selectedRule.hint}
            </small>
          )}
          {effectiveRefError && (
            <p className="onboarding-error" role="alert" style={{ margin: '6px 0 0', fontSize: 12.5 }}>
              {effectiveRefError}
            </p>
          )}
        </div>
      )}

      {sheetMethodId && sheetMeta && (
        <div
          className="ab-qr-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ab-qr-sheet-title"
          onClick={() => setSheetMethodId(null)}
        >
          <div
            className="ab-qr-sheet"
            style={{ '--pay-brand': sheetMeta.brandColor }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ab-qr-sheet-head">
              <div className="ab-qr-sheet-brand">
                <span className="ab-pay-icon-wrap" style={{ '--pay-brand-bg': sheetMeta.brandBg }}>
                  <PaymentMethodIcon method={sheetMeta.id} size={26} useBrandColor />
                </span>
                <div>
                  <h3 id="ab-qr-sheet-title">{sheetMeta.label} Payment Details</h3>
                  {Number.isFinite(Number(amount)) && Number(amount) > 0 && (
                    <small className="tnum">Amount due: ₱{Number(amount).toLocaleString('en-PH')}</small>
                  )}
                </div>
              </div>
              <button
                type="button"
                className="ab-qr-close-icon"
                aria-label="Close payment QR sheet"
                onClick={() => setSheetMethodId(null)}
              >
                <FiX />
              </button>
            </div>

            <div className="ab-qr-stage">
              {sheetCfg?.qrImageUrl ? (
                <div className="ab-qr-frame">
                  <img
                    src={sheetCfg.qrImageUrl}
                    alt={`AquaBest ${sheetMeta.label} Payment QR Code`}
                    className="ab-qr-image"
                  />
                </div>
              ) : (
                <div className="ab-qr-empty">
                  <FiAlertCircle size={28} aria-hidden="true" />
                  <strong>QR not configured by Admin yet</strong>
                  <p>
                    Ask the Owner / Super Admin to upload the official {sheetMeta.label} QR code under{' '}
                    <strong>Payment Settings</strong>.
                  </p>
                </div>
              )}
            </div>

            <div className="ab-qr-details">
              {sheetCfg?.accountName && (
                <div className="ab-qr-detail-row">
                  <span>Account Name</span>
                  <strong>{sheetCfg.accountName}</strong>
                </div>
              )}
              {sheetCfg?.accountNumber && (
                <div className="ab-qr-detail-row">
                  <span>{sheetMeta.accountNumberLabel || 'Account Number'}</span>
                  <div className="ab-qr-copy-wrap">
                    <strong className="tnum">{sheetCfg.accountNumber}</strong>
                    <button
                      type="button"
                      className="ab-qr-copy-btn"
                      onClick={() => handleCopyAccount(sheetCfg.accountNumber)}
                    >
                      {copied ? <><FiCheck /> Copied</> : <><FiCopy /> Copy</>}
                    </button>
                  </div>
                </div>
              )}
              <p className="ab-qr-instructions">
                {sheetCfg?.instructions ||
                  `Transfer via ${sheetMeta.label} and share your reference number for station verification.`}
              </p>
              <div className="ab-qr-status-banner">
                <FiShield aria-hidden="true" />
                <span>
                  Payment status remains <strong>Pending Verification</strong> until confirmed by station management.
                </span>
              </div>
            </div>

            {downloadNote && <p className="ab-qr-feedback" role="status">{downloadNote}</p>}

            <div className="ab-qr-actions">
              {sheetCfg?.qrImageUrl && (
                <button
                  type="button"
                  className="ab-qr-download-btn"
                  disabled={downloading}
                  onClick={handleDownloadQr}
                >
                  <FiDownload aria-hidden="true" /> {downloading ? 'Preparing…' : 'Download QR'}
                </button>
              )}
              <button
                type="button"
                className="ab-qr-close-btn"
                onClick={() => setSheetMethodId(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
