import { useEffect, useState } from 'react';
import { FiSave, FiShield } from 'react-icons/fi';
import { formatMoney } from '../data/managerDemo.js';
import {
  loadLocalVerificationRules,
  loadVerificationRules,
  normalizeVerificationRules,
  saveVerificationRules
} from '../services/orderVerificationService.js';

export default function AdminOrderVerificationCard({ actorName = 'Owner / Super Admin', onSaved }) {
  const [savedRules, setSavedRules] = useState(() => loadLocalVerificationRules());
  const [draft, setDraft] = useState(() => loadLocalVerificationRules());
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    let active = true;
    loadVerificationRules().then((loaded) => {
      if (active && loaded) {
        setSavedRules(loaded);
        setDraft(loaded);
      }
    });
    return () => { active = false; };
  }, []);

  const preview = normalizeVerificationRules(draft);

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setFeedback('');
    try {
      const res = await saveVerificationRules(draft, { actorName });
      setSavedRules(res.rules);
      setDraft(res.rules);
      const msg = res.rules.enabled
        ? `Order verification gate saved: Orders above ${formatMoney(res.rules.high_value_threshold_php)}, over ${res.rules.max_items_per_order} containers, or ${res.rules.rapid_order_max_count + 1}+ rapid orders within ${res.rules.rapid_order_window_minutes} mins require Manager Verification.`
        : 'Order verification gate disabled (all orders auto-queue without manager hold).';
      setFeedback(msg);
      onSaved?.(msg, res.rules);
    } catch (err) {
      setFeedback(err?.message || 'Could not save order verification settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mgmt-card owner-schedule-card" style={{ marginTop: 14 }}>
      <div className="owner-schedule-head">
        <div>
          <strong>
            <FiShield size={16} aria-hidden="true" /> High-Value &amp; Anti-Spam Manager Verification Gate
          </strong>
          <p className="mgmt-sub" style={{ margin: '4px 0 0' }}>
            Automatically hold high-value orders (e.g. above ₱300 / ₱400) or suspected spam submissions in <strong>Pending Manager Verification</strong> before refilling or dispatch begins.
          </p>
        </div>
        <span className={'mgmt-pill ' + (savedRules.enabled ? '' : 'ok')}>
          {savedRules.enabled ? `Hold > ${formatMoney(savedRules.high_value_threshold_php)}` : 'Gate OFF'}
        </span>
      </div>

      <div className="ab-switch-row" style={{ marginTop: 12 }}>
        <div>
          <strong style={{ display: 'block', fontSize: 13.5, color: 'var(--a-navy)' }}>
            Manager Verification Gate ({draft.enabled ? 'ON' : 'OFF'})
          </strong>
          <small className="mgmt-sub">
            {draft.enabled
              ? 'Flagged orders wait for Manager or Admin approval before entering the active staff refilling queue.'
              : 'Flagged checks are paused; orders proceed directly to the operations queue.'}
          </small>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={draft.enabled}
          aria-label="Toggle high-value and anti-spam manager verification gate"
          className={'ab-switch-btn' + (draft.enabled ? ' is-on' : '')}
          onClick={() => setDraft((prev) => ({ ...prev, enabled: !prev.enabled }))}
        >
          <span className="ab-switch-knob" />
        </button>
      </div>

      <div className="mgmt-formgrid" style={{ marginTop: 12 }}>
        <div className="mgmt-field">
          <label htmlFor="verif-threshold">High-Value Threshold (₱)</label>
          <input
            id="verif-threshold"
            type="number"
            min="50"
            max="100000"
            step="10"
            value={draft.high_value_threshold_php}
            onChange={(e) => setDraft((p) => ({ ...p, high_value_threshold_php: e.target.value }))}
          />
        </div>
        <div className="mgmt-field">
          <label htmlFor="verif-max-items">Max Containers Before Review</label>
          <input
            id="verif-max-items"
            type="number"
            min="2"
            max="200"
            step="1"
            value={draft.max_items_per_order}
            onChange={(e) => setDraft((p) => ({ ...p, max_items_per_order: e.target.value }))}
          />
        </div>
        <div className="mgmt-field">
          <label htmlFor="verif-window-mins">Anti-Spam Window (Minutes)</label>
          <input
            id="verif-window-mins"
            type="number"
            min="1"
            max="180"
            step="1"
            value={draft.rapid_order_window_minutes}
            onChange={(e) => setDraft((p) => ({ ...p, rapid_order_window_minutes: e.target.value }))}
          />
        </div>
        <div className="mgmt-field">
          <label htmlFor="verif-rapid-max">Prior Orders in Window Before Hold</label>
          <input
            id="verif-rapid-max"
            type="number"
            min="1"
            max="20"
            step="1"
            value={draft.rapid_order_max_count}
            onChange={(e) => setDraft((p) => ({ ...p, rapid_order_max_count: e.target.value }))}
          />
        </div>
      </div>

      <div className="owner-actions" style={{ marginTop: 12 }}>
        <button type="button" className="mgmt-btn" disabled={saving} onClick={handleSave}>
          <FiSave /> {saving ? 'Saving…' : 'Save Verification Gate Rules'}
        </button>
        <button
          type="button"
          className="mgmt-btn secondary"
          onClick={() => setDraft((p) => ({ ...p, high_value_threshold_php: 300 }))}
        >
          Preset ₱300
        </button>
        <button
          type="button"
          className="mgmt-btn secondary"
          onClick={() => setDraft((p) => ({ ...p, high_value_threshold_php: 400 }))}
        >
          Preset ₱400
        </button>
      </div>

      <p className="mgmt-sub" style={{ marginTop: 8 }}>
        Active rule: {preview.enabled
          ? `Hold orders > ${formatMoney(preview.high_value_threshold_php)}, > ${preview.max_items_per_order} containers, or ${preview.rapid_order_max_count + 1}+ rapid orders within ${preview.rapid_order_window_minutes} mins.`
          : 'Verification gate disabled.'}
      </p>
      {feedback && <p className="mgmt-notice" role="status" style={{ marginTop: 8 }}>{feedback}</p>}
    </div>
  );
}
