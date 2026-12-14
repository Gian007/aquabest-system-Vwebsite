import {
  getOrderProcessSteps,
  getOrderRef,
  getPaymentStatusBadge,
  parseCancellationMeta
} from '../utils/orderStatusWorkflow.js';
import { formatPaymentMethodLabel } from './PaymentMethodIcons.jsx';
import './orderMetaBadges.css';

export function getOwnershipBadgeMeta(order) {
  const raw = String(order?.ownership || 'own').trim().toLowerCase();
  if (raw === 'lent') return { label: 'Borrowed Bottle', tone: 'borrowed' };
  if (raw === 'sold') return { label: 'Bought Bottle', tone: 'bought' };
  return { label: 'Own Container', tone: 'own' };
}

export default function OrderMetaStrip({
  order,
  showProcessTrail = true,
  showPayment = true,
  showOwnership = true,
  showCancelMeta = true,
  compact = false
}) {
  if (!order) return null;
  const ref = getOrderRef(order);
  const payment = getPaymentStatusBadge(order);
  const ownershipMeta = getOwnershipBadgeMeta(order);
  const methodLabel = formatPaymentMethodLabel(order.paymentMethod || order.method || 'Cash');
  const steps = showProcessTrail ? getOrderProcessSteps(order) : [];
  const cancelMeta = showCancelMeta ? parseCancellationMeta(order) : null;
  const isRush = Boolean(order.isRush || order.is_rush);

  return (
    <div className={'ab-meta-strip' + (compact ? ' is-compact' : '')}>
      <div className="ab-meta-row">
        {isRush && (
          <span
            className="ab-pay-pill is-unpaid"
            style={{ background: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca', fontWeight: 800 }}
            title="Rush priority order"
          >
            RUSH
          </span>
        )}
        {ref && (
          <span className="ab-ref-pill tnum" title={`Order Reference ${ref}`}>
            Ref {ref}
          </span>
        )}
        {showPayment && (
          <span className={`ab-pay-pill is-${payment.tone}`}>
            {payment.label} · {methodLabel}
          </span>
        )}
        {showOwnership && (
          <span className={`ab-own-pill is-${ownershipMeta.tone}`}>
            {ownershipMeta.label}
          </span>
        )}
        {steps.map((step) => (
          <span
            key={step}
            className={'ab-step-pill' + (step === 'Cancelled' ? ' is-cancelled' : step === 'Walk-in' ? ' is-walkin' : '')}
          >
            {step}
          </span>
        ))}
      </div>
      {cancelMeta && (
        <p className="ab-cancel-meta-line" role="status">
          <strong>Cancelled{cancelMeta.actor ? ` by ${cancelMeta.actor}` : ''}:</strong> {cancelMeta.reason}
          {cancelMeta.detail ? ` — ${cancelMeta.detail}` : ''}
          {cancelMeta.at ? ` · ${cancelMeta.at}` : ''}
        </p>
      )}
    </div>
  );
}
