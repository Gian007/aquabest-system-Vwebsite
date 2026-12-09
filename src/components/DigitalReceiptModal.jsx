import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FiCheck, FiDownload, FiFileText, FiImage, FiPrinter, FiShare2, FiX } from 'react-icons/fi';
import { formatMoney } from '../data/managerDemo.js';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap.js';
import {
  buildDigitalReceiptImage,
  buildDigitalReceiptModel,
  downloadDigitalReceipt,
  downloadDigitalReceiptPdf,
  printDigitalReceipt
} from '../utils/digitalReceipt.js';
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

  const handleDownload = (format) => {
    try {
      const { filename } = downloadDigitalReceipt(order, { format, products, customerFallback });
      setExportError('');
      setDownloadedLabel('Download started for ' + filename + '.');
    } catch (error) {
      setExportError(error?.message || 'Could not download the receipt.');
    }
  };

  const handlePdf = async () => {
    if (preparing) return;
    setPreparing(true);
    setExportError('');
    setDownloadedLabel('');
    try {
      const { filename } = await downloadDigitalReceiptPdf(receipt);
      setDownloadedLabel('PDF download started for ' + filename + '.');
    } catch (error) {
      setExportError(error?.message || 'Could not generate the receipt PDF.');
    } finally {
      setPreparing(false);
    }
  };

  const handleImage = async (share) => {
    if (preparing) return;
    setPreparing(true);
    setExportError('');
    setDownloadedLabel('');
    try {
      const file = await buildDigitalReceiptImage(receipt);
      if (share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: 'AquaBest receipt' });
        setDownloadedLabel('Receipt handed to your sharing app.');
        return;
      }
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      setDownloadedLabel(share ? 'Image download started. Use the PNG to share the receipt.' : 'Receipt image download started.');
    } catch (error) {
      if (error.name !== 'AbortError') setExportError(error.message || 'Could not prepare the receipt.');
    } finally { setPreparing(false); }
  };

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
          {receipt.isPaid && !receipt.isCancelled
            ? 'Official payment receipt · Generated locally for offline viewing and sharing.'
            : 'Order summary only — becomes an official paid receipt once payment is verified.'}
        </p>
        </div>

        {exportError && <p className="ab-receipt-error" role="alert">{exportError}</p>}
        {downloadedLabel && (
          <p className="ab-receipt-saved" role="status">
            <FiCheck size={14} aria-hidden="true" /> {downloadedLabel}
          </p>
        )}

        <div className="ab-receipt-actions">
          <button type="button" className="ab-receipt-btn primary" disabled={preparing} onClick={() => handleImage(false)}>
            <FiImage size={15} aria-hidden="true" /> Save Image
          </button>
          <button type="button" className="ab-receipt-btn secondary" onClick={() => printDigitalReceipt(receipt)}>
            <FiPrinter size={15} aria-hidden="true" /> Print
          </button>
          <button type="button" className="ab-receipt-btn secondary" disabled={preparing} onClick={() => handleImage(true)}>
            <FiShare2 size={15} aria-hidden="true" /> Share
          </button>
          <button type="button" className="ab-receipt-btn secondary" disabled={preparing} onClick={handlePdf}>
            <FiFileText size={15} aria-hidden="true" /> PDF
          </button>
          <button type="button" className="ab-receipt-btn secondary ab-receipt-btn-wide" onClick={() => handleDownload('html')}>
            <FiDownload size={15} aria-hidden="true" /> Save Offline HTML Copy
          </button>
        </div>
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
