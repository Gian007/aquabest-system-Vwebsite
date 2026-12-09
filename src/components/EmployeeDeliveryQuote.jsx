import { useState } from 'react';
import CustomerLocationPinPicker from './CustomerLocationPinPicker.jsx';
import { formatMoney } from '../data/managerDemo.js';
import { supabase } from '../services/supabaseClient.js';

import { deliveryQuoteKey } from '../services/deliveryFeeService.js';

export default function EmployeeDeliveryQuote({ sale, setSale }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const key = deliveryQuoteKey(sale);
  const confirmed = sale.deliveryQuoteKey === key;
  async function requestQuote() {
    setLoading(true);
    setError('');
    try {
      const { data, error } = await supabase.rpc('quote_order_delivery', {
        p_service: sale.service, p_lat: sale.latitude, p_lon: sale.longitude
      });
      if (error || !Number.isInteger(data?.fee_cents)) throw new Error(error?.message || 'The station returned no quote.');
      setSale(current => deliveryQuoteKey(current) === key
        ? { ...current, deliveryFee: data.fee_cents / 100, deliveryQuoteKey: key }
        : current);
    } catch (error) {
      setError(error.message);
    } finally {
      setLoading(false);
    }
  }
  return (
    <div>
      <CustomerLocationPinPicker latitude={sale.latitude} longitude={sale.longitude}
        compactHint="Pin the customer’s delivery location before requesting a fee."
        onChange={(latitude, longitude) => setSale(current => ({ ...current, latitude, longitude, deliveryQuoteKey: null }))} />
      <button type="button" className="mgmt-btn secondary" onClick={requestQuote}
        disabled={loading || !supabase || !sale.address?.trim() || sale.latitude == null || sale.longitude == null}>
        {loading ? 'Getting delivery fee…' : 'Get station delivery fee'}
      </button>
      {confirmed && <p role="status">Delivery fee {formatMoney(sale.deliveryFee)}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
