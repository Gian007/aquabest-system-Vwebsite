import { useState } from 'react';
import { FiCheckCircle, FiStar } from 'react-icons/fi';
import {
  MAX_REVIEW_COMMENT_LENGTH,
  isCustomerPickupOrder,
  isOrderEligibleForCustomerReview,
  submitCustomerOrderReview,
  validateCustomerReviewInput
} from '../services/customerReviewService.js';

function StarRow({ label, value, onChange, disabled = false }) {
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <span
        style={{
          fontSize: 11.5,
          fontWeight: 800,
          letterSpacing: '0.05em',
          textTransform: 'uppercase',
          color: 'var(--a-muted, #475569)'
        }}
      >
        {label}
      </span>
      <div role="radiogroup" aria-label={label} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {[1, 2, 3, 4, 5].map((star) => {
          const active = star <= value;
          return (
            <button
              key={star}
              type="button"
              role="radio"
              aria-checked={value === star}
              aria-label={`${star} star${star === 1 ? '' : 's'} for ${label}`}
              disabled={disabled}
              onClick={() => onChange(star)}
              style={{
                width: 40,
                height: 40,
                borderRadius: 10,
                border: active ? '1.5px solid #f59e0b' : '1px solid var(--a-line, #cbd5e1)',
                background: active ? 'rgba(245, 158, 11, 0.14)' : 'var(--a-surface, #ffffff)',
                color: active ? '#d97706' : '#94a3b8',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: disabled ? 'default' : 'pointer',
                transition: 'transform 120ms ease'
              }}
            >
              <FiStar
                size={20}
                aria-hidden="true"
                style={{ fill: active ? '#f59e0b' : 'none', stroke: 'currentColor' }}
              />
            </button>
          );
        })}
        {value > 0 && (
          <span className="tnum" style={{ fontSize: 12.5, fontWeight: 700, marginLeft: 4 }}>
            {value} / 5
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Customer Star Ratings & Feedback Card (PART 7.2).
 * Renders ONLY for successfully Delivered / Picked Up / Completed orders.
 * Never forced; prevents duplicate submission; strictly separate from operational delivery_reviews.
 */
export default function CustomerOrderRatingCard({
  order,
  existingReview = null,
  isDemo = false,
  embeddedInModal = false,
  onSubmitted,
  onClose
}) {
  const [deliveryRating, setDeliveryRating] = useState(0);
  const [waterQualityRating, setWaterQualityRating] = useState(0);
  const [staffServiceRating, setStaffServiceRating] = useState(0);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(existingReview);

  if (!isOrderEligibleForCustomerReview(order)) return null;

  const isPickup = isCustomerPickupOrder(order);
  const serviceRatingTitle = isPickup ? 'Pickup / Station Service' : 'Delivery Service';
  const serviceRatingHeading = isPickup ? 'PICKUP / STATION SERVICE' : 'DELIVERY SERVICE';

  const activeReview = existingReview || submitted;
  if (activeReview) {
    return (
      <div
        role="status"
        style={{
          marginTop: embeddedInModal ? 0 : 12,
          padding: embeddedInModal ? '14px 16px' : '12px 14px',
          borderRadius: 12,
          border: '1px solid rgba(16, 185, 129, 0.35)',
          background: 'rgba(16, 185, 129, 0.06)',
          display: 'grid',
          gap: 10
        }}
      >
        <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 14, color: '#047857' }}>
          <FiCheckCircle aria-hidden="true" /> Thank you for rating your AquaBest experience!
        </strong>
        <div style={{ display: 'grid', gap: 6, fontSize: 13 }} className="tnum">
          <span>Water Quality: <strong>{activeReview.waterQualityRating}/5 ★</strong></span>
          <span>{serviceRatingTitle}: <strong>{activeReview.deliveryRating}/5 ★</strong></span>
          <span>Staff Service: <strong>{activeReview.staffServiceRating}/5 ★</strong></span>
        </div>
        {activeReview.comment && (
          <p style={{ margin: 0, fontSize: 13, opacity: 0.9, lineHeight: 1.5 }}>&ldquo;{activeReview.comment}&rdquo;</p>
        )}
        {onClose && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="button" className="ab-shopee-btn primary" onClick={onClose}>
              Done
            </button>
          </div>
        )}
      </div>
    );
  }

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (saving) return;
    const check = validateCustomerReviewInput({
      deliveryRating,
      waterQualityRating,
      staffServiceRating,
      comment,
      serviceLabel: serviceRatingTitle
    });
    if (!check.valid) {
      setError(check.error);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = await submitCustomerOrderReview(
        {
          order,
          deliveryRating,
          waterQualityRating,
          staffServiceRating,
          comment
        },
        { isDemo }
      );
      setSubmitted(saved);
      onSubmitted?.(saved);
    } catch (err) {
      setError(err?.message || 'Could not submit feedback right now. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      aria-label={`Rate AquaBest order ${order.id}`}
      style={{
        marginTop: embeddedInModal ? 0 : 12,
        padding: embeddedInModal ? 0 : '14px',
        borderRadius: embeddedInModal ? 0 : 12,
        border: embeddedInModal ? 'none' : '1px solid var(--a-line, #d0dded)',
        background: embeddedInModal ? 'transparent' : 'var(--a-surface-subtle, rgba(16, 42, 92, 0.025))',
        display: 'grid',
        gap: 14
      }}
    >
      {!embeddedInModal && (
        <div>
          <strong style={{ fontSize: 13.5, letterSpacing: '0.03em' }}>
            HOW WAS YOUR AQUABEST EXPERIENCE?
          </strong>
          <p className="panel-hint" style={{ margin: '2px 0 0', fontSize: 12 }}>
            Optional — rate this completed order to help us keep water quality, {serviceRatingTitle.toLowerCase()}, and staff service at their best.
          </p>
        </div>
      )}

      <div style={{ display: 'grid', gap: 12 }}>
        <StarRow label="WATER QUALITY" value={waterQualityRating} onChange={setWaterQualityRating} disabled={saving} />
        <StarRow label={serviceRatingHeading} value={deliveryRating} onChange={setDeliveryRating} disabled={saving} />
        <StarRow label="STAFF SERVICE" value={staffServiceRating} onChange={setStaffServiceRating} disabled={saving} />
      </div>

      <label style={{ display: 'grid', gap: 5 }}>
        <span style={{ fontSize: 11.5, fontWeight: 800, letterSpacing: '0.05em', color: 'var(--a-muted, #475569)' }}>
          WRITTEN FEEDBACK (OPTIONAL)
        </span>
        <textarea
          className="form-control"
          rows={3}
          maxLength={MAX_REVIEW_COMMENT_LENGTH}
          value={comment}
          disabled={saving}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Tell us what went well or how we can improve..."
        />
      </label>

      {error && (
        <p className="onboarding-error" role="alert" style={{ margin: 0, fontSize: 12.5 }}>
          {error}
        </p>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
        {onClose && (
          <button
            type="button"
            className="ab-shopee-btn secondary"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          className="ab-shopee-btn primary"
          disabled={saving || deliveryRating === 0 || waterQualityRating === 0 || staffServiceRating === 0}
        >
          {saving ? 'Submitting…' : 'Submit Feedback'}
        </button>
      </div>
    </form>
  );
}

