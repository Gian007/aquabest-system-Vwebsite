import { useCallback, useEffect, useState } from 'react';
import { isDemoCustomerMode } from '../services/customerAuth.js';
import { formatUserFacingSupabaseError, supabase } from '../services/supabaseClient.js';
import { BOTTLE_UPDATED_EVENT, loadLocalBottleEvents, loadLocalBottleUnits } from '../services/bottleCustodyService.js';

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
      {
        id: 'AB-BTL-0041',
        label: '5-Gal Round (Purified)',
        state: 'With Customer',
        cycle_count: 3,
        issued_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
        updated_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()
      }
    ],
    events: [
      {
        id: 'BEVT-DEMO-1',
        unit_id: 'AB-BTL-0041',
        prior_state: 'Available',
        state: 'With Customer',
        note: 'Issued to customer (Cycle #3)',
        happened_at: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()
      },
      {
        id: 'BEVT-DEMO-0',
        unit_id: 'AB-BTL-0018',
        prior_state: 'With Customer',
        state: 'Returned',
        note: 'Returned — customer label covered, Bottle ID preserved for monitoring',
        happened_at: new Date(Date.now() - 9 * 24 * 60 * 60 * 1000).toISOString()
      }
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

export function useCustomerBottleCustody(customerId) {
  const demoMode = isDemoCustomerMode();
  const [records, setRecords] = useState(() => (demoMode && customerId ? readDemoRecords(customerId) : null));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(null);

  useEffect(() => {
    if (!customerId) return;
    if (demoMode) {
      const refreshDemo = () => {
        const base = readDemoRecords(customerId);
        const localEvents = loadLocalBottleEvents();
        const localUnits = loadLocalBottleUnits().filter((u) => u.holderId === customerId);
        setRecords({
          ...base,
          units: localUnits.length
            ? localUnits.map((u) => ({
                id: u.id,
                container_type: u.containerType || '5gal_round',
                label: u.label,
                stock_origin: u.stockOrigin || 'second_hand',
                condition: u.condition || 'Good',
                acquired_year: u.acquiredYear ?? null,
                lifespan_years: u.lifespanYears || 3,
                state: u.status,
                cycle_count: u.cycleCount || 1,
                issued_at: u.issuedAt || u.updatedAt,
                updated_at: u.updatedAt
              }))
            : base.units,
          events: [...localEvents, ...(base.events || [])].slice(0, 20)
        });
        setError('');
      };
      refreshDemo();
      window.addEventListener(BOTTLE_UPDATED_EVENT, refreshDemo);
      return () => window.removeEventListener(BOTTLE_UPDATED_EVENT, refreshDemo);
    }
    if (!supabase) return;
    let active = true;
    const load = async () => {
      const [reminders, units, eventsRes, balance] = await Promise.all([
        supabase
          .from('bottle_collection_tasks')
          .select('id,status,expected_qty,remaining_qty,reminder_subject,reminder_message')
          .eq('customer_id', customerId)
          .in('status', ['Reminder Sent', 'Customer Confirmed', 'Queued', 'In Progress', 'Partial Return']),
        supabase.from('bottle_units').select('*').eq('holder_id', customerId).order('updated_at', { ascending: false }),
        supabase.from('bottle_unit_events').select('*').eq('holder_id', customerId).order('happened_at', { ascending: false }).limit(25),
        supabase.rpc('get_customer_bottle_balance', { p_customer_id: customerId })
      ]);
      if (!active) return;
      const failure = reminders.error || units.error || balance.error;
      if (failure) {
        setError('Bottle records are temporarily unavailable.');
      } else {
        setError('');
        setRecords({
          customerId,
          reminders: reminders.data || [],
          units: units.data || [],
          events: !eventsRes.error && Array.isArray(eventsRes.data) ? eventsRes.data : [],
          balance: balance.data || { order_loan_balance: 0 }
        });
      }
    };
    load();
    window.addEventListener(BOTTLE_UPDATED_EVENT, load);
    const timer = setInterval(load, 15000);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener(BOTTLE_UPDATED_EVENT, load);
    };
  }, [customerId, demoMode]);

  const current = records?.customerId === customerId ? records : null;
  const loanBalance = Number(current?.balance?.order_loan_balance) || 0;
  const units = current?.units || [];
  const events = current?.events || [];
  const reminders = current?.reminders || [];
  const pendingReminders = reminders.filter((r) => r.status === 'Reminder Sent');
  const hasActionNeeded = pendingReminders.length > 0;
  const badgeCount = loanBalance > 0 ? loanBalance : units.length > 0 ? units.length : pendingReminders.length;

  const confirmReturn = useCallback(
    async (id, { preferredWindow = 'Morning (9 AM–12 PM)', note = '' } = {}) => {
      if (!customerId || saving) return;
      setSaving(id);
      setError('');
      const cleanNote = String(note || '').trim() || 'Confirmed in customer portal';
      try {
        if (demoMode) {
          setRecords((old) => {
            const base = old?.customerId === customerId ? old : readDemoRecords(customerId);
            const next = {
              ...base,
              reminders: (base.reminders || []).map((item) =>
                item.id === id
                  ? { ...item, status: 'Customer Confirmed', preferred_window: preferredWindow, reply: cleanNote }
                  : item
              )
            };
            try {
              window.localStorage.setItem(`${DEMO_COLLECTION_KEY}:${customerId}`, JSON.stringify(next));
            } catch {
              // Ignore storage quota errors
            }
            return next;
          });
          return;
        }
        const { data, error: rpcErr } = await supabase.rpc('respond_collection_reminder', {
          p_id: id,
          p_reply: cleanNote,
          p_window: preferredWindow,
          p_queue: false
        });
        if (rpcErr || !data?.id) throw new Error(rpcErr?.message || 'Confirmation was not acknowledged.');
        setRecords((old) =>
          old?.customerId === customerId
            ? {
                ...old,
                reminders: old.reminders.map((item) =>
                  item.id === data.id ? { ...item, status: data.status, preferred_window: preferredWindow } : item
                )
              }
            : old
        );
      } catch (failure) {
        setError(formatUserFacingSupabaseError(failure, 'customer-bottle-return'));
        throw failure;
      } finally {
        setSaving(null);
      }
    },
    [customerId, demoMode, saving]
  );

  return {
    enabled: Boolean(customerId && (demoMode || supabase)),
    demoMode,
    current,
    loanBalance,
    units,
    events,
    reminders,
    pendingReminders,
    hasActionNeeded,
    badgeCount,
    error,
    saving,
    confirmReturn
  };
}
