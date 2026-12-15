import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiCheck, FiImage, FiX } from 'react-icons/fi';
import { formatMoney } from '../data/managerDemo.js';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap.js';
import {
  buildDigitalReceiptImage,
  buildDigitalReceiptModel
} from '../utils/digitalReceipt.js';
import { formatShortBottleId } from '../utils/shortIds.js';
import './digitalReceiptModal.css';

export default function DigitalReceiptModal({
  order,
  products = null,
  customerFallback = null,
  onClose
}) {
  const [downloadedLabel, setDownloadedLabel] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [exportError, setExportError] = useState('');
  const dialog = useRef(null);
  const closeButton = useRef(null);
  useModalFocusTrap(Boolean(order), dialog, { onClose, initialFocusRef: closeButton });
  const receipt = useMemo(
    () => buildDigitalReceiptModel(order, { products, customerFallback }),
    [order, products, customerFallback]
  );

  if (!order || !receipt) return null;

  const handleSaveImage = async () => {
    if (preparing) return;
    setPreparing(true);
    setExportError('');
    setDownloadedLabel('');
    try {
      const file = await buildDigitalReceiptImage(receipt);
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setDownloadedLabel('Receipt image download started.');
    } catch (error) {
      if (error.name !== 'AbortError') setExportError(error.message || 'Could not prepare the receipt image.');
    } finally { setPreparing(false); }
  };

  const assignedBottleIds = Array.isArray(order?.assignedBottleIds)
    ? order.assignedBottleIds
    : Array.isArray(order?.assigned_bottle_ids)
      ? order.assigned_bottle_ids
      : [];

  const badgeTone = receipt.isCancelled ? 'is-cancelled' : receipt.isPaid ? 'is-paid' : 'is-unpaid';

  const modalContent = (
    <div className="ab-receipt-overlay" role="presentation" onClick={() => onClose?.()}>
      <section
        className="ab-receipt-modal"
        role="dialog"
        ref={dialog}
        tabIndex={-1}
        aria-modal="true"
        aria-label={`${receipt.documentTitle} for order ${receipt.orderId}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ab-receipt-head">
          <div>
            <span className={'ab-receipt-kicker ' + badgeTone}>{receipt.documentTitle}</span>
            <h2>{receipt.stationName}</h2>
            <p>{receipt.stationBranch}</p>
          </div>
          <button ref={closeButton} type="button" className="ab-receipt-close" aria-label="Close receipt" onClick={() => onClose?.()}>
            <FiX size={18} />
          </button>
        </div>

        <div className="ab-receipt-scroll-body">
        <div
          className="ab-unofficial-receipt-banner"
          role="note"
          aria-label="Unofficial receipt notice"
          style={{
            background: '#fff7ed',
            border: '2px solid #c2410c',
            borderRadius: 10,
            padding: '10px 12px',
            marginBottom: 12,
            textAlign: 'center'
          }}
        >
          <strong style={{ display: 'block', fontSize: 13, fontWeight: 900, letterSpacing: '0.04em', color: '#9a3412' }}>
            {receipt.unofficialBanner || 'UNOFFICIAL RECEIPT — FOR REFERENCE ONLY'}
          </strong>
          <p style={{ margin: '4px 0 0', fontSize: 11.5, lineHeight: 1.4, color: '#7c2d12', fontWeight: 600 }}>
            {receipt.nonBirDisclaimer || 'This document is for transaction reference only and is not a BIR-registered invoice or official receipt.'}
          </p>
        </div>
        <div className="ab-receipt-paper">
          <div className="ab-receipt-row">
            <span>Receipt ID</span>
            <strong className="tnum">{receipt.receiptId}</strong>
          </div>
          <div className="ab-receipt-row">
            <span>Order Ref</span>
            <strong className="tnum">{receipt.orderId}</strong>
          </div>
          {receipt.processSummary && (
            <div className="ab-receipt-row">
              <span>Processes</span>
              <strong>{receipt.processSummary}</strong>
            </div>
          )}
          <div className="ab-receipt-row">
            <span>Date &amp; Time</span>
            <strong className="tnum">{receipt.dateTime}</strong>
          </div>
          <div className="ab-receipt-row">
            <span>Status</span>
            <strong className={'ab-receipt-status ' + (receipt.status === 'Cancelled' ? 'is-cancelled' : '')}>
              {receipt.status}
            </strong>
          </div>

          <hr className="ab-receipt-divider" />

          <div className="ab-receipt-row">
            <span>Customer</span>
            <strong>{receipt.customerName}</strong>
          </div>
          {receipt.gallonLabel && (
            <div className="ab-receipt-row">
              <span>Gallon Label</span>
              <strong>{receipt.gallonLabel}</strong>
            </div>
          )}
          {assignedBottleIds.length > 0 && (
            <div className="ab-receipt-row">
              <span>Bottle ID{assignedBottleIds.length > 1 ? 's' : ''}</span>
              <strong className="tnum">{assignedBottleIds.map((bid) => formatShortBottleId(bid)).join(', ')}</strong>
            </div>
          )}
          {receipt.phone && (
            <div className="ab-receipt-row">
              <span>Contact</span>
              <strong className="tnum">{receipt.phone}</strong>
            </div>
          )}
          <div className="ab-receipt-row">
            <span>Service</span>
            <strong>{receipt.service}</strong>
          </div>
          {receipt.address && (
            <div className="ab-receipt-row">
              <span>Address</span>
              <strong>{receipt.address}</strong>
            </div>
          )}

          <hr className="ab-receipt-divider" />

          <div className="ab-receipt-items">
            <div className="ab-receipt-items-head">
              <span>Item</span>
              <span>Amount</span>
            </div>
            {receipt.items.length ? (
              receipt.items.map((item, idx) => (
                <div className="ab-receipt-item" key={`${item.id}-${idx}`}>
                  <div>
                    <strong>{item.name}</strong>
                    {item.customDetail && <small style={{ display: 'block' }}>{item.customDetail}</small>}
                    <small className="tnum">{item.quantity} × {formatMoney(item.unitPrice)}</small>
                  </div>
                  <strong className="tnum">{formatMoney(item.lineTotal)}</strong>
                </div>
              ))
            ) : (
              <div className="ab-receipt-item">
                <div><strong>Water Refill Order</strong></div>
                <strong className="tnum">{formatMoney(receipt.totalAmount)}</strong>
              </div>
            )}
          </div>

          <hr className="ab-receipt-divider" />

          {(receipt.deliveryFee > 0 || receipt.deliveryDistanceKm != null) && (
            <>
              <div className="ab-receipt-row">
                <span>Subtotal</span>
                <strong className="tnum">{formatMoney(receipt.subtotal)}</strong>
              </div>
              {receipt.deliveryDistanceKm != null && (
                <div className="ab-receipt-row">
                  <span>Pin Distance</span>
                  <strong className="tnum">{receipt.deliveryDistanceKm.toFixed(2)} km</strong>
                </div>
              )}
              <div className="ab-receipt-row">
                <span>Delivery Fee</span>
                <strong className="tnum">{receipt.deliveryFee > 0 ? formatMoney(receipt.deliveryFee) : 'Free (₱0)'}</strong>
              </div>
            </>
          )}
          {receipt.isRush && (
            <div className="ab-receipt-row">
              <span>Priority Handling</span>
              <strong>{receipt.rushFee > 0 ? `RUSH ORDER (+${formatMoney(receipt.rushFee)})` : 'RUSH ORDER'}</strong>
            </div>
          )}
          <div className="ab-receipt-row ab-receipt-total">
            <span>Total Amount</span>
            <strong className="tnum">{formatMoney(receipt.totalAmount)}</strong>
          </div>
          {(receipt.requiredDownPayment > 0 || receipt.amountPaid > 0 || receipt.isPartiallyPaid) && (
            <>
              {receipt.requiredDownPayment > 0 && (
                <div className="ab-receipt-row">
                  <span>Required Down Payment</span>
                  <strong className="tnum">{formatMoney(receipt.requiredDownPayment)}</strong>
                </div>
              )}
              <div className="ab-receipt-row">
                <span>Amount Paid</span>
                <strong className="tnum">{formatMoney(receipt.amountPaid)}</strong>
              </div>
              <div className="ab-receipt-row">
                <span>Remaining Balance</span>
                <strong className="tnum">{formatMoney(receipt.remainingBalance)}</strong>
              </div>
            </>
          )}
          <div className="ab-receipt-row">
            <span>Payment Method</span>
            <strong>{receipt.paymentMethod}</strong>
          </div>
          <div className="ab-receipt-row">
            <span>Payment Status</span>
            <strong>{receipt.paymentStatus}</strong>
          </div>
          {receipt.paymentReference && (
            <div className="ab-receipt-row">
              <span>Reference</span>
              <strong className="tnum">{receipt.paymentReference}</strong>
            </div>
          )}
          {receipt.cancelReason && (
            <div className="ab-receipt-row">
              <span>Cancelled</span>
              <strong>{receipt.cancelledBy ? `${receipt.cancelledBy} — ${receipt.cancelReason}` : receipt.cancelReason}</strong>
            </div>
          )}
        </div>

        <p className="ab-receipt-offline-note">
          <strong>{receipt.unofficialBanner || 'UNOFFICIAL RECEIPT — FOR REFERENCE ONLY'}:</strong>{' '}
          {receipt.nonBirDisclaimer || 'This document is for transaction reference only and is not a BIR-registered invoice or official receipt.'}
        </p>
        </div>

        {exportError && <p className="ab-receipt-error" role="alert">{exportError}</p>}
        {downloadedLabel && (
          <p className="ab-receipt-saved" role="status">
            <FiCheck size={14} aria-hidden="true" /> {downloadedLabel}
          </p>
        )}

        <div className="ab-receipt-actions">
          <button type="button" className="ab-receipt-btn primary ab-receipt-btn-wide" disabled={preparing} onClick={handleSaveImage}>
            <FiImage size={15} aria-hidden="true" /> {preparing ? 'Preparing Image…' : 'Save Image'}
          </button>
        </div>
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
