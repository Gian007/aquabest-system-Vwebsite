import { useEffect, useRef, useState } from 'react';
import { FiAlertCircle, FiMessageSquare, FiSend, FiX } from 'react-icons/fi';
import { formatShortTimestamp } from '../data/managerDemo.js';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import {
  BUSINESS_CHAT_PRESETS,
  CUSTOMER_CHAT_PRESETS,
  fetchOrderMessages,
  getCachedOrderMessages,
  getTomorrowIsoDate,
  sendOrderMessage,
  subscribeOrderChat
} from '../services/orderChatService.js';
import { getEffectiveOrderStatus, getOrderRef } from '../utils/orderStatusWorkflow.js';
import './orderChatDrawer.css';

export default function OrderChatDrawer({
  order,
  senderRole = 'customer',
  senderName = 'Customer',
  onClose,
  onRescheduleRequest,
  onRequestRedelivery
}) {
  const orderRef = getOrderRef(order);
  const [messages, setMessages] = useState(() => (orderRef ? getCachedOrderMessages(orderRef) : []));
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef(null);
  const messageAttempt = useRef(null);

  useEffect(() => {
    if (!orderRef) return undefined;
    let active = true;
    const sync = () => {
      fetchOrderMessages(orderRef).then((rows) => {
        if (active) setMessages(rows);
      });
    };
    sync();
    const unsub = subscribeOrderChat(() => {
      if (active) setMessages(getCachedOrderMessages(orderRef));
    });
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      active = false;
      unsub();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [orderRef, onClose]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  if (!order || !orderRef) return null;

  const isCustomer = senderRole === 'customer';
  const presets = isCustomer ? CUSTOMER_CHAT_PRESETS : BUSINESS_CHAT_PRESETS;
  const effectiveStatus = getEffectiveOrderStatus(order);
  const claimedStaff = order.claimedBy || order.deliveredBy || order.assigned || '';
  const isUnclaimed = !claimedStaff || ['Unassigned', 'Station Counter'].includes(claimedStaff);

  const handleSend = async (textOverride = '', presetKey = '', requestedDate = '') => {
    const body = String(textOverride || draft).trim();
    if (!body || sending) return;
    const draftKey = JSON.stringify([orderRef, body, presetKey, requestedDate]);
    if (messageAttempt.current?.draftKey !== draftKey) {
      messageAttempt.current = { draftKey, requestId: crypto.randomUUID() };
    }
    setSending(true);
    setError('');
    try {
      const saved = await sendOrderMessage({
        orderId: orderRef,
        senderRole,
        senderName,
        message: body,
        presetKey,
        requestedDate,
        requestId: messageAttempt.current.requestId
      });
      messageAttempt.current = null;
      setMessages((prev) => [...prev.filter((m) => m.id !== saved.id), saved]);
      if (!textOverride) setDraft('');
      if (presetKey === 'reschedule_tomorrow' && onRescheduleRequest) {
        onRescheduleRequest(order, requestedDate || getTomorrowIsoDate());
      }
      if (presetKey === 'request_redelivery' && onRequestRedelivery) {
        onRequestRedelivery(order);
      }
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'order-chat-send'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="ab-chat-overlay" role="presentation" onClick={() => onClose?.()}>
      <section
        className="ab-chat-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`Order chat for ${orderRef}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="ab-chat-head">
          <div className="ab-chat-title">
            <span className="ab-chat-kicker"><FiMessageSquare size={12} aria-hidden="true" /> ORDER CHAT · REF {orderRef}</span>
            <h2>{order.customer || 'Customer Order'}</h2>
            <p>
              Status: <strong>{effectiveStatus}</strong>
              {!isUnclaimed ? ` · Handled by ${claimedStaff}` : ' · Unclaimed (Routed to Manager)'}
            </p>
          </div>
          <button type="button" className="ab-chat-close" aria-label="Close order chat" onClick={() => onClose?.()}>
            <FiX size={18} />
          </button>
        </header>

        {isUnclaimed && (
          <div className="ab-chat-unclaimed-banner" role="status">
            <FiAlertCircle size={15} aria-hidden="true" />
            <span>
              {isCustomer
                ? 'No rider claimed yet — your message alerts the station Manager immediately.'
                : 'Unclaimed order — Manager attention flagged until assigned or replied.'}
            </span>
          </div>
        )}

        <div className="ab-chat-messages" ref={listRef}>
          {messages.length ? (
            messages.map((m) => {
              const mine = isCustomer ? m.senderRole === 'customer' : m.senderRole !== 'customer';
              return (
                <div key={m.id} className={'ab-chat-bubble ' + (mine ? 'is-mine' : 'is-other')}>
                  <div className="ab-chat-bubble-meta">
                    <strong>{m.senderName}</strong>
                    <span>{m.senderRole === 'customer' ? 'Customer' : m.senderRole === 'manager' ? 'Manager' : m.senderRole === 'owner' ? 'Admin' : 'Staff'}</span>
                  </div>
                  <p>{m.message}</p>
                  {m.requestedDate && (
                    <span className="ab-chat-date-chip tnum">Requested date: {m.requestedDate}</span>
                  )}
                  <small className="tnum">{formatShortTimestamp(m.createdAt)}</small>
                </div>
              );
            })
          ) : (
            <div className="ab-chat-empty">
              <FiMessageSquare size={22} aria-hidden="true" />
              <strong>No messages yet for {orderRef}</strong>
              <p>
                {isCustomer
                  ? 'Tap a quick question below or send a note to the station team.'
                  : 'Send an order update or reply directly to the customer.'}
              </p>
            </div>
          )}
        </div>

        <div className="ab-chat-presets" role="group" aria-label="Quick message presets">
          {presets.map((p) => (
            <button
              key={p.key}
              type="button"
              className="ab-chat-preset-btn"
              disabled={sending}
              onClick={() => handleSend(p.text, p.key, p.requestsTomorrow ? getTomorrowIsoDate() : '')}
            >
              {p.label}
            </button>
          ))}
        </div>

        {error && <p className="ab-chat-error" role="alert">{error}</p>}

        <form
          className="ab-chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
        >
          <input
            type="text"
            value={draft}
            onChange={(e) => { setDraft(e.target.value); setError(''); }}
            placeholder={isCustomer ? 'Message station staff or manager…' : 'Reply to customer…'}
            aria-label="Order chat message"
            maxLength={500}
          />
          <button type="submit" className="ab-chat-send" disabled={sending || !draft.trim()} aria-label="Send message">
            <FiSend size={15} aria-hidden="true" />
            <span>Send</span>
          </button>
        </form>
      </section>
    </div>
  );
}
