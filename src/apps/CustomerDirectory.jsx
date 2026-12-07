import { useEffect, useMemo, useState } from 'react';
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiClock,
  FiMail,
  FiMessageSquare,
  FiPackage,
  FiPhone,
  FiSearch,
  FiSend,
  FiTruck,
  FiUsers,
  FiX
} from 'react-icons/fi';
import { formatMoney, formatOrderTitle, formatShortTimestamp } from '../data/managerDemo.js';
import { getCustomerActivityBadge, getStaffInitials, isOrderCancelled } from '../utils/orderStatusWorkflow.js';
import {
  buildCollectionReminderTemplate,
  confirmCustomerBottleReturn,
  fetchBottleCollectionTasks,
  getCustomerVerifiedReturnedTotal,
  getLatestCustomerReminder,
  isActiveCollectionQueueTask,
  loadBottleCollectionTasks,
  loadBottleReminders,
  queueBottleCollectionTask,
  sendBottleCollectionReminder,
  subscribeBottleCollection,
  verifyBottleCollectionReturn
} from '../services/bottleCollectionService.js';
import { loadBottleUnits } from './BottleIdTracker.jsx';

const FILTER_OPTIONS = [
  { id: 'all', label: 'All Customers' },
  { id: 'borrowed', label: 'With Borrowed Bottles' },
  { id: 'active', label: 'Active Only' },
  { id: 'inactive', label: 'Inactive (3+ mos)' }
];

