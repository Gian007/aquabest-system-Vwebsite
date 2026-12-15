import { useEffect, useState } from 'react';
import { isDemoCustomerMode } from '../../services/customerAuth.js';
import { formatUserFacingSupabaseError, supabase } from '../../services/supabaseClient.js';
import { OperationalStateCard, SyncStatusBadge } from '../../components/ui/RoleUiPrimitives.jsx';

const DEMO_COLLECTION_KEY = 'aquabest-demo-customer-collection-v1';

function readDemoRecords(customerId) {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(`${DEMO_COLLECTION_KEY}:${customerId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // Fall back to default synthetic custody state
    }
  }
  return {
    customerId,
    balance: { order_loan_balance: 2 },
    units: [
      { id: 'AB-BTL-0041', label: '5-Gal Round (Purified)', state: 'With Customer' }
    ],
    reminders: [
      {
        id: 'REM-DEMO-01',
        status: 'Reminder Sent',
        expected_qty: 2,
        remaining_qty: 2,
        reminder_subject: 'Borrowed 5-Gallon Container Return Reminder',
        reminder_message: 'You currently have 2 borrowed AquaBest 5-gallon containers. Confirm a pickup window when ready to return.'
      }
    ]
  };
}

export default function CustomerCollectionPanel({ customerId }) {
  const demoMode = isDemoCustomerMode();
  const [records, setRecords] = useState(() => (demoMode && customerId ? readDemoRecords(customerId) : null));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(null);
  const [replyWindow, setReplyWindow] = useState({});
  const [replyNote, setReplyNote] = useState({});

  useEffect(() => {
    if (!customerId || demoMode || !supabase) return;
    let active = true;
    const load = async () => {
      const [reminders, units, balance] = await Promise.all([
        supabase.from('bottle_collection_tasks').select('id,status,expected_qty,remaining_qty,reminder_subject,reminder_message')
          .eq('customer_id', customerId).in('status', ['Reminder Sent', 'Customer Confirmed', 'Queued', 'In Progress', 'Partial Return']),
        supabase.from('bottle_units').select('id,label,state').eq('holder_id', customerId),
        supabase.rpc('get_customer_bottle_balance', { p_customer_id: customerId })
      ]);
      if (!active) return;
      const failure = reminders.error || units.error || balance.error;
      if (failure) setError('Bottle records are temporarily unavailable.');
      else {
        setError('');
        setRecords({ customerId, reminders: reminders.data, units: units.data, balance: balance.data });
      }
    };
    load();
    const timer = setInterval(load, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [customerId, demoMode]);

  if (!customerId || (!supabase && !demoMode)) return null;
  const current = records?.customerId === customerId ? records : null;

  async function confirm(id) {
    if (saving) return;
    setSaving(id);
    setError('');
    const chosenWindow = replyWindow[id] || 'Morning (9 AM–12 PM)';
    const note = String(replyNote[id] || '').trim() || 'Confirmed in customer portal';
    try {
      if (demoMode) {
        const next = {
          ...current,
          reminders: (current?.reminders || []).map((item) =>
            item.id === id ? { ...item, status: 'Customer Confirmed', preferred_window: chosenWindow, reply: note } : item
          )
        };
        setRecords(next);
        try {
          window.localStorage.setItem(`${DEMO_COLLECTION_KEY}:${customerId}`, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors
        }
        return;
      }
      const { data, error: rpcErr } = await supabase.rpc('respond_collection_reminder', {
        p_id: id, p_reply: note, p_window: chosenWindow, p_queue: false
      });
      if (rpcErr || !data?.id) throw new Error(rpcErr?.message || 'Confirmation was not acknowledged.');
      setRecords(old => old?.customerId === customerId ? {
        ...old, reminders: old.reminders.map(item => item.id === data.id ? { ...item, status: data.status } : item)
      } : old);
    } catch (failure) { setError(formatUserFacingSupabaseError(failure, 'customer-bottle-collection')); }
    finally { setSaving(null); }
  }

  if (!current && !error) return null;
  return (
    <section className="order-panel" aria-label="Borrowed bottles" style={{ marginBottom: 14 }}>
      <h2>Borrowed Bottles &amp; Custody</h2>
      {current && (
        <p style={{ marginBottom: 8 }}>
          Outstanding order bottle loans: <strong className="tnum">{current.balance?.order_loan_balance || 0}</strong>
          {demoMode ? ' (Synthetic demo balance)' : ''}
        </p>
      )}
      {error && <OperationalStateCard variant="error" title={error} />}
      {current?.units?.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <strong style={{ fontSize: 13 }}>Individually Registered Bottles in Your Custody (listed separately)</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {current.units.map((unit) => (
              <li key={unit.id} style={{ fontSize: 13 }}>
                <span className="tnum"><strong>{unit.id}</strong></span> · {unit.label} · {unit.state}
              </li>
            ))}
          </ul>
        </div>
      )}
      {current?.reminders?.map((reminder) => (
        <article key={reminder.id} style={{ paddingTop: 10, borderTop: '1px solid var(--a-line, #dbe6f2)' }}>
          <h3 style={{ fontSize: 14.5, margin: '0 0 4px' }}>{reminder.reminder_subject || 'Collection reminder'}</h3>
          <p style={{ margin: '0 0 6px', fontSize: 13 }}>{reminder.reminder_message}</p>
          <p style={{ margin: '0 0 8px', fontSize: 13 }}>
            Status: <strong>{reminder.status}</strong> · <span className="tnum">{reminder.remaining_qty}</span> bottle(s) to return
            {reminder.preferred_window ? ` · Pickup window: ${reminder.preferred_window}` : ''}
          </p>
          {saving === reminder.id && <SyncStatusBadge status="pending" />}
          {reminder.status === 'Reminder Sent' && (
            <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
              <label style={{ fontSize: 12.5, fontWeight: 650 }}>
                Preferred return pickup window
                <select
                  className="form-select"
                  style={{ marginTop: 4 }}
                  value={replyWindow[reminder.id] || 'Morning (9 AM–12 PM)'}
                  onChange={(e) => setReplyWindow((p) => ({ ...p, [reminder.id]: e.target.value }))}
                  disabled={saving !== null}
                >
                  <option value="Morning (9 AM–12 PM)">Morning (9 AM–12 PM)</option>
                  <option value="Afternoon (1 PM–5 PM)">Afternoon (1 PM–5 PM)</option>
                </select>
              </label>
              <label style={{ fontSize: 12.5, fontWeight: 650 }}>
                Short note for rider (optional)
                <input
                  className="form-control"
                  style={{ marginTop: 4 }}
                  maxLength={140}
                  placeholder="e.g. Bottles are ready at lobby guard"
                  value={replyNote[reminder.id] || ''}
                  onChange={(e) => setReplyNote((p) => ({ ...p, [reminder.id]: e.target.value }))}
                  disabled={saving !== null}
                />
              </label>
              <button
                type="button"
                className="btn order-primary"
                onClick={() => confirm(reminder.id)}
                disabled={saving !== null}
              >
                Confirm bottle return pickup
              </button>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
