import { useMemo, useState } from 'react';
import { FiChevronDown, FiChevronUp, FiPackage, FiSearch, FiUsers } from 'react-icons/fi';
import { formatMoney, formatOrderTitle, formatShortTimestamp } from '../data/managerDemo.js';
import { loadBottleUnits } from './BottleIdTracker.jsx';

export default function CustomerDirectory({ customers = [], orders = [], lentAssets = [] }) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState('');
  const bottleUnits = useMemo(() => loadBottleUnits(), [orders.length, lentAssets.length]);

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
      const key = account?.id ? `account:${account.id}` : account?.email ? `email:${account.email.toLowerCase()}` : `name:${name.toLowerCase()}`;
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

    customers.forEach((customer) => ensure(customer.fullName || customer.name || customer.email || customer.phone, customer.gallonLabel, customer));
    const findAccount = (name) => byName.get(String(name || '').trim().toLowerCase()) || null;

    orders.forEach((o) => {
      const account = customers.find((customer) => customer.id && customer.id === o.customerId)
        || byName.get(String(o.customer || '').trim().toLowerCase())
        || null;
      const entry = ensure(account?.fullName || account?.name || o.customer, o.gallonLabel, account);
      if (!entry) return;
      entry.orders.push(o);
      if (o.status !== 'Cancelled') {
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

    return [...map.values()].sort((a, b) => b.orders.length - a.orders.length || a.name.localeCompare(b.name));
  }, [customers, orders, lentAssets, bottleUnits]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return profiles;
    return profiles.filter((p) =>
      [p.name, p.email, p.phone, p.gallonLabel, ...p.bottleIds.map((b) => b.id)].join(' ').toLowerCase().includes(q)
    );
  }, [profiles, query]);

  const totalBorrowed = profiles.reduce((s, p) => s + Math.max(p.borrowedCount, p.bottleIds.length), 0);

  return (
    <section className="ab-customer-directory" aria-label="Customer Management Directory">
      <div className="mgmt-heading">
        <div className="overline">Customer Management Module</div>
        <h1>Customers &amp; Borrowed Bottles</h1>
        <p>Verified residential units, Ayala commercial accounts, order history, and active borrowed bottle balances.</p>
      </div>

      <div className="mgmt-stats">
        <div className="mgmt-stat">
          <div className="mgmt-stat-top"><span>Customer Accounts</span><FiUsers size={17} /></div>
          <strong className="tnum">{profiles.length}</strong>
        </div>
        <div className="mgmt-stat">
          <div className="mgmt-stat-top"><span>Active Borrowed Bottles</span><FiPackage size={17} /></div>
          <strong className="tnum">{totalBorrowed}</strong>
        </div>
      </div>

      <label className="staffapp-search" style={{ marginBottom: 12 }}>
        <FiSearch />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search customer, gallon label (T9-111), or Bottle ID (AB-BTL-001)"
          aria-label="Search customer directory"
        />
      </label>

      {filtered.map((p) => {
        const isOpen = expanded === p.key;
        const activeBottles = Math.max(p.borrowedCount, p.bottleIds.filter((b) => b.status === 'With Customer').length);
        return (
          <article className="mgmt-card mgmt-order" key={p.key}>
            <div className="mgmt-order-head">
              <strong className="ab-order-title">{p.name}</strong>
              <span className={'mgmt-pill ' + (activeBottles > 0 ? 'warn' : 'ok')}>
                {activeBottles > 0 ? `${activeBottles} Borrowed` : 'No Borrowed'}
              </span>
            </div>
            {(p.email || p.phone) && <p className="mgmt-sub" style={{ margin: '3px 0 8px' }}>{[p.email, p.phone, p.emailVerified ? 'Email verified' : 'Email not verified'].filter(Boolean).join(' · ')}</p>}
            {p.gallonLabel && (
              <div className="gallon-tag-row">
                <span className="gallon-tag">{p.gallonLabel}</span>
                {p.dispensers > 0 && <span className="gallon-tag">{p.dispensers} Lent Dispenser</span>}
              </div>
            )}
            <p className="tnum">
              {p.orders.length} order{p.orders.length === 1 ? '' : 's'} · Total {formatMoney(p.totalSpent)}
              {p.unpaidTotal > 0 ? ` · Unpaid ${formatMoney(p.unpaidTotal)}` : ' · Paid up'}
            </p>
            <div className="mgmt-order-actions">
              <span className="mgmt-sub">
                {p.bottleIds.length ? `Bottle IDs: ${p.bottleIds.map((b) => b.id).join(', ')}` : 'Uses customer-owned / counter bottles'}
              </span>
              <button type="button" className="mgmt-btn secondary" onClick={() => setExpanded(isOpen ? '' : p.key)}>
                {isOpen ? <>Hide History <FiChevronUp /></> : <>Order History <FiChevronDown /></>}
              </button>
            </div>
            {isOpen && (
              <div className="ab-cust-history">
                {p.orders.length ? (
                  p.orders.slice(0, 8).map((o) => (
                    <div className="mgmt-row" key={o.id}>
                      <div>
                        <div className="mgmt-row-title">{formatOrderTitle(o.customer, o.id)}</div>
                        <div className="mgmt-sub">{o.service} · {o.status || o.stage} · {formatShortTimestamp(o.created_at || o.createdAt || o.date)}</div>
                      </div>
                      <strong className="tnum" style={{ fontSize: 13 }}>{formatMoney(o.amount)}</strong>
                    </div>
                  ))
                ) : (
                  <p className="mgmt-sub" style={{ margin: '8px 0 0' }}>No orders recorded yet for this account.</p>
                )}
              </div>
            )}
          </article>
        );
      })}
      {!filtered.length && (
        <div className="mgmt-card">
          <p className="mgmt-sub" style={{ margin: 0 }}>No matching customer profiles found.</p>
        </div>
      )}
    </section>
  );
}
