import { useEffect, useMemo, useState } from 'react';
import { FiCheck, FiDownload, FiFileText, FiX } from 'react-icons/fi';
import { formatMoney } from '../data/managerDemo.js';
import { buildDigitalReceiptModel, downloadDigitalReceipt } from '../utils/digitalReceipt.js';
import './digitalReceiptModal.css';

export default function DigitalReceiptModal({
  order,
  products = null,
  customerFallback = null,
  onClose
}) {
  const [downloadedLabel, setDownloadedLabel] = useState('');
  const receipt = useMemo(
    () => buildDigitalReceiptModel(order, { products, customerFallback }),
    [order, products, customerFallback]
  );

  useEffect(() => {
    if (!order) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [order, onClose]);

  if (!order || !receipt) return null;

  const handleDownload = (format) => {
    const { filename } = downloadDigitalReceipt(order, { format, products, customerFallback });
    setDownloadedLabel(`Saved ${filename}`);
  };

  return (
    <div className="ab-receipt-overlay" role="presentation" onClick={() => onClose?.()}>
      <section
        className="ab-receipt-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Digital receipt for order ${receipt.orderId}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ab-receipt-head">
          <div>
            <span className="ab-receipt-kicker">DIGITAL RECEIPT</span>
            <h2>{receipt.stationName}</h2>
            <p>{receipt.stationBranch}</p>
          </div>
          <button type="button" className="ab-receipt-close" aria-label="Close receipt" onClick={() => onClose?.()}>
            <FiX size={18} />
          </button>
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
          <div className="ab-receipt-row ab-receipt-total">
            <span>Total Amount</span>
            <strong className="tnum">{formatMoney(receipt.totalAmount)}</strong>
          </div>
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
          Generated locally in your browser — viewable and downloadable even offline.
        </p>

        {downloadedLabel && (
          <p className="ab-receipt-saved" role="status">
            <FiCheck size={14} aria-hidden="true" /> {downloadedLabel}
          </p>
        )}

        <div className="ab-receipt-actions">
          <button type="button" className="ab-receipt-btn primary" onClick={() => handleDownload('html')}>
            <FiDownload size={15} aria-hidden="true" /> Download Receipt
          </button>
          <button type="button" className="ab-receipt-btn secondary" onClick={() => handleDownload('txt')}>
            <FiFileText size={15} aria-hidden="true" /> Download TXT
          </button>
        </div>
      </section>
    </div>
  );
}
