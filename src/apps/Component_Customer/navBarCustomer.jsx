import { useEffect, useRef, useState } from 'react';
import { RxHamburgerMenu, RxCross2 } from 'react-icons/rx';
import {
  FiArrowRight,
  FiBookmark,
  FiCheckCircle,
  FiChevronDown,
  FiDroplet,
  FiHome,
  FiLogOut,
  FiMapPin,
  FiPhone,
  FiSettings,
  FiShield,
  FiShoppingBag,
  FiShoppingCart,
  FiUser
} from 'react-icons/fi';
import logo from '../../assets/AquaBest logo.png';
import { useSmartScrollNav } from '../../hooks/useSmartScrollNav.js';
import ThemeToggle from '../../components/ThemeToggle.jsx';
import ProfileAvatar from '../../components/ProfileAvatar.jsx';
import { formatCustomerMoney } from './orderData.js';
import { getOrderRef, isOrderCancelled } from '../../utils/orderStatusWorkflow.js';
import './customerCustody.css';

function statusBadgeTone(order) {
  if (isOrderCancelled(order)) return 'coral';
  if (order.paymentReferenceReview) return 'coral';
  if (['Completed', 'Delivered', 'Picked Up'].includes(order.status)) return 'emerald';
  if (order.status === 'Out for Delivery') return 'teal';
  if (order.status === 'Confirmed' || order.status === 'Preparing') return 'blue';
  return 'amber';
}