export default function CustomerDirectory({
  customers = [],
  orders = [],
  lentAssets = [],
  actorName = 'Manager',
  onRecordBottleReturnStockIn,
  onNotice
}) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedKey, setSelectedKey] = useState('');
  const [collectionTasks, setCollectionTasks] = useState(() => loadBottleCollectionTasks());
  const [bottleReminders, setBottleReminders] = useState(() => loadBottleReminders());
  const [reminderSubject, setReminderSubject] = useState('');
  const [reminderBody, setReminderBody] = useState('');
  const [customerReplyNote, setCustomerReplyNote] = useState('');
  const [preferredPickupWindow, setPreferredPickupWindow] = useState('');
  const [returnInputs, setReturnInputs] = useState({});
  const [shortageNotes, setShortageNotes] = useState({});
  const [modalFeedback, setModalFeedback] = useState('');
  const [busyTask, setBusyTask] = useState(false);

  const bottleUnits = useMemo(() => {
    void orders.length;
    void lentAssets.length;
    return loadBottleUnits();
  }, [orders.length, lentAssets.length]);

  useEffect(() => {
    let active = true;
    fetchBottleCollectionTasks().then((rows) => {
      if (active) {
        setCollectionTasks(rows);
        setBottleReminders(loadBottleReminders());
      }
    });
    const unsub = subscribeBottleCollection(() => {
      if (active) {
        setCollectionTasks(loadBottleCollectionTasks());
        setBottleReminders(loadBottleReminders());
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const profiles = useMemo(() => {
    const map = new Map();
    const byName = new Map();
    customers.forEach((customer) => {
      const name = String(customer.fullName || customer.name || '').trim();
      if (name) byName.set(name.toLowerCase(), customer);
      if (customer.email) byName.set(String(customer.email).trim().toLowerCase(), customer);
    });

    const ensure = (rawName, gallonLabel = '', account = null) => {
      const name = String(rawName || '').trim();
      if (!name || /^walk-?in/i.test(name)) return null;
      const key = account?.id
        ? `account:${account.id}`
        : account?.email
          ? `email:${account.email.toLowerCase()}`
          : `name:${name.toLowerCase()}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          id: account?.id || null,
          name: account?.fullName || account?.name || name,
          email: account?.email || '',
          phone: account?.phone || '',
          emailVerified: account?.emailVerified === true,
          gallonLabel: gallonLabel || account?.gallonLabel || '',
          orders: [],
          totalSpent: 0,
          unpaidTotal: 0,
          borrowedCount: 0,
          bottleIds: [],
          dispensers: 0
        });
      }
      const entry = map.get(key);
      if (account) {
        entry.email ||= account.email || '';
        entry.phone ||= account.phone || '';
        entry.emailVerified ||= account.emailVerified === true;
      }
      if (gallonLabel && !entry.gallonLabel) entry.gallonLabel = gallonLabel;
      return entry;
    };

    customers.forEach((customer) =>
      ensure(customer.fullName || customer.name || customer.email || customer.phone, customer.gallonLabel, customer)
    );
    const findAccount = (name) => byName.get(String(name || '').trim().toLowerCase()) || null;

    orders.forEach((o) => {
      const account =
        customers.find((customer) => customer.id && customer.id === o.customerId) ||
        byName.get(String(o.customer || '').trim().toLowerCase()) ||
        null;
      const entry = ensure(account?.fullName || account?.name || o.customer, o.gallonLabel, account);
      if (!entry) return;
      entry.orders.push(o);
      if (!isOrderCancelled(o)) {
        const amt = Number(o.amount) || 0;
        entry.totalSpent += amt;
        if (o.paymentStatus !== 'Paid') entry.unpaidTotal += amt;
      }
    });

    lentAssets.forEach((a) => {
      const entry = ensure(a.customer, a.gallonLabel, findAccount(a.customer));
      if (!entry) return;
      if (a.status === 'With Customer') {
        if (/dispenser/i.test(a.assetType || '')) entry.dispensers += Number(a.quantity) || 1;
        else entry.borrowedCount += Number(a.quantity) || 0;
      }
    });

    bottleUnits.forEach((b) => {
      if (!b.customer) return;
      const entry = ensure(b.customer, b.gallonLabel, findAccount(b.customer));
      if (!entry) return;
      if (b.status === 'With Customer' || b.status === 'For Refill') {
        entry.bottleIds.push(b);
      }
    });

    return [...map.values()]
      .map((entry) => {
        const rawBorrowed = Math.max(
          entry.borrowedCount,
          entry.bottleIds.filter((b) => b.status === 'With Customer').length
        );
        const verifiedReturned = getCustomerVerifiedReturnedTotal(collectionTasks, entry.name);
        const activeBottles = Math.max(0, rawBorrowed - verifiedReturned);
        const activity = getCustomerActivityBadge(entry.orders);
        return {
          ...entry,
          activeBottles,
          activity,
          isInactive: activity.tone === 'inactive'
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }, [customers, orders, lentAssets, bottleUnits, collectionTasks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return profiles.filter((p) => {
      const matchesStatus =
        statusFilter === 'all' ||
        (statusFilter === 'borrowed' && p.activeBottles > 0) ||
        (statusFilter === 'active' && !p.isInactive) ||
        (statusFilter === 'inactive' && p.isInactive);
      if (!matchesStatus) return false;
      if (!q) return true;
      return [p.name, p.email, p.phone, p.gallonLabel, ...p.bottleIds.map((b) => b.id)]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [profiles, query, statusFilter]);

  const activeProfiles = useMemo(() => filtered.filter((p) => !p.isInactive), [filtered]);
  const inactiveProfiles = useMemo(() => filtered.filter((p) => p.isInactive), [filtered]);

  const selectedProfile = useMemo(
    () => profiles.find((p) => p.key === selectedKey) || null,
    [profiles, selectedKey]
  );

  const selectedCustomerTasks = useMemo(() => {
    if (!selectedProfile) return [];
    const target = selectedProfile.name.toLowerCase();
    return collectionTasks.filter((t) => String(t.customerName || '').trim().toLowerCase() === target);
  }, [collectionTasks, selectedProfile]);

  const selectedCustomerReminder = useMemo(() => {
    if (!selectedProfile) return null;
    const latest = getLatestCustomerReminder(bottleReminders, selectedProfile.name);
    if (!latest) return null;
    // Ignore already-queued reminder if its linked task is already completed & customer has new borrowed bottles
    if (latest.status === 'queued') {
      const linkedTask = selectedCustomerTasks.find((t) => t.id === latest.queuedTaskId);
      if (linkedTask && linkedTask.status === 'Completed') return null;
    }
    return latest;
  }, [bottleReminders, selectedProfile, selectedCustomerTasks]);

  const selectedActiveQueueTask = useMemo(
    () => selectedCustomerTasks.find((t) => isActiveCollectionQueueTask(t)) || null,
    [selectedCustomerTasks]
  );

  const openCustomerModal = (profile) => {
    setSelectedKey(profile.key);
    setModalFeedback('');
    const latestReminder = getLatestCustomerReminder(bottleReminders, profile.name);
    const tpl = buildCollectionReminderTemplate({
      customerName: profile.name,
      borrowedCount: Math.max(1, profile.activeBottles),
      gallonLabel: profile.gallonLabel,
      daysInactive: profile.activity.daysSinceLast
    });
    setReminderSubject(latestReminder?.reminderSubject || tpl.subject);
    setReminderBody(latestReminder?.reminderMessage || tpl.body);
    setCustomerReplyNote(latestReminder?.customerReplyNote || '');
    setPreferredPickupWindow(latestReminder?.preferredWindow || '');
  };

  const handleSendReminder = async () => {
    if (!selectedProfile || selectedProfile.activeBottles <= 0 || busyTask) return;
    setBusyTask(true);
    setModalFeedback('');
    try {
      const channel = selectedProfile.email && selectedProfile.phone
        ? 'email_and_sms'
        : selectedProfile.email
          ? 'email'
          : selectedProfile.phone
            ? 'sms'
            : 'in_app';
      const sent = await sendBottleCollectionReminder({
        customerId: selectedProfile.id,
        customerName: selectedProfile.name,
        email: selectedProfile.email,
        phone: selectedProfile.phone,
        gallonLabel: selectedProfile.gallonLabel,
        expectedQty: selectedProfile.activeBottles,
        subject: reminderSubject,
        body: reminderBody,
        channel,
        sentBy: actorName
      });
      setBottleReminders(loadBottleReminders());
      const msg =
        sent.dispatchMode === 'edge_function'
          ? `Collection reminder sent to ${selectedProfile.name}. Waiting for customer reply before queueing pickup.`
          : `Collection reminder logged as Sent for ${selectedProfile.name}. Waiting for customer reply/confirmation before queueing pickup.`;
      setModalFeedback(msg);
      onNotice?.(msg);
    } catch (err) {
      setModalFeedback(err?.message || 'Could not send collection reminder.');
    } finally {
      setBusyTask(false);
    }
  };

  const handleConfirmCustomerReply = async () => {
    if (!selectedCustomerReminder || busyTask) return;
    setBusyTask(true);
    setModalFeedback('');
    try {
      await confirmCustomerBottleReturn({
        reminderId: selectedCustomerReminder.id,
        replyNote: customerReplyNote,
        preferredWindow: preferredPickupWindow,
        confirmedBy: actorName
      });
      setBottleReminders(loadBottleReminders());
      const msg = `Customer confirmation recorded for ${selectedProfile.name}. You can now queue the Collect-Only pickup task.`;
      setModalFeedback(msg);
      onNotice?.(msg);
    } catch (err) {
      setModalFeedback(err?.message || 'Could not record customer confirmation.');
    } finally {
      setBusyTask(false);
    }
  };

  const handleQueueCollection = async () => {
    if (!selectedProfile || selectedProfile.activeBottles <= 0 || busyTask) return;
    if (!selectedCustomerReminder || selectedCustomerReminder.status !== 'confirmed') {
      setModalFeedback('Send a reminder and record the customer confirmation first before queueing pickup.');
      return;
    }
    setBusyTask(true);
    setModalFeedback('');
    try {
      const created = await queueBottleCollectionTask({
        customerId: selectedProfile.id,
        customerName: selectedProfile.name,
        email: selectedProfile.email,
        phone: selectedProfile.phone,
        gallonLabel: selectedProfile.gallonLabel,
        expectedQty: selectedProfile.activeBottles,
        reminderId: selectedCustomerReminder.id,
        reminderSubject,
        reminderMessage: reminderBody,
        customerConfirmedAt: selectedCustomerReminder.confirmedAt,
        customerReplyNote: customerReplyNote || selectedCustomerReminder.customerReplyNote,
        preferredWindow: preferredPickupWindow || selectedCustomerReminder.preferredWindow,
        requireConfirmation: true,
        createdBy: actorName
      });
      setCollectionTasks(loadBottleCollectionTasks());
      setBottleReminders(loadBottleReminders());
      const msg = `Queued Collect-Only task ${created.id} for ${selectedProfile.name} (${created.expectedQty} borrowed bottle${created.expectedQty === 1 ? '' : 's'}).`;
      setModalFeedback(msg);
      onNotice?.(msg);
    } catch (err) {
      setModalFeedback(err?.message || 'Could not queue collection task.');
    } finally {
      setBusyTask(false);
    }
  };

  const handleVerifyReturn = async (task) => {
    if (!task || busyTask) return;
    const rawQty = returnInputs[task.id] !== undefined ? returnInputs[task.id] : String(task.remainingQty);
    setBusyTask(true);
    setModalFeedback('');
    try {
      const res = await verifyBottleCollectionReturn({
        taskId: task.id,
        returnedQty: Number(rawQty),
        shortageNote: shortageNotes[task.id] || '',
        verifiedBy: actorName,
        onStockIn: onRecordBottleReturnStockIn
      });
      setCollectionTasks(loadBottleCollectionTasks());
      const msg = res.duplicatePrevented
        ? 'Return event already verified — duplicate stock-in prevented.'
        : res.shortageNotice ||
          `Verified ${rawQty} returned bottle(s) for ${task.customerName} and stocked into station inventory.`;
      setModalFeedback(msg);
      onNotice?.(msg);
    } catch (err) {
      setModalFeedback(err?.message || 'Could not verify bottle return.');
    } finally {
      setBusyTask(false);
    }
  };

  const totalBorrowed = profiles.reduce((s, p) => s + p.activeBottles, 0);
  const inactiveCount = profiles.filter((p) => p.isInactive).length;

  const renderCustomerCard = (p) => {
    const activeCollectTask = collectionTasks.find(
      (t) =>
        String(t.customerName || '').trim().toLowerCase() === p.name.toLowerCase() &&
        isActiveCollectionQueueTask(t)
    );
    const activeReminder = !activeCollectTask ? getLatestCustomerReminder(bottleReminders, p.name) : null;
    const showReminderStatus = activeReminder && activeReminder.status !== 'queued' && p.activeBottles > 0;
    return (
      <article
        className={`mgmt-card ab-cust-card tone-${p.activity.tone}`}
        key={p.key}
        style={{ cursor: 'pointer' }}
        onClick={() => openCustomerModal(p)}
      >
        <div className="ab-cust-card-head">
          <span className="ab-avatar-badge" aria-hidden="true">{getStaffInitials(p.name)}</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <strong className="ab-order-title" style={{ display: 'block' }}>{p.name}</strong>
            {(p.email || p.phone) && (
              <p className="mgmt-sub" style={{ margin: '2px 0 0', overflowWrap: 'anywhere' }}>
                {[p.phone || p.email, p.emailVerified ? 'Verified' : p.email ? 'Unverified' : ''].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          <div className="ab-cust-badges">
            <span className={`ab-activity-pill is-${p.activity.tone}`} title={p.activity.label}>
              {p.activity.shortLabel}
            </span>
          </div>
        </div>

        {/* 100% consistent borrowed-bottle indicator on every card */}
        <div className="gallon-tag-row" style={{ margin: 0 }}>
          <span className={'mgmt-pill ' + (p.activeBottles > 0 ? 'warn' : 'ok')} style={{ fontSize: 11 }}>
            {p.activeBottles > 0 ? `${p.activeBottles} Borrowed` : 'No Borrowed'}
          </span>
          {p.gallonLabel && <span className="gallon-tag">{p.gallonLabel}</span>}
          {p.dispensers > 0 && <span className="gallon-tag">{p.dispensers} Dispenser</span>}
          {activeCollectTask && (
            <span className="ab-meta-badge is-pay-warn">
              <FiTruck size={11} aria-hidden="true" /> {activeCollectTask.status} ({activeCollectTask.remainingQty} left)
            </span>
          )}
          {showReminderStatus && (
            <span className={'mgmt-pill ' + (activeReminder.status === 'confirmed' ? 'ok' : '')} style={{ fontSize: 10.5 }}>
              {activeReminder.status === 'confirmed' ? 'Confirmed · Ready to Queue' : 'Reminder Sent'}
            </span>
          )}
        </div>

        <div className="ab-cust-metrics">
          <div>
            <small>Orders</small>
            <strong className="tnum">{p.orders.length}</strong>
          </div>
          <div>
            <small>Total Spent</small>
            <strong className="tnum">{formatMoney(p.totalSpent)}</strong>
          </div>
          <div>
            <small>Balance</small>
            <strong className="tnum" style={p.unpaidTotal > 0 ? { color: '#b42318' } : undefined}>
              {p.unpaidTotal > 0 ? formatMoney(p.unpaidTotal) : 'Paid up'}
            </strong>
          </div>
        </div>

        <div className="ab-cust-card-foot">
          <span className="mgmt-sub" style={{ overflowWrap: 'anywhere' }}>
            {p.bottleIds.length ? `IDs: ${p.bottleIds.map((b) => b.id).join(', ')}` : 'Customer-owned / standard'}
          </span>
          <button
            type="button"
            className="ab-table-btn"
            onClick={(e) => {
              e.stopPropagation();
              openCustomerModal(p);
            }}
          >
            Open Profile
          </button>
        </div>
      </article>
    );
  };

  return (
    <section className="ab-customer-directory" aria-label="Customer Management Directory">
      <div className="mgmt-heading">
        <div className="overline">Customer Management Module</div>
        <h1>Customers &amp; Borrowed Bottles</h1>
        <p>Active customers listed alphabetically at the top; inactive accounts (3+ months without an order) separated below with collection reminders and return tracking.</p>
      </div>

      <div className="ab-cust-top-bar">
        <div className="mgmt-stats ab-cust-directory-kpis">
          <div className="mgmt-stat">
            <div className="mgmt-stat-top"><span>Active Accounts</span><FiUsers size={16} /></div>
            <strong className="tnum">{profiles.length - inactiveCount}</strong>
          </div>
          <div className="mgmt-stat">
            <div className="mgmt-stat-top"><span>Inactive (3+ mos)</span><FiAlertTriangle size={16} /></div>
            <strong className="tnum">{inactiveCount}</strong>
          </div>
          <div className="mgmt-stat">
            <div className="mgmt-stat-top"><span>Borrowed Bottles</span><FiPackage size={16} /></div>
            <strong className="tnum">{totalBorrowed}</strong>
          </div>
        </div>

        <label className="staffapp-search" style={{ margin: 0 }}>
          <FiSearch />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search customer A–Z, gallon label (T9-111), or Bottle ID"
            aria-label="Search customer directory"
          />
        </label>
      </div>

      <div className="ab-history-filter-bar" role="group" aria-label="Filter customer accounts" style={{ marginBottom: 14 }}>
        {FILTER_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={'ab-history-chip' + (statusFilter === opt.id ? ' is-active' : '')}
            onClick={() => setStatusFilter(opt.id)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Main Section: Active Customers (Alphabetical A-Z) */}
      {statusFilter !== 'inactive' && (
        <>
          <div className="mgmt-section-title" style={{ marginTop: 6 }}>
            <h2>Active Customers ({activeProfiles.length})</h2>
            <span className="mgmt-sub">Sorted A → Z</span>
          </div>
          {activeProfiles.length ? (
            <div className="ab-cust-grid">{activeProfiles.map(renderCustomerCard)}</div>
          ) : (
            <div className="mgmt-card">
              <p className="mgmt-sub" style={{ margin: 0 }}>No active customer accounts match this filter.</p>
            </div>
          )}
        </>
      )}

      {/* Separated Section Below: Inactive Customers (3+ months no order, Alphabetical A-Z) */}
      {statusFilter !== 'active' && inactiveProfiles.length > 0 && (
        <>
          <div className="mgmt-section-title" style={{ marginTop: 26 }}>
            <h2>Inactive Customers — 3+ Months No Order ({inactiveProfiles.length})</h2>
            <span className="mgmt-sub">Click any account to send a collection reminder or queue bottle pickup</span>
          </div>
          <div className="ab-cust-grid">{inactiveProfiles.map(renderCustomerCard)}</div>
        </>
      )}

      {!filtered.length && (
        <div className="mgmt-card" style={{ marginTop: 12 }}>
          <p className="mgmt-sub" style={{ margin: 0 }}>No matching customer profiles found.</p>
        </div>
      )}

      {/* Clean Customer Details, Order History, Collection Reminder & Partial Return Verification Modal */}
      {selectedProfile && (
        <div className="ab-order-modal-backdrop" role="presentation" onClick={() => !busyTask && setSelectedKey('')}>
          <div
            className="ab-order-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`Customer profile for ${selectedProfile.name}`}
            style={{ maxWidth: 760 }}
            onClick={(e) => e.stopPropagation()}
          >
            <header className="ab-order-modal-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span className="ab-avatar-badge" style={{ width: 44, height: 44, fontSize: 15 }} aria-hidden="true">
                  {getStaffInitials(selectedProfile.name)}
                </span>
                <div>
                  <h2>{selectedProfile.name}</h2>
                  <span className="mgmt-sub">
                    {selectedProfile.activity.label}
                    {selectedProfile.gallonLabel ? ` · Tag: ${selectedProfile.gallonLabel}` : ''}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="ab-order-modal-close"
                aria-label="Close customer profile"
                disabled={busyTask}
                onClick={() => setSelectedKey('')}
              >
                <FiX size={18} />
              </button>
            </header>

            <div className="ab-order-modal-body" style={{ display: 'grid', gap: 14 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                <span className={'mgmt-pill ' + (selectedProfile.activeBottles > 0 ? 'warn' : 'ok')}>
                  {selectedProfile.activeBottles > 0 ? `${selectedProfile.activeBottles} Borrowed Bottle(s)` : 'No Borrowed Bottles'}
                </span>
                {selectedProfile.dispensers > 0 && <span className="gallon-tag">{selectedProfile.dispensers} Dispenser(s)</span>}
                {selectedProfile.phone && (
                  <span className="mgmt-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <FiPhone size={12} aria-hidden="true" /> {selectedProfile.phone}
                  </span>
                )}
                {selectedProfile.email && (
                  <span className="mgmt-sub" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <FiMail size={12} aria-hidden="true" /> {selectedProfile.email}
                  </span>
                )}
              </div>

              <div className="ab-cust-metrics">
                <div><small>Total Orders</small><strong className="tnum">{selectedProfile.orders.length}</strong></div>
                <div><small>Total Spent</small><strong className="tnum">{formatMoney(selectedProfile.totalSpent)}</strong></div>
                <div>
                  <small>Unpaid Balance</small>
                  <strong className="tnum" style={selectedProfile.unpaidTotal > 0 ? { color: '#b42318' } : undefined}>
                    {selectedProfile.unpaidTotal > 0 ? formatMoney(selectedProfile.unpaidTotal) : 'Paid up'}
                  </strong>
                </div>
              </div>

              {modalFeedback && (
                <div className="mgmt-notice" role="status" style={{ margin: 0 }}>
                  {modalFeedback}
                </div>
              )}

              {/* Borrowed Bottle Reminder -> Customer Confirmation -> Collect-Only Queue Panel */}
              {selectedProfile.activeBottles > 0 && (() => {
                const remStatus = selectedActiveQueueTask
                  ? 'queued'
                  : selectedCustomerReminder?.status || 'pending';
                const statusBadge =
                  remStatus === 'queued'
                    ? { label: `Queued (${selectedActiveQueueTask.id})`, cls: 'ok' }
                    : remStatus === 'confirmed'
                      ? { label: 'Customer Confirmed Return', cls: 'ok' }
                      : remStatus === 'sent'
                        ? { label: 'Reminder Sent · Awaiting Reply', cls: '' }
                        : { label: 'Pending Reminder', cls: 'warn' };
                const canQueueNow = remStatus === 'confirmed' && !selectedActiveQueueTask;
                return (
                  <div className="mgmt-card" style={{ margin: 0, display: 'grid', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 14, color: 'var(--a-navy)' }}>
                        Borrowed Bottle Reminder &amp; Collection Queue
                      </strong>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span className={'mgmt-pill ' + statusBadge.cls}>{statusBadge.label}</span>
                        <span className="ab-activity-pill is-inactive">
                          {selectedProfile.activeBottles} to collect
                        </span>
                      </div>
                    </div>

                    {selectedCustomerReminder?.sentAt && (
                      <div
                        style={{
                          padding: '8px 10px',
                          borderRadius: 10,
                          background: 'rgba(36, 78, 163, 0.06)',
                          border: '1px solid var(--a-line, #d9e2ec)',
                          fontSize: 12,
                          display: 'grid',
                          gap: 4
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <FiClock size={12} aria-hidden="true" />
                          <span>
                            <strong>Reminder sent</strong> by {selectedCustomerReminder.sentBy || 'Station'} ·{' '}
                            {formatShortTimestamp(selectedCustomerReminder.sentAt)}
                            {selectedCustomerReminder.sendCount > 1 ? ` (${selectedCustomerReminder.sendCount}×)` : ''}
                          </span>
                        </div>
                        {selectedCustomerReminder.confirmedAt && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#0f8a5b', flexWrap: 'wrap' }}>
                            <FiCheckCircle size={12} aria-hidden="true" />
                            <span>
                              <strong>Customer confirmed return</strong> · {formatShortTimestamp(selectedCustomerReminder.confirmedAt)}
                              {selectedCustomerReminder.preferredWindow ? ` · Window: ${selectedCustomerReminder.preferredWindow}` : ''}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="mgmt-field" style={{ margin: 0 }}>
                      <label htmlFor="cust-reminder-subject">Reminder Subject</label>
                      <input
                        id="cust-reminder-subject"
                        value={reminderSubject}
                        onChange={(e) => setReminderSubject(e.target.value)}
                        disabled={remStatus === 'queued'}
                      />
                    </div>
                    <div className="mgmt-field" style={{ margin: 0 }}>
                      <label htmlFor="cust-reminder-body">Reminder Message</label>
                      <textarea
                        id="cust-reminder-body"
                        rows={4}
                        value={reminderBody}
                        onChange={(e) => setReminderBody(e.target.value)}
                        disabled={remStatus === 'queued'}
                      />
                    </div>

                    {/* Step 1: Send Reminder Action */}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                      <button
                        type="button"
                        className={'ab-table-btn' + (remStatus === 'pending' ? ' primary' : '')}
                        disabled={busyTask || remStatus === 'queued' || !reminderBody.trim()}
                        onClick={handleSendReminder}
                      >
                        <FiSend size={13} aria-hidden="true" />{' '}
                        {busyTask ? 'Sending…' : remStatus === 'pending' ? 'Send Reminder' : 'Resend Reminder'}
                      </button>
                      {selectedProfile.email && remStatus !== 'queued' && (
                        <a
                          className="ab-table-btn"
                          style={{ textDecoration: 'none' }}
                          href={`mailto:${encodeURIComponent(selectedProfile.email)}?subject=${encodeURIComponent(reminderSubject)}&body=${encodeURIComponent(reminderBody)}`}
                        >
                          <FiMail size={13} aria-hidden="true" /> Open Email App
                        </a>
                      )}
                    </div>

                    {/* Step 2: Record Customer Reply / Confirmation before allowing Queueing */}
                    {(remStatus === 'sent' || remStatus === 'confirmed') && !selectedActiveQueueTask && (
                      <div
                        style={{
                          padding: 12,
                          borderRadius: 12,
                          border: '1px solid var(--a-line, #d9e2ec)',
                          display: 'grid',
                          gap: 8
                        }}
                      >
                        <strong style={{ fontSize: 12.5, color: 'var(--a-navy)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <FiMessageSquare size={13} aria-hidden="true" /> Step 2 — Customer Reply &amp; Pickup Confirmation
                        </strong>
                        <div className="mgmt-formgrid" style={{ gap: 8 }}>
                          <div className="mgmt-field" style={{ margin: 0 }}>
                            <label htmlFor="cust-reply-note">Customer Reply Note</label>
                            <input
                              id="cust-reply-note"
                              value={customerReplyNote}
                              onChange={(e) => setCustomerReplyNote(e.target.value)}
                              placeholder="e.g. Customer replied via SMS/chat — bottles ready for pickup"
                            />
                          </div>
                          <div className="mgmt-field" style={{ margin: 0 }}>
                            <label htmlFor="cust-pickup-window">Preferred Pickup Window (optional)</label>
                            <input
                              id="cust-pickup-window"
                              value={preferredPickupWindow}
                              onChange={(e) => setPreferredPickupWindow(e.target.value)}
                              placeholder="e.g. Tomorrow 2:00 PM – 4:00 PM"
                            />
                          </div>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                          {remStatus === 'sent' && (
                            <button
                              type="button"
                              className="ab-table-btn primary"
                              disabled={busyTask}
                              onClick={handleConfirmCustomerReply}
                            >
                              <FiCheckCircle size={13} aria-hidden="true" /> Confirm Customer Reply
                            </button>
                          )}
                          <button
                            type="button"
                            className={'ab-table-btn' + (canQueueNow ? ' primary' : '')}
                            disabled={busyTask || !canQueueNow}
                            onClick={handleQueueCollection}
                          >
                            <FiTruck size={13} aria-hidden="true" />{' '}
                            {busyTask ? 'Queueing…' : 'Queue Collect-Only Task'}
                          </button>
                        </div>
                      </div>
                    )}

                    {remStatus === 'pending' && (
                      <p className="mgmt-sub" style={{ margin: 0 }}>
                        Send the collection reminder first. Once the customer replies and confirms return pickup, queueing into the Collect-Only Collection Queue unlocks here.
                      </p>
                    )}
                  </div>
                );
              })()}

              {/* Active / Past Collect-Only Tasks with Manager Partial Return Verification */}
              {selectedCustomerTasks.length > 0 && (
                <div className="mgmt-card" style={{ margin: 0, display: 'grid', gap: 10 }}>
                  <strong style={{ fontSize: 14, color: 'var(--a-navy)' }}>
                    Collection Tasks &amp; Bottle Return Verification
                  </strong>
                  {selectedCustomerTasks.map((task) => {
                    const isClosed = task.status === 'Completed' || task.remainingQty <= 0;
                    return (
                      <div key={task.id} style={{ padding: 12, borderRadius: 12, border: '1px solid var(--a-line, #d9e2ec)', display: 'grid', gap: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <strong className="tnum">{task.id} · Expected: {task.expectedQty} · Returned: {task.returnedQty} · Remaining: {task.remainingQty}</strong>
                          <span className={'mgmt-pill ' + (isClosed ? 'ok' : 'warn')}>{task.status}</span>
                        </div>
                        {task.shortageNote && (
                          <p className="mgmt-sub" style={{ margin: 0, color: '#b42318' }}>
                            Shortage note: {task.shortageNote}
                          </p>
                        )}
                        {!isClosed && (
                          <div className="mgmt-formgrid" style={{ gap: 8 }}>
                            <div className="mgmt-field" style={{ margin: 0 }}>
                              <label htmlFor={`ret-qty-${task.id}`}>Actual Returned Bottles (0–{task.remainingQty})</label>
                              <input
                                id={`ret-qty-${task.id}`}
                                type="number"
                                min="0"
                                max={task.remainingQty}
                                step="1"
                                value={returnInputs[task.id] ?? String(task.remainingQty)}
                                onChange={(e) => setReturnInputs((prev) => ({ ...prev, [task.id]: e.target.value }))}
                              />
                            </div>
                            <div className="mgmt-field" style={{ margin: 0 }}>
                              <label htmlFor={`ret-note-${task.id}`}>Shortage / Return Note (optional)</label>
                              <input
                                id={`ret-note-${task.id}`}
                                value={shortageNotes[task.id] || ''}
                                onChange={(e) => setShortageNotes((prev) => ({ ...prev, [task.id]: e.target.value }))}
                                placeholder="e.g. 1 bottle still in use by tenant"
                              />
                            </div>
                            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                className="ab-table-btn primary"
                                disabled={busyTask}
                                onClick={() => handleVerifyReturn(task)}
                              >
                                <FiCheckCircle size={13} aria-hidden="true" /> Verify Return &amp; Stock In Valid Bottles
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Customer Order History */}
              <div className="mgmt-card" style={{ margin: 0 }}>
                <strong style={{ display: 'block', marginBottom: 8, fontSize: 14, color: 'var(--a-navy)' }}>
                  Order History ({selectedProfile.orders.length})
                </strong>
                {selectedProfile.orders.length ? (
                  selectedProfile.orders.slice(0, 12).map((o) => (
                    <div className="mgmt-row" key={o.id}>
                      <div>
                        <div className="mgmt-row-title">{formatOrderTitle(o.customer, o.id)}</div>
                        <div className="mgmt-sub">
                          {o.service} · {isOrderCancelled(o) ? 'Cancelled' : o.status || o.stage} · {formatShortTimestamp(o.created_at || o.createdAt || o.date)}
                        </div>
                      </div>
                      <strong className="tnum" style={{ fontSize: 13 }}>{formatMoney(o.amount)}</strong>
                    </div>
                  ))
                ) : (
                  <p className="mgmt-sub" style={{ margin: 0 }}>No orders recorded yet for this account.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
