import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiCheck, FiMapPin, FiX } from 'react-icons/fi';
import SmartAddressFields from './SmartAddressFields.jsx';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap.js';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import {
  formatStructuredAddress,
  validateStructuredAddress
} from '../utils/stationMapConfig.js';
import './deliveryAddressDialog.css';

const ADDRESS_KEYS = [
  'locationType',
  'tower',
  'floorNo',
  'unitNo',
  'businessName',
  'buildingArea',
  'deliveryInstructions',
  'street',
  'barangay',
  'city',
  'landmark',
  'gallonLabel',
  'latitude',
  'longitude'
];

function pickAddressFields(source = {}) {
  const picked = {};
  for (const key of ADDRESS_KEYS) {
    picked[key] = source[key] ?? (key === 'locationType' ? 'milan' : key === 'barangay' ? 'Fairview' : key === 'city' ? 'Quezon City' : key === 'latitude' || key === 'longitude' ? null : '');
  }
  return picked;
}

function DeliveryAddressDialogContent({
  value,
  idPrefix,
  title,
  confirmLabel,
  onCancel,
  onConfirm
}) {
  const [draft, setDraft] = useState(() => pickAddressFields(value));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const close = () => { if (!savingRef.current) onCancel?.(); };
  const dialogRef = useRef(null);
  const closeBtnRef = useRef(null);
  const errorRef = useRef(null);

  useModalFocusTrap(true, dialogRef, {
    onClose: close,
    initialFocusRef: closeBtnRef
  });

  // On desktop (>= 900px), expand the interactive Leaflet map in the right column immediately
  // without altering SmartAddressFields or CustomerLocationPinPicker internals.
  useEffect(() => {
    if (typeof window === 'undefined' || window.innerWidth < 900) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const expandBtn = dialogRef.current?.querySelector('.ab-pin-picker .ab-pin-action-btn[aria-expanded="false"]');
      if (expandBtn instanceof HTMLElement) {
        expandBtn.click();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const handleConfirm = async () => {
    if (savingRef.current) return;
    setError('');
    const validationError = validateStructuredAddress(draft);
    if (validationError) {
      setError(validationError);
      window.requestAnimationFrame(() => {
        errorRef.current?.focus({ preventScroll: false });
      });
      return;
    }
    const formatted = formatStructuredAddress(draft);
    savingRef.current = true;
    setSaving(true);
    try {
      await onConfirm?.({
        ...draft,
        ...formatted,
        gallonLabel: String(draft.gallonLabel || '').trim() || formatted.gallonLabel
      });
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'delivery-address-save'));
      window.requestAnimationFrame(() => errorRef.current?.focus());
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div
      className="ab-addr-modal-backdrop"
      role="presentation"
      onClick={close}
    >
      <div
        ref={dialogRef}
        className="ab-addr-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ab-addr-modal-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ab-addr-modal-head">
          <div className="ab-addr-modal-title-wrap">
            <span className="ab-addr-modal-kicker">DELIVERY LOCATION</span>
            <h2 id="ab-addr-modal-title">
              <FiMapPin size={17} aria-hidden="true" /> {title}
            </h2>
            <p>Choose your location type, enter unit/street details, and optionally pin your gate or building.</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="ab-addr-modal-close"
            aria-label="Close delivery address dialog"
            disabled={saving}
            onClick={close}
          >
            <FiX size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="ab-addr-modal-body" inert={saving ? true : undefined}>
          <SmartAddressFields
            idPrefix={idPrefix}
            value={draft}
            onChange={(nextAddr) => {
              setDraft((prev) => ({ ...prev, ...nextAddr }));
              setError('');
            }}
            compactHint="Use GPS or open the map to pin your exact building or gate for accurate routing."
          />

          {error && (
            <div ref={errorRef} tabIndex={-1} className="ab-addr-modal-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="ab-addr-modal-foot">
          <button type="button" className="ab-addr-btn-cancel" onClick={close} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="ab-addr-btn-confirm" onClick={handleConfirm} disabled={saving}>
            <FiCheck size={16} aria-hidden="true" /> {saving ? 'Saving…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Dedicated accessible Delivery Address & Map Pin modal (UI-05).
 * Mounts fresh draft state on open so Cancel discards uncommitted edits cleanly.
 */
export default function DeliveryAddressDialog({
  open,
  value,
  idPrefix = 'signup-addr',
  title = 'Delivery Address & Map Pin',
  confirmLabel = 'Confirm Delivery Address',
  onCancel,
  onConfirm
}) {
  if (!open) return null;
  const dialog = (
    <DeliveryAddressDialogContent
      value={value}
      idPrefix={idPrefix}
      title={title}
      confirmLabel={confirmLabel}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}
