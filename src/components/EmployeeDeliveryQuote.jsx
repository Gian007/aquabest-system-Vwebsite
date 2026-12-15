import { useEffect, useState } from 'react';
import CustomerLocationPinPicker from './CustomerLocationPinPicker.jsx';
import { formatMoney } from '../data/managerDemo.js';
import { formatUserFacingSupabaseError, supabase } from '../services/supabaseClient.js';

import { deliveryQuoteKey } from '../services/deliveryFeeService.js';

export default function EmployeeDeliveryQuote({ sale, setSale }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const key = deliveryQuoteKey(sale);
  const confirmed = sale.deliveryQuoteKey === key;
  const hasQuoteInputs = Boolean(sale.address?.trim()) && sale.latitude != null && sale.longitude != null;

  useEffect(() => {
    let active = true;
    if (!hasQuoteInputs || confirmed) {
      setLoading(false);
      if (!hasQuoteInputs) setError('');
      return () => { active = false; };
    }
    if (!supabase) {
      setLoading(false);
      setError('Delivery fee calculation is unavailable right now. Please contact the station administrator.');
      return () => { active = false; };
    }

    setLoading(true);
    setError('');
    const timer = window.setTimeout(async () => {
      try {
        const { data, error: rpcError } = await supabase.rpc('quote_order_delivery', {
          p_service: sale.service, p_lat: sale.latitude, p_lon: sale.longitude
        });
        const feeCents = Number(data?.fee_cents);
        if (rpcError || !Number.isSafeInteger(feeCents) || feeCents < 0) {
          throw new Error(rpcError?.message || 'The station returned no delivery quote.');
        }
        if (active) {
          setSale(current => deliveryQuoteKey(current) === key
            ? { ...current, deliveryFee: feeCents / 100, deliveryQuoteKey: key }
            : current);
        }
      } catch (quoteError) {
        if (active) setError(formatUserFacingSupabaseError(quoteError, 'delivery-quote'));
      } finally {
        if (active) setLoading(false);
      }
    }, 300);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [confirmed, hasQuoteInputs, key, retry, sale.latitude, sale.longitude, sale.service, setSale]);

  function retryQuote() {
    setRetry(value => value + 1);
  }

  function clearStaleQuote() {
    if (sale.deliveryQuoteKey !== key) {
      setSale(current => deliveryQuoteKey(current) === key
        ? { ...current, deliveryFee: 0, deliveryQuoteKey: null }
        : current);
    }
  }

  useEffect(() => {
    clearStaleQuote();
    // Only synchronize the current draft quote when address/service/pin changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const quoteStatus = !sale.address?.trim()
    ? 'Enter the delivery address to calculate the fee.'
    : sale.latitude == null || sale.longitude == null
      ? 'Pin the delivery location for automatic fee calculation.'
      : loading
        ? 'Calculating station delivery fee…'
        : confirmed
          ? `Delivery fee ${formatMoney(sale.deliveryFee)}`
          : '';

  return (
    <div>
      <CustomerLocationPinPicker latitude={sale.latitude} longitude={sale.longitude}
        compactHint="Pin the customer’s delivery location for automatic fee calculation."
        onChange={(latitude, longitude) => setSale(current => ({ ...current, latitude, longitude, deliveryFee: 0, deliveryQuoteKey: null }))} />
      {quoteStatus && <p role="status" aria-live="polite">{quoteStatus}</p>}
      {error && (
        <p role="alert">
          {error}{' '}
          <button type="button" className="mgmt-btn secondary" onClick={retryQuote}>Retry quote</button>
        </p>
      )}
    </div>
  );
}
