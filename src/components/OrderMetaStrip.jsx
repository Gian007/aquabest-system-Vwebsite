import {
  getOrderProcessSteps,
  getOrderRef,
  getPaymentStatusBadge,
  parseCancellationMeta
} from '../utils/orderStatusWorkflow.js';
import { formatPaymentMethodLabel } from './PaymentMethodIcons.jsx';
import './orderMetaBadges.css';

export default function OrderMetaStrip({
  order,
  showProcessTrail = true,
  showPayment = true,
  showCancelMeta = true,
  compact = false
}) {
  if (!order) return null;
  const ref = getOrderRef(order);
  const payment = getPaymentStatusBadge(order);
  const methodLabel = formatPaymentMethodLabel(order.paymentMethod || order.method || 'Cash');
  const steps = showProcessTrail ? getOrderProcessSteps(order) : [];
  const cancelMeta = showCancelMeta ? parseCancellationMeta(order) : null;

  return (
    <div className={'ab-meta-strip' + (compact ? ' is-compact' : '')}>
      <div className="ab-meta-row">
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