export default function NavBarCustomer({
  customer,
  avatarUrl,
  orders = [],
  savedDrafts = [],
  onResumeDraft,
  onHome,
  onOrder,
  onOrders,
  onOpenAddress,
  onAccount,
  onVerifyEmail,
  onSignOut,
  page = 'home',
  ongoingCount = 0
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [ordersHover, setOrdersHover] = useState(false);
  const profileRef = useRef(null);
  const ordersTimerRef = useRef(null);
  const navVisible = useSmartScrollNav(isOpen || profileOpen || ordersHover, page);

  const openOrdersHover = () => {
    if (ordersTimerRef.current) clearTimeout(ordersTimerRef.current);
    setOrdersHover(true);
  };
  const closeOrdersHoverSoon = () => {
    if (ordersTimerRef.current) clearTimeout(ordersTimerRef.current);
    ordersTimerRef.current = setTimeout(() => setOrdersHover(false), 160);
  };

  useEffect(() => () => {
    if (ordersTimerRef.current) clearTimeout(ordersTimerRef.current);
  }, []);

  useEffect(() => {
    if (!profileOpen) return undefined;
    const onDocClick = (e) => {
      if (profileRef.current && !profileRef.current.contains(e.target)) setProfileOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setProfileOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [profileOpen]);

  const go = (action) => {
    setIsOpen(false);
    setProfileOpen(false);
    setOrdersHover(false);
    action?.();
  };

  const firstName = String(customer?.firstName || customer?.fullName || 'Account').trim().split(/\s+/)[0];
  const ongoingOrders = orders.filter((o) => !['Completed', 'Delivered', 'Picked Up', 'Cancelled'].includes(o.status) && !isOrderCancelled(o));
  const previewOrders = ongoingOrders.length ? ongoingOrders.slice(0, 3) : orders.slice(0, 2);
  const totalOrdersBadge = ongoingCount + savedDrafts.length;

  return (
    <header className={'customer-header' + (navVisible ? '' : ' is-hidden')}>
      <nav className="navbar ab-fb-navbar container-fluid px-3 px-md-4" aria-label="Main navigation">
        {/* Left: Brand */}
        <button type="button" className="logo-button" onClick={() => go(onHome)} aria-label="AquaBest home">
          <img src={logo} alt="AquaBest" className="customer-logo" />
        </button>

        {/* Center (Desktop >= 768px): Primary tabs with Shopee-style My Orders hover preview */}
        <div className="ab-fb-center-nav" role="navigation" aria-label="Customer pages">
          <button
            type="button"
            className={'ab-fb-nav-tab' + (page === 'home' ? ' is-active' : '')}
            onClick={() => go(onHome)}
          >
            <FiHome size={18} aria-hidden="true" />
            <span>Home</span>
          </button>
          <button
            type="button"
            className={'ab-fb-nav-tab' + (page === 'order' ? ' is-active' : '')}
            onClick={() => go(onOrder)}
          >
            <FiDroplet size={18} aria-hidden="true" />
            <span>Order Water</span>
          </button>

          <div
            className="ab-orders-nav-wrap"
            onMouseEnter={openOrdersHover}
            onMouseLeave={closeOrdersHoverSoon}
            onFocus={openOrdersHover}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setOrdersHover(false);
            }}
          >
            <button
              type="button"
              className={'ab-fb-nav-tab' + (page === 'orders' ? ' is-active' : '')}
              onClick={() => go(() => onOrders?.())}
            >
              <FiShoppingBag size={18} aria-hidden="true" />
              <span>My Orders</span>
              {totalOrdersBadge > 0 && (
                <span className="ab-fb-tab-badge tnum">{totalOrdersBadge > 9 ? '9+' : totalOrdersBadge}</span>
              )}
            </button>

            {ordersHover && (
              <div className="ab-orders-hover-popover" role="region" aria-label="Orders and saved drafts preview">
                <div className="ab-custody-pop-head">
                  <strong>My Orders &amp; Saved Drafts</strong>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {savedDrafts.length > 0 && (
                      <span className="ab-color-pill purple tnum">{savedDrafts.length} Draft</span>
                    )}
                    <span className="ab-color-pill blue tnum">{ongoingCount} Active</span>
                  </div>
                </div>

                <div className="ab-custody-pop-body">
                  {savedDrafts.length > 0 && (
                    <>
                      <span className="ab-orders-hover-section-label">Saved Order Drafts</span>
                      {savedDrafts.slice(0, 2).map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          className="ab-orders-hover-item is-draft"
                          onClick={() => go(() => onResumeDraft?.(d))}
                        >
                          <div className="ab-custody-pop-row-info">
                            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                              <FiBookmark size={12} aria-hidden="true" /> {d.summaryText || 'Saved Water Order'}
                            </strong>
                            <small>Tap to resume checkout · {d.itemCount} item(s)</small>
                          </div>
                          <span className="ab-color-pill purple tnum">{formatCustomerMoney(d.subtotal || 0)}</span>
                        </button>
                      ))}
                    </>
                  )}

                  <span className="ab-orders-hover-section-label">
                    {ongoingOrders.length ? 'Active Orders' : 'Recent Orders'}
                  </span>
                  {previewOrders.length > 0 ? (
                    previewOrders.map((ord) => {
                      const ref = getOrderRef(ord) || ord.id;
                      const amt = Number(ord.totalAmount ?? ord.amount ?? 0);
                      return (
                        <button
                          key={ref}
                          type="button"
                          className={'ab-orders-hover-item' + (ord.paymentReferenceReview ? ' is-flagged' : '')}
                          onClick={() => go(() => onOrders?.())}
                        >
                          <div className="ab-custody-pop-row-info">
                            <strong>Order #{ref}</strong>
                            <small>
                              {ord.paymentReferenceReview
                                ? 'Payment reference needs correction'
                                : `${ord.paymentMethod || 'Cash'} · ${ord.service || 'Delivery'}`}
                            </small>
                          </div>
                          <div style={{ display: 'grid', justifyItems: 'end', gap: 3 }}>
                            <span className="ab-orders-hover-price tnum">{formatCustomerMoney(amt)}</span>
                            <span className={'ab-color-pill ' + statusBadgeTone(ord)}>
                              {ord.paymentReferenceReview ? 'Action Needed' : ord.status}
                            </span>
                          </div>
                        </button>
                      );
                    })
                  ) : (
                    <p style={{ margin: 0, fontSize: 12.5, color: '#64748b' }}>
                      No orders yet. Click Order Water to start your first refill.
                    </p>
                  )}
                </div>

                <div className="ab-custody-pop-foot">
                  <small>{orders.length} total order{orders.length === 1 ? '' : 's'}</small>
                  <button type="button" className="ab-custody-pop-cta" onClick={() => go(() => onOrders?.())}>
                    View My Orders <FiArrowRight size={13} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Quick Controls + Desktop Profile Avatar Menu / Mobile Drawer Trigger */}
        <div className="ab-fb-right-actions">
          <ThemeToggle className="icon-button" />

          {/* Mobile My Orders quick icon */}
          <button
            type="button"
            className={'icon-button customer-cart-btn ab-fb-mobile-only ' + (page === 'orders' ? 'active-icon' : '')}
            onClick={() => go(() => onOrders?.())}
            aria-label={totalOrdersBadge > 0 ? `My Orders (${totalOrdersBadge})` : 'My Orders'}
            title="My Orders"
          >
            <FiShoppingCart size={21} aria-hidden="true" />
            {totalOrdersBadge > 0 && (
              <span className="customer-cart-badge" aria-hidden="true">
                {totalOrdersBadge > 9 ? '9+' : totalOrdersBadge}
              </span>
            )}
          </button>

          {/* Desktop Profile Avatar Dropdown */}
          {customer && (
            <div className="ab-fb-profile-wrap ab-fb-desktop-only" ref={profileRef}>
              <button
                type="button"
                className={'ab-fb-avatar-btn' + (profileOpen ? ' is-open' : '')}
                aria-expanded={profileOpen}
                aria-haspopup="menu"
                onClick={() => setProfileOpen((v) => !v)}
              >
                <ProfileAvatar name={customer.fullName} src={avatarUrl} className="ab-fb-avatar-circle" />
                <span className="ab-fb-avatar-name">{firstName}</span>
                <FiChevronDown size={14} aria-hidden="true" />
              </button>

              {profileOpen && (
                <div className="ab-fb-profile-menu" role="menu" aria-label="Account menu">
                  <div className="ab-fb-profile-card">
                    <ProfileAvatar name={customer.fullName} src={avatarUrl} className="ab-fb-avatar-circle lg" />
                    <div style={{ minWidth: 0 }}>
                      <strong>{customer.fullName}</strong>
                      <small>{customer.email}</small>
                      <span className={'customer-verify-pill ' + (customer.emailVerified ? 'verified' : 'unverified')}>
                        {customer.emailVerified ? <><FiCheckCircle size={11} /> Verified</> : <><FiShield size={11} /> Unverified</>}
                      </span>
                    </div>
                  </div>
                  <div className="ab-fb-menu-divider" />
                  {onAccount && (
                    <button type="button" role="menuitem" onClick={() => go(onAccount)}>
                      <FiUser size={16} aria-hidden="true" /> Profile &amp; Account Settings
                    </button>
                  )}
                  {onOpenAddress && (
                    <button type="button" role="menuitem" onClick={() => go(onOpenAddress)}>
                      <FiMapPin size={16} aria-hidden="true" /> Saved Addresses &amp; Map Pin
                    </button>
                  )}
                  <button type="button" role="menuitem" onClick={() => go(() => onOrders?.())}>
                    <FiShoppingBag size={16} aria-hidden="true" /> My Orders {ongoingCount > 0 ? `(${ongoingCount})` : ''}
                  </button>
                  {!customer.emailVerified && onVerifyEmail && (
                    <button type="button" role="menuitem" onClick={() => go(onVerifyEmail)}>
                      <FiShield size={16} aria-hidden="true" /> Verify Email Address
                    </button>
                  )}
                  <a href="tel:09994544981" role="menuitem" onClick={() => setProfileOpen(false)}>
                    <FiPhone size={16} aria-hidden="true" /> Call Milan Residenze Station
                  </a>
                  <div className="ab-fb-menu-divider" />
                  {onSignOut && (
                    <button type="button" role="menuitem" className="is-danger" onClick={() => go(onSignOut)}>
                      <FiLogOut size={16} aria-hidden="true" /> Log Out
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Mobile Hamburger Trigger */}
          <button
            type="button"
            className="icon-button ab-fb-mobile-only"
            onClick={() => setIsOpen((open) => !open)}
            aria-expanded={isOpen}
            aria-controls="customer-menu"
            aria-label={isOpen ? 'Close menu' : 'Open menu'}
          >
            {isOpen ? <RxCross2 size={22} /> : <RxHamburgerMenu size={22} />}
          </button>
        </div>
      </nav>

      {/* Clean Mobile Drawer */}
      {isOpen && (
        <div id="customer-menu" className="customer-menu ab-fb-mobile-drawer container-fluid px-3 px-md-4">
          {customer && (
            <div className="customer-menu-account">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <ProfileAvatar name={customer.fullName} src={avatarUrl} className="ab-fb-avatar-circle" />
                <div style={{ minWidth: 0 }}>
                  <strong style={{ display: 'block' }}>{customer.fullName}</strong>
                  <small>{customer.email}</small>
                </div>
              </div>
              <span className={'customer-verify-pill ' + (customer.emailVerified ? 'verified' : 'unverified')}>
                {customer.emailVerified ? <><FiCheckCircle /> Verified Email</> : <><FiShield /> Email Unverified</>}
              </span>
            </div>
          )}
          <button type="button" className={page === 'home' ? 'is-active' : ''} onClick={() => go(onHome)}>
            <FiHome aria-hidden="true" /> Home
          </button>
          <button type="button" className={page === 'order' ? 'is-active' : ''} onClick={() => go(onOrder)}>
            <FiDroplet aria-hidden="true" /> Order Water
          </button>
          <button type="button" className={page === 'orders' ? 'is-active' : ''} onClick={() => go(() => onOrders?.())}>
            <FiShoppingBag aria-hidden="true" /> My Orders {totalOrdersBadge > 0 ? `(${totalOrdersBadge})` : ''}
          </button>
          {customer && onOpenAddress && (
            <button type="button" onClick={() => go(onOpenAddress)}>
              <FiMapPin aria-hidden="true" /> Saved Addresses &amp; Map Pin
            </button>
          )}
          {customer && onAccount && (
            <button type="button" className={page === 'account' ? 'is-active' : ''} onClick={() => go(onAccount)}>
              <FiSettings aria-hidden="true" /> Profile &amp; Account Settings
            </button>
          )}
          {customer && !customer.emailVerified && onVerifyEmail && (
            <button type="button" onClick={() => go(onVerifyEmail)}>
              <FiShield aria-hidden="true" /> Verify Email Address
            </button>
          )}
          <a href="tel:09994544981" onClick={() => setIsOpen(false)}>
            <FiPhone aria-hidden="true" /> Call AquaBest Milan Residenze
          </a>
          {onSignOut && (
            <button type="button" className="customer-menu-signout" onClick={() => go(onSignOut)}>
              <FiLogOut aria-hidden="true" /> Log Out
            </button>
          )}
        </div>
      )}
    </header>
  );
}
