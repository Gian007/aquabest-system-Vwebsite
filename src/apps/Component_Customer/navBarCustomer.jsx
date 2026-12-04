import { useState } from 'react';
import { RxHamburgerMenu, RxCross2 } from 'react-icons/rx';
import { FiCheckCircle, FiLogOut, FiMapPin, FiShield, FiShoppingCart, FiUser } from 'react-icons/fi';
import logo from '../../assets/AquaBest logo.png';
import { useSmartScrollNav } from '../../hooks/useSmartScrollNav.js';
import ThemeToggle from '../../components/ThemeToggle.jsx';

export default function NavBarCustomer({
  customer,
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
  const navVisible = useSmartScrollNav(isOpen, page);
  const go = (action) => {
    setIsOpen(false);
    action?.();
  };

  return (
    <header className={'customer-header' + (navVisible ? '' : ' is-hidden')}>
      <nav className="navbar container-fluid px-3 px-md-4" aria-label="Main navigation">
        <button type="button" className="logo-button" onClick={() => go(onHome)} aria-label="AquaBest home">
          <img src={logo} alt="AquaBest" className="customer-logo" />
        </button>
        <div className="d-flex align-items-center gap-1">
          <ThemeToggle className="icon-button" />
          <button
            type="button"
            className={'icon-button customer-cart-btn ' + (page === 'orders' ? 'active-icon' : '')}
            onClick={() => go(onOrders)}
            aria-label={ongoingCount > 0 ? `My Orders (${ongoingCount} ongoing)` : 'My Orders'}
            title="My Orders"
          >
            <FiShoppingCart size={21} aria-hidden="true" />
            {ongoingCount > 0 && (
              <span className="customer-cart-badge" aria-hidden="true">
                {ongoingCount > 9 ? '9+' : ongoingCount}
              </span>
            )}
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => setIsOpen((open) => !open)}
            aria-expanded={isOpen}
            aria-controls="customer-menu"
            aria-label={isOpen ? 'Close menu' : 'Open menu'}
          >
            {isOpen ? <RxCross2 size={22} /> : <RxHamburgerMenu size={22} />}
          </button>
        </div>
      </nav>
      {isOpen && (
        <div id="customer-menu" className="customer-menu container-fluid px-3 px-md-4">
          {customer && (
            <div className="customer-menu-account">
              <strong>{customer.fullName}</strong>
              <small>{customer.email}</small>
              <span className={'customer-verify-pill ' + (customer.emailVerified ? 'verified' : 'unverified')}>
                {customer.emailVerified ? <><FiCheckCircle /> Verified Email</> : <><FiShield /> Email Unverified</>}
              </span>
            </div>
          )}
          <button type="button" onClick={() => go(onHome)}>Home</button>
          <button type="button" onClick={() => go(onOrder)}>Order Water</button>
          <button type="button" onClick={() => go(onOrders)}>My Orders {ongoingCount > 0 ? `(${ongoingCount})` : ''}</button>
          {customer && onOpenAddress && (
            <button type="button" onClick={() => go(onOpenAddress)}>
              <FiMapPin aria-hidden="true" /> Saved Address &amp; Map Pin
            </button>
          )}
          {customer && onAccount && (
            <button type="button" onClick={() => go(onAccount)}>
              <FiUser aria-hidden="true" /> Account Management
            </button>
          )}
          {customer && !customer.emailVerified && onVerifyEmail && (
            <button type="button" onClick={() => go(onVerifyEmail)}>Verify Email Address</button>
          )}
          <a href="tel:09994544981" onClick={() => setIsOpen(false)}>Call AquaBest Milan Residenze</a>
          {onSignOut && (
            <button type="button" className="customer-menu-signout" onClick={() => go(onSignOut)}>
              <FiLogOut /> Sign Out
            </button>
          )}
        </div>
      )}
    </header>
  );
}
