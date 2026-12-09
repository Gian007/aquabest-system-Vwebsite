import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FiArrowDown,
  FiArrowRight,
  FiArrowUp,
  FiCheckCircle,
  FiChevronDown,
  FiChevronLeft,
  FiChevronRight,
  FiChevronUp,
  FiClock,
  FiDroplet,
  FiExternalLink,
  FiHeart,
  FiHelpCircle,
  FiHome,
  FiInfo,
  FiLogIn,
  FiMap,
  FiMapPin,
  FiMenu,
  FiPackage,
  FiPhone,
  FiShield,
  FiTruck,
  FiUserPlus,
  FiUsers,
  FiX
} from 'react-icons/fi';
import ProductVisualBadge from '../components/ProductVisualBadge.jsx';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap.js';
import {
  WATER_TYPE_OPTIONS,
  computeDefaultBottlePrice,
  inferSizeLabel,
  inferWaterType
} from '../data/officialProductCatalog.js';
import {
  deduplicateCatalogProducts,
  fetchLiveProducts,
  getCachedProducts,
  subscribeProductCatalog
} from '../services/productCatalogService.js';
import {
  formatOperatingScheduleSummary,
  loadLocalOperatingSchedule,
  loadOperatingSchedule
} from '../services/operatingScheduleService.js';
import {
  loadDeliveryFeeConfig,
  loadLocalDeliveryFeeConfig
} from '../services/deliveryFeeService.js';
import { loadStationLocation } from '../services/stationLocationService.js';
import {
  buildGoogleMapsDirectionsUrl,
  getActiveStationLocation
} from '../utils/stationMapConfig.js';
import {
  ABOUT_US_CONTENT,
  CONFIRMED_WATER_PROCESS_STEPS,
  FACTUAL_WATER_TIPS,
  LANDING_BRAND_LOGO,
  LANDING_NAV_ITEMS,
  LANDING_SCENE_ASSETS,
  VERIFIED_STATION_INFO
} from './landing/landingAssets.js';
import SceneVideoPlayer from './landing/SceneVideoPlayer.jsx';
import StationMapPreview from './landing/StationMapPreview.jsx';
import { useSlideDeckNavigation } from './landing/useSlideDeckNavigation.js';
import './publicLanding.css';

const CURRENT_YEAR = new Date().getFullYear();

const SLIDE_META = Object.freeze([
  { index: 0, id: 'home', navId: 'home', label: 'Home' },
  { index: 1, id: 'scene-02', navId: 'home', label: 'The AquaBest Difference' },
  { index: 2, id: 'about-us', navId: 'about-us', label: 'About Us' },
  { index: 3, id: 'water-process', navId: 'water-process', label: 'Water Process' },
  { index: 4, id: 'services', navId: 'services', label: 'Services' },
  { index: 5, id: 'products', navId: 'products', label: 'Products' },
  { index: 6, id: 'water-tips', navId: 'water-tips', label: 'Everyday Moments & Water Tips' },
  { index: 7, id: 'contact-location', navId: 'contact-location', label: 'Contact & Location' },
  { index: 8, id: 'brand-reveal', navId: 'contact-location', label: 'Fresh Water, Made Simple' }
]);

const NAV_TO_SLIDE_INDEX = Object.freeze({
  home: 0,
  'about-us': 2,
  'water-process': 3,
  services: 4,
  products: 5,
  'water-tips': 6,
  'contact-location': 7
});

const NAV_ICONS = {
  home: FiHome,
  'about-us': FiUsers,
  'water-process': FiDroplet,
  services: FiTruck,
  products: FiPackage,
  'water-tips': FiInfo,
  'contact-location': FiMapPin
};

const formatPeso = (value) =>
  `₱${(Number(value) || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;

export default function PublicLandingPage({ onSignIn, onSignUp }) {
  const deckRef = useRef(null);

  const [products, setProducts] = useState(() =>
    deduplicateCatalogProducts(getCachedProducts({ activeOnly: true }))
  );
  const [productFilter, setProductFilter] = useState('All');
  const [schedule, setSchedule] = useState(() => loadLocalOperatingSchedule());
  const [deliveryConfig, setDeliveryConfig] = useState(() => loadLocalDeliveryFeeConfig());
  const [station, setStation] = useState(() => getActiveStationLocation());

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [tabletNavExpanded, setTabletNavExpanded] = useState(false);
  const [slide07Tab, setSlide07Tab] = useState('everyday'); // 'everyday' | 'tips' | 'faq'
  const [scene08View, setScene08View] = useState('exterior'); // 'exterior' | 'interior'
  const [openFaqIdx, setOpenFaqIdx] = useState(0);
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [legalModal, setLegalModal] = useState(null); // 'privacy' | 'terms' | null

  const mobileDrawerRef = useRef(null);
  const mobileDrawerCloseRef = useRef(null);
  const mapModalRef = useRef(null);
  const mapModalCloseRef = useRef(null);
  const legalModalRef = useRef(null);
  const legalModalCloseRef = useRef(null);

  useModalFocusTrap(mobileDrawerOpen, mobileDrawerRef, {
    onClose: () => setMobileDrawerOpen(false),
    initialFocusRef: mobileDrawerCloseRef
  });
  useModalFocusTrap(mapModalOpen, mapModalRef, {
    onClose: () => setMapModalOpen(false),
    initialFocusRef: mapModalCloseRef
  });
  useModalFocusTrap(Boolean(legalModal), legalModalRef, {
    onClose: () => setLegalModal(null),
    initialFocusRef: legalModalCloseRef
  });

  const anyModalOpen = mobileDrawerOpen || mapModalOpen || Boolean(legalModal);

  const { activeIndex, goToSlide, reducedMotion } = useSlideDeckNavigation({
    deckRef,
    slideCount: SLIDE_META.length,
    isModalOpen: anyModalOpen,
    transitionMs: 680
  });

  // Sync live catalog, operating schedule, delivery fee radius, and verified station pin
  useEffect(() => {
    let active = true;
    fetchLiveProducts({ activeOnly: true })
      .then((rows) => {
        if (active && Array.isArray(rows) && rows.length) {
          setProducts(deduplicateCatalogProducts(rows));
        }
      })
      .catch(() => {});
    loadOperatingSchedule()
      .then((next) => {
        if (active && next) setSchedule(next);
      })
      .catch(() => {});
    loadDeliveryFeeConfig()
      .then((cfg) => {
        if (active && cfg) setDeliveryConfig(cfg);
      })
      .catch(() => {});
    loadStationLocation()
      .then((loc) => {
        if (active && loc) setStation(loc);
      })
      .catch(() => {});

    const unsubCatalog = subscribeProductCatalog(
      (rows) => {
        if (active && Array.isArray(rows) && rows.length) {
          setProducts(deduplicateCatalogProducts(rows));
        }
      },
      { activeOnly: true }
    );
    return () => {
      active = false;
      unsubCatalog();
    };
  }, []);

  // Close overlays/modals on Escape key
  useEffect(() => {
    if (!anyModalOpen && !tabletNavExpanded) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMobileDrawerOpen(false);
        setTabletNavExpanded(false);
        setMapModalOpen(false);
        setLegalModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [anyModalOpen, tabletNavExpanded]);

  const scheduleSummary = useMemo(() => formatOperatingScheduleSummary(schedule), [schedule]);

  const hasCommercialProducts = useMemo(
    () =>
      products.some(
        (p) =>
          p.active !== false &&
          (p.id === 'ayala_commercial5' || String(p.category || '').toLowerCase() === 'commercial refill')
      ),
    [products]
  );

  const productFilterOptions = useMemo(
    () => [
      'All',
      ...WATER_TYPE_OPTIONS,
      ...(hasCommercialProducts ? ['Commercial'] : [])
    ],
    [hasCommercialProducts]
  );

  const visibleProducts = useMemo(() => {
    const activeList = products.filter((p) => p.active !== false);
    if (productFilter === 'All') return activeList;
    if (productFilter === 'Commercial') {
      return activeList.filter(
        (p) => p.id === 'ayala_commercial5' || String(p.category || '').toLowerCase() === 'commercial refill'
      );
    }
    return activeList.filter(
      (p) =>
        p.id !== 'ayala_commercial5' &&
        String(p.category || '').toLowerCase() !== 'commercial refill' &&
        inferWaterType(p.name, p.waterType) === productFilter
    );
  }, [products, productFilter]);

  const deliveryCoverageText = useMemo(() => {
    if (!deliveryConfig.delivery_fee_enabled) {
      return 'Free delivery across Milan Residenze Fairview, Trees Residences, Ayala Fairview, and surrounding Fairview areas (delivery fees currently turned OFF).';
    }
    const radius = deliveryConfig.free_delivery_radius_km;
    const outsideDesc =
      deliveryConfig.delivery_fee_mode === 'flat'
        ? `₱${deliveryConfig.delivery_flat_fee} flat fee`
        : `₱${deliveryConfig.delivery_rate_per_km} per excess km`;
    return `Free delivery inside Milan Residenze Fairview, Trees Residences, Ayala Fairview, and within ${radius} km of the station. Beyond ${radius} km calculates automatically by pin distance (${outsideDesc}).`;
  }, [deliveryConfig]);

  const faqItems = useMemo(
    () => [
      {
        question: 'How do I place an order?',
        answer: `Create an account or sign in, choose your water type and container size (Refill Only or Refill + Bottle), pin your address, pick a ${VERIFIED_STATION_INFO.deliveryWindows} window, and choose ${VERIFIED_STATION_INFO.paymentMethods}.`
      },
      {
        question: 'What products are available?',
        answer:
          'Purified Water, Mineral Water, and Alkaline Water in 5 Gallon, 1 Liter, 500 ml, and 350 ml sizes (Refill Only or Refill + Bottle), plus Ayala Commercial 5 Gallon refills for commercial accounts.'
      },
      {
        question: 'Do you offer delivery?',
        answer:
          'Yes. Choose direct delivery, Collect & Return for your tagged containers, counter drop-off for later delivery or pickup, or walk-in counter refills at Basement BM-05.'
      },
      {
        question: 'What areas do you serve?',
        answer: deliveryCoverageText
      },
      {
        question: 'What are your business hours?',
        answer: `${scheduleSummary.openLabel} · ${scheduleSummary.hoursLabel} (${scheduleSummary.closedLabel}). Delivery windows run ${VERIFIED_STATION_INFO.deliveryWindows}.`
      },
      {
        question: 'How can I contact AquaBest?',
        answer: `Call or text ${VERIFIED_STATION_INFO.phoneDisplay}, or visit ${VERIFIED_STATION_INFO.unitLocation}, 628 Quirino Highway cor. Maligaya Drive, Fairview, Quezon City 1118.`
      }
    ],
    [deliveryCoverageText, scheduleSummary]
  );

  const activeNavId = SLIDE_META[activeIndex]?.navId || 'home';
  const progressFraction = activeIndex / (SLIDE_META.length - 1);

  const navigateToNavItem = (navId) => {
    setMobileDrawerOpen(false);
    setTabletNavExpanded(false);
    if (navId === 'water-tips') {
      setSlide07Tab('tips');
    }
    const idx = NAV_TO_SLIDE_INDEX[navId] ?? 0;
    goToSlide(idx);
  };

  const navigateToIndex = (idx) => {
    setMobileDrawerOpen(false);
    setTabletNavExpanded(false);
    goToSlide(idx);
  };

  const directionsUrl = buildGoogleMapsDirectionsUrl({
    destination: { latitude: station.latitude, longitude: station.longitude },
    address: station.address || VERIFIED_STATION_INFO.fullAddress
  });

  const slideStateClass = (idx) => {
    if (activeIndex === idx) return 'is-active-slide';
    return idx < activeIndex ? 'is-past-slide' : 'is-future-slide';
  };

  return (
    <div
      className={
        'ab-slide-root' +
        (reducedMotion ? ' is-reduced-motion' : '') +
        (tabletNavExpanded ? ' is-tablet-nav-open' : '')
      }
      style={{ '--ab-slide-progress': progressFraction.toFixed(4) }}
    >
      {/* Tablet overlay backdrop when compact integrated rail is expanded */}
      {tabletNavExpanded && (
        <div
          className="ab-slide-backdrop"
          role="presentation"
          onClick={() => setTabletNavExpanded(false)}
        />
      )}

      {/* ====================================================================
          INTEGRATED DARK TRANSLUCENT LEFT NAVIGATION (INSIDE THE FULL-SCREEN SCENE)
          Full viewport height, dark gradient glass blending directly over the scene
          NO white sidebar, NO light-mode toggle.
         ==================================================================== */}
      <aside className="ab-int-nav" aria-label="Primary landing navigation">
        {/* TOP: AquaBest Logo + Station Branch */}
        <div className="ab-int-nav-top">
          <a
            href="#home"
            className="ab-int-brand"
            title="AquaBest — Milan Residenze Fairview · BM-05"
            onClick={(e) => {
              e.preventDefault();
              navigateToIndex(0);
            }}
          >
            <span className="ab-int-logo-wrap">
              <img src={LANDING_BRAND_LOGO} alt="AquaBest" className="ab-int-logo" />
            </span>
            <span className="ab-int-branch">Milan Residenze Fairview · BM-05</span>
          </a>

          <button
            type="button"
            className="ab-int-tablet-toggle"
            aria-label={tabletNavExpanded ? 'Collapse navigation' : 'Expand navigation'}
            aria-expanded={tabletNavExpanded}
            onClick={() => setTabletNavExpanded((prev) => !prev)}
          >
            {tabletNavExpanded ? (
              <FiChevronLeft size={16} aria-hidden="true" />
            ) : (
              <FiChevronRight size={16} aria-hidden="true" />
            )}
          </button>
        </div>

        {/* VERTICAL CENTER: 7 Navigation Links + Live Progress Rail */}
        <nav className="ab-int-nav-center" aria-label="Landing slides">
          <div className="ab-int-nav-group">
            <div className="ab-int-progress-rail" aria-hidden="true">
              <span className="ab-int-progress-fill" />
            </div>
            <ul>
              {LANDING_NAV_ITEMS.map((item) => {
                const Icon = NAV_ICONS[item.id] || FiDroplet;
                const isActive = activeNavId === item.id;
                return (
                  <li key={item.id}>
                    <a
                      href={`#${item.id}`}
                      title={item.label}
                      className={'ab-int-link' + (isActive ? ' is-active' : '')}
                      aria-current={isActive ? 'true' : undefined}
                      onClick={(e) => {
                        e.preventDefault();
                        navigateToNavItem(item.id);
                      }}
                    >
                      <span className="ab-int-link-icon" aria-hidden="true">
                        <Icon size={16} />
                      </span>
                      <span className="ab-int-link-label">{item.label}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        </nav>

        {/* BOTTOM: Anchored Verified Business Info */}
        <div className="ab-int-nav-foot">
          <span
            className="ab-int-foot-row"
            title={`${scheduleSummary.openLabel} · ${scheduleSummary.hoursLabel}`}
          >
            <FiClock size={13} aria-hidden="true" />
            <span className="ab-int-foot-text">
              <strong>{scheduleSummary.openLabel}</strong>
              <small className="tnum">{scheduleSummary.hoursLabel}</small>
            </span>
          </span>
          <a
            href={VERIFIED_STATION_INFO.phoneHref}
            className="ab-int-foot-row is-phone tnum"
            title={`Call ${VERIFIED_STATION_INFO.phoneDisplay}`}
          >
            <FiPhone size={13} aria-hidden="true" />
            <span className="ab-int-foot-text">{VERIFIED_STATION_INFO.phoneDisplay}</span>
          </a>
          <span className="ab-int-foot-row" title={VERIFIED_STATION_INFO.fullAddress}>
            <FiMapPin size={13} aria-hidden="true" />
            <span className="ab-int-foot-text">Fairview, Quezon City</span>
          </span>
        </div>
      </aside>

      {/* ====================================================================
          FLOATING DARK TRANSLUCENT TOP BAR (Overlaid inside scene — NO theme toggle!)
          Desktop: Tagline + Slide Counter + Sign In + Create Account
          Mobile: Hamburger + Logo + Sign In
         ==================================================================== */}
      <header className="ab-float-header">
        <div className="ab-float-mobile-left">
          <button
            type="button"
            className="ab-dark-icon-btn"
            aria-label="Open navigation menu"
            aria-expanded={mobileDrawerOpen}
            onClick={() => setMobileDrawerOpen(true)}
          >
            <FiMenu size={20} aria-hidden="true" />
          </button>
          <a
            href="#home"
            className="ab-mobile-brand"
            onClick={(e) => {
              e.preventDefault();
              navigateToIndex(0);
            }}
          >
            <span className="ab-int-logo-wrap is-sm">
              <img src={LANDING_BRAND_LOGO} alt="AquaBest" className="ab-int-logo is-sm" />
            </span>
          </a>
        </div>

        <span className="ab-float-tagline">
          <span className="ab-glow-dot" aria-hidden="true" />
          FROM EVERY DROP TO EVERY HOME
        </span>

        <div className="ab-float-actions">
          <button type="button" className="ab-slide-btn ghost sm" onClick={onSignIn}>
            <FiLogIn size={14} aria-hidden="true" />
            <span>Sign In</span>
          </button>
          <button type="button" className="ab-slide-btn aqua sm hide-xs" onClick={onSignUp}>
            <FiUserPlus size={14} aria-hidden="true" />
            <span>Create Account</span>
          </button>
        </div>
      </header>

      {/* ====================================================================
          DISCREET RIGHT-EDGE SECTION DOT INDICATOR (Desktop)
         ==================================================================== */}
      <nav className="ab-slide-dots" aria-label="Page sections">
        {SLIDE_META.map((s) => (
          <button
            key={s.id}
            type="button"
            className={'ab-slide-dot' + (activeIndex === s.index ? ' is-active' : '')}
            aria-label={`Go to ${s.label}`}
            aria-current={activeIndex === s.index ? 'step' : undefined}
            title={s.label}
            onClick={() => navigateToIndex(s.index)}
          />
        ))}
      </nav>

      {/* ====================================================================
          MOBILE DARK SLIDE-IN DRAWER (< 768px, NO Light Mode Toggle)
         ==================================================================== */}
      {mobileDrawerOpen && (
        <div
          className="ab-drawer-backdrop"
          role="presentation"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <nav
            ref={mobileDrawerRef}
            className="ab-dark-drawer"
            role="dialog"
            aria-modal="true"
            tabIndex={-1}
            aria-label="Mobile navigation menu"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ab-drawer-head">
              <div>
                <span className="ab-int-logo-wrap is-sm">
                  <img src={LANDING_BRAND_LOGO} alt="AquaBest" className="ab-int-logo is-sm" />
                </span>
                <span className="ab-int-branch">Milan Residenze Fairview · BM-05</span>
              </div>
              <button
                ref={mobileDrawerCloseRef}
                type="button"
                className="ab-dark-icon-btn"
                aria-label="Close navigation menu"
                onClick={() => setMobileDrawerOpen(false)}
              >
                <FiX size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="ab-drawer-center">
              <ul className="ab-drawer-links">
                {LANDING_NAV_ITEMS.map((item) => {
                  const Icon = NAV_ICONS[item.id] || FiDroplet;
                  const isActive = activeNavId === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={'ab-drawer-link' + (isActive ? ' is-active' : '')}
                        onClick={() => navigateToNavItem(item.id)}
                      >
                        <Icon size={18} aria-hidden="true" />
                        <span>{item.label}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="ab-drawer-foot">
              <div className="ab-drawer-meta">
                <span>
                  <FiClock size={13} aria-hidden="true" /> {scheduleSummary.openLabel} ·{' '}
                  {scheduleSummary.hoursLabel}
                </span>
                <a href={VERIFIED_STATION_INFO.phoneHref} className="tnum">
                  <FiPhone size={13} aria-hidden="true" /> {VERIFIED_STATION_INFO.phoneDisplay}
                </a>
              </div>
              <button
                type="button"
                className="ab-slide-btn aqua full"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  onSignUp();
                }}
              >
                <FiUserPlus size={16} aria-hidden="true" />
                <span>Create Account</span>
              </button>
              <button
                type="button"
                className="ab-slide-btn ghost full"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  onSignIn();
                }}
              >
                <FiLogIn size={16} aria-hidden="true" />
                <span>Sign In</span>
              </button>
            </div>
          </nav>
        </div>
      )}

      {/* ====================================================================
          FULL-SCREEN 9-SLIDE CINEMATIC DECK (100vw x 100svh, ONE SCROLL = ONE SLIDE)
         ==================================================================== */}
      <main className="ab-deck-viewport" ref={deckRef}>
        {/* ==================================================================
            SLIDE 01 — HOME / FROM EVERY DROP TO EVERY HOME (1.mp4)
           ================================================================== */}
        <section
          id="home"
          className={`ab-slide ab-slide-01 ${slideStateClass(0)}`}
          aria-labelledby="slide-01-heading"
        >
          <SceneVideoPlayer
            src={LANDING_SCENE_ASSETS.scene01.src}
            poster={LANDING_SCENE_ASSETS.scene01.poster}
            title={LANDING_SCENE_ASSETS.scene01.title}
            isActiveSlide={activeIndex === 0}
            shouldPreload
            reducedMotion={reducedMotion}
            objectPosition="72% center"
          />
          <div className="ab-slide-scrim scrim-01" aria-hidden="true" />
          <div className="ab-slide-rays" aria-hidden="true" />

          <div className="ab-slide-stage">
            <div className="ab-slide-body is-narrow">
              <span className="ab-kicker" data-stagger="1">
                <span className="dot" aria-hidden="true" />
                FROM EVERY DROP TO EVERY HOME
              </span>
              <h1 id="slide-01-heading" className="ab-display-h1" data-stagger="2">
                NOT ALL WATER JOURNEYS ARE THE SAME.
              </h1>
              <p className="ab-lead" data-stagger="3">
                Discover a better everyday water refill experience with AquaBest — clean station care, transparent
                pricing, and scheduled delivery right inside Milan Residenze Fairview.
              </p>
              <div className="ab-cta-row" data-stagger="4">
                <button
                  type="button"
                  className="ab-slide-btn light lg"
                  onClick={() => navigateToIndex(1)}
                >
                  <span>DISCOVER AQUABEST</span>
                  <FiArrowRight size={17} aria-hidden="true" />
                </button>
                <button type="button" className="ab-slide-btn ghost lg" onClick={onSignUp}>
                  <span>Create Account</span>
                </button>
              </div>
              <button
                type="button"
                className="ab-scroll-cue"
                data-stagger="5"
                onClick={() => navigateToIndex(1)}
              >
                <span>SCROLL TO BEGIN</span>
                <FiArrowDown size={15} aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>

        {/* ==================================================================
            SLIDE 02 — THE AQUABEST TRANSFORMATION (2.mp4)
           ================================================================== */}
        <section
          id="scene-02"
          className={`ab-slide ab-slide-02 ${slideStateClass(1)}`}
          aria-labelledby="slide-02-heading"
        >
          <SceneVideoPlayer
            src={LANDING_SCENE_ASSETS.scene02.src}
            poster={LANDING_SCENE_ASSETS.scene02.poster}
            title={LANDING_SCENE_ASSETS.scene02.title}
            isActiveSlide={activeIndex === 1}
            shouldPreload={activeIndex === 1 || activeIndex === 2}
            reducedMotion={reducedMotion}
            objectPosition="72% center"
          />
          <div className="ab-slide-scrim scrim-02" aria-hidden="true" />

          <div className="ab-slide-stage">
            <div className="ab-slide-body is-narrow">
              <span className="ab-kicker" data-stagger="1">
                <span className="dot" aria-hidden="true" />
                THE AQUABEST DIFFERENCE
              </span>
              <h2 id="slide-02-heading" className="ab-display-h1" data-stagger="2">
                A BETTER JOURNEY STARTS WITH AQUABEST.
              </h2>
              <p className="ab-lead" data-stagger="3">
                Discover a water refill experience designed around everyday convenience — from clean container
                sanitation to crisp, refreshing refills delivered straight to your unit.
              </p>
              <div className="ab-cta-row" data-stagger="4">
                <button
                  type="button"
                  className="ab-slide-btn light lg"
                  onClick={() => navigateToIndex(2)}
                >
                  <span>Meet Our Station</span>
                  <FiArrowRight size={17} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="ab-slide-btn ghost lg"
                  onClick={() => navigateToIndex(5)}
                >
                  <span>View Products</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* ==================================================================
            SLIDE 03 — ABOUT US (3.jpg)
            All 5 planned blocks: Who We Are, Our Story, Mission, Vision, Difference
           ================================================================== */}
        <section
          id="about-us"
          className={`ab-slide ab-slide-03 ${slideStateClass(2)}`}
          aria-labelledby="slide-03-heading"
        >
          <div className="ab-slide-bg" aria-hidden="true">
            <img
              src={LANDING_SCENE_ASSETS.scene03.src}
              alt={LANDING_SCENE_ASSETS.scene03.alt}
              width={LANDING_SCENE_ASSETS.scene03.width}
              height={LANDING_SCENE_ASSETS.scene03.height}
              loading="lazy"
              className="ab-slide-media"
              style={{ objectPosition: '76% center' }}
            />
          </div>
          <div className="ab-slide-scrim scrim-03" aria-hidden="true" />

          <div className="ab-slide-stage">
            <div className="ab-slide-body is-medium" data-internal-scroll="true">
              <span className="ab-kicker" data-stagger="1">
                <span className="dot" aria-hidden="true" />
                ABOUT US
              </span>
              <h2 id="slide-03-heading" className="ab-display-h2" data-stagger="2">
                MORE THAN JUST A WATER REFILL.
              </h2>
              <p className="ab-lead" data-stagger="3">
                Meet the people and daily standards behind AquaBest Milan Residenze Fairview.
              </p>

              <div className="ab-glass-grid" data-stagger="4">
                {ABOUT_US_CONTENT.map((block) => (
                  <article
                    key={block.key}
                    className={
                      'ab-glass-card' +
                      (block.isPlaceholder ? ' is-placeholder' : '') +
                      (block.key === 'what-makes-different' ? ' is-wide' : '')
                    }
                  >
                    <div className="ab-card-head">
                      <h3>{block.title}</h3>
                      {block.isPlaceholder && <span className="ab-edit-pill">Editable</span>}
                    </div>
                    <p>{block.body}</p>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ==================================================================
            SLIDE 04 — OUR WATER PROCESS (4.jpg)
            All 5 verified daily preparation, sanitation & dispatch steps
           ================================================================== */}
        <section
          id="water-process"
          className={`ab-slide ab-slide-04 ${slideStateClass(3)}`}
          aria-labelledby="slide-04-heading"
        >
          <div className="ab-slide-bg" aria-hidden="true">
            <img
              src={LANDING_SCENE_ASSETS.scene04.src}
              alt={LANDING_SCENE_ASSETS.scene04.alt}
              width={LANDING_SCENE_ASSETS.scene04.width}
              height={LANDING_SCENE_ASSETS.scene04.height}
              loading="lazy"
              className="ab-slide-media"
              style={{ objectPosition: '78% center' }}
            />
          </div>
          <div className="ab-slide-scrim scrim-04" aria-hidden="true" />

          <div className="ab-slide-stage">
            <div className="ab-slide-body is-medium" data-internal-scroll="true">
              <span className="ab-kicker" data-stagger="1">
                <span className="dot" aria-hidden="true" />
                OUR WATER PROCESS
              </span>
              <h2 id="slide-04-heading" className="ab-display-h2" data-stagger="2">
                CARE IN EVERY REFILL.
              </h2>
              <p className="ab-lead" data-stagger="3">
                Verified daily station workflow from container intake and sanitation to sealed handover.
              </p>

              <ol className="ab-timeline" data-stagger="4">
                {CONFIRMED_WATER_PROCESS_STEPS.map((item) => (
                  <li key={item.step} className="ab-timeline-step">
                    <span className="ab-step-node tnum">{item.step}</span>
                    <div>
                      <strong>{item.title}</strong>
                      <p>{item.summary}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* ==================================================================
            SLIDE 05 — OUR SERVICES (5.jpg)
            All verified services + How to Order + CTAs
           ================================================================== */}
        <section
          id="services"
          className={`ab-slide ab-slide-05 ${slideStateClass(4)}`}
          aria-labelledby="slide-05-heading"
        >
          <div className="ab-slide-bg" aria-hidden="true">
            <img
              src={LANDING_SCENE_ASSETS.scene05.src}
              alt={LANDING_SCENE_ASSETS.scene05.alt}
              width={LANDING_SCENE_ASSETS.scene05.width}
              height={LANDING_SCENE_ASSETS.scene05.height}
              loading="lazy"
              className="ab-slide-media"
              style={{ objectPosition: '76% center' }}
            />
          </div>
          <div className="ab-slide-scrim scrim-05" aria-hidden="true" />

          <div className="ab-slide-stage">
            <div className="ab-slide-body is-services" data-internal-scroll="true">
              <span className="ab-kicker" data-stagger="1">
                <span className="dot" aria-hidden="true" />
                OUR SERVICES
              </span>
              <h2 id="slide-05-heading" className="ab-display-h2" data-stagger="2">
                FROM OUR STATION TO YOUR HOME.
              </h2>
              <p className="ab-lead" data-stagger="3">
                Convenient water refilling, Collect &amp; Return, and scheduled doorstep delivery.
              </p>

              <div className="ab-glass-grid" data-stagger="4">
                <article className="ab-glass-card">
                  <h3>
                    <FiDroplet size={14} aria-hidden="true" /> Water Refilling
                  </h3>
                  <p>
                    Walk-in counter refills at Basement BM-05, counter drop-off, or Collect &amp; Return for tagged
                    containers.
                  </p>
                  <small>{scheduleSummary.openLabel} · Walk-in &amp; Online</small>
                </article>

                <article className="ab-glass-card">
                  <h3>
                    <FiTruck size={14} aria-hidden="true" /> Scheduled Delivery
                  </h3>
                  <p>
                    Doorstep delivery across Milan Residenze Fairview, Trees Residences, Ayala Fairview, and nearby
                    areas.
                  </p>
                  <small>
                    {deliveryConfig.delivery_fee_enabled
                      ? `Free within ${deliveryConfig.free_delivery_radius_km} km`
                      : 'Free delivery currently active'}
                  </small>
                </article>

                <article className={'ab-glass-card' + (!hasCommercialProducts ? ' is-wide' : '')}>
                  <h3>
                    <FiPackage size={14} aria-hidden="true" /> New Bottles &amp; Lent Gallons
                  </h3>
                  <p>
                    Order Refill + Bottle in 5 Gallon, 1 L, 500 ml, or 350 ml sizes, or returnable store-owned
                    gallons.
                  </p>
                  <small>Item-specific transparent pricing</small>
                </article>

                {hasCommercialProducts && (
                  <article className="ab-glass-card">
                    <h3>
                      <FiShield size={14} aria-hidden="true" /> Ayala Commercial &amp; Bulk
                    </h3>
                    <p>
                      Commercial 5-gallon refills for Ayala offices and clinics. Call the station for bulk orders.
                    </p>
                    <small>Hotline: {VERIFIED_STATION_INFO.phoneDisplay}</small>
                  </article>
                )}
              </div>

              <div className="ab-howto-bar" data-stagger="5">
                <strong>How to Order:</strong>
                <span>1. Sign In / Sign Up</span>
                <span>2. Pick Water &amp; Size</span>
                <span>3. Pin Address &amp; Window</span>
              </div>

              <div className="ab-cta-row" data-stagger="5">
                <button type="button" className="ab-slide-btn light lg" onClick={onSignUp}>
                  <span>ORDER YOUR REFILL</span>
                  <FiArrowRight size={17} aria-hidden="true" />
                </button>
                <button type="button" className="ab-slide-btn ghost lg" onClick={onSignIn}>
                  <span>Sign In to Reorder</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* ==================================================================
            SLIDE 06 — OUR PRODUCTS (6.jpg)
            Full-bleed bottle showcase + live-synced catalog inside bounded dark shelf
           ================================================================== */}
        <section
          id="products"
          className={`ab-slide ab-slide-06 ${slideStateClass(5)}`}
          aria-labelledby="slide-06-heading"
        >
          <div className="ab-slide-bg" aria-hidden="true">
            <img
              src={LANDING_SCENE_ASSETS.scene06.src}
              alt={LANDING_SCENE_ASSETS.scene06.alt}
              width={LANDING_SCENE_ASSETS.scene06.width}
              height={LANDING_SCENE_ASSETS.scene06.height}
              loading="lazy"
              className="ab-slide-media"
              style={{ objectPosition: '88% center' }}
            />
          </div>
          <div className="ab-slide-scrim scrim-06" aria-hidden="true" />

          <div className="ab-slide-stage">
            <div className="ab-slide-body is-products">
              <span className="ab-kicker" data-stagger="1">
                <span className="dot" aria-hidden="true" />
                OUR PRODUCTS
              </span>
              <h2 id="slide-06-heading" className="ab-display-h2" data-stagger="2">
                YOUR EVERYDAY WATER ESSENTIALS.
              </h2>
              <p className="ab-lead" data-stagger="3">
                Live pricing synced from AquaBest Milan Residenze Fairview — filter by water type or scroll the
                catalog below.
              </p>

              <div
                className="ab-filter-row"
                role="group"
                aria-label="Filter products by water type"
                data-stagger="4"
              >
                {productFilterOptions.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    className={'ab-filter-pill' + (productFilter === opt ? ' is-active' : '')}
                    aria-pressed={productFilter === opt}
                    onClick={() => setProductFilter(opt)}
                  >
                    {opt === 'All' ? 'All Products' : opt.replace(/\s+Water$/i, '')}
                  </button>
                ))}
              </div>

              <div className="ab-products-scroll-shelf" data-internal-scroll="true" data-stagger="5">
                <div className="ab-products-grid">
                  {visibleProducts.map((item) => {
                    const refillPrice = Number(item.refillPrice ?? item.price ?? 0);
                    const withBottlePrice = Number(item.purchasePrice ?? refillPrice);
                    const bottlePrice =
                      item.bottlePrice != null && Number.isFinite(Number(item.bottlePrice))
                        ? Number(item.bottlePrice)
                        : computeDefaultBottlePrice(withBottlePrice, refillPrice);
                    const sizeLabel = inferSizeLabel(item.name, item.containerType || item.shape, item.sizeLabel);
                    const waterLabel = inferWaterType(item.name, item.waterType);
                    return (
                      <article className="ab-product-card" key={item.id}>
                        <div className="ab-product-top">
                          <ProductVisualBadge product={item} size={48} />
                          <div className="ab-product-head">
                            <span className="ab-avail-pill">{item.availability || 'Walk-in & Online'}</span>
                            <h3>{item.name}</h3>
                            <small>
                              {waterLabel} · {sizeLabel}
                            </small>
                          </div>
                        </div>

                        <div className="ab-product-prices">
                          <div>
                            <span>Refill</span>
                            <strong className="tnum">{formatPeso(refillPrice)}</strong>
                          </div>
                          <div>
                            <span>+ Bottle</span>
                            <strong className="tnum">{formatPeso(withBottlePrice)}</strong>
                          </div>
                          <div>
                            <span>Bottle</span>
                            <strong className="tnum">{formatPeso(bottlePrice)}</strong>
                          </div>
                        </div>

                        <button type="button" className="ab-slide-btn aqua sm full" onClick={onSignUp}>
                          <span>Order Now</span>
                          <FiArrowRight size={14} aria-hidden="true" />
                        </button>
                      </article>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ==================================================================
            SLIDE 07 — EVERYDAY MOMENTS / WATER TIPS & FAQ (7.jpg)
            Permanent dark AquaBest theme + tabbed Everyday Life / 6 Tips / 6 FAQs
           ================================================================== */}
        <section
          id="water-tips"
          className={`ab-slide ab-slide-07 ${slideStateClass(6)}`}
          aria-labelledby="slide-07-heading"
        >
          <div className="ab-slide-bg" aria-hidden="true">
            <img
              src={LANDING_SCENE_ASSETS.scene07.src}
              alt={LANDING_SCENE_ASSETS.scene07.alt}
              width={LANDING_SCENE_ASSETS.scene07.width}
              height={LANDING_SCENE_ASSETS.scene07.height}
              loading="lazy"
              className="ab-slide-media"
              style={{ objectPosition: '90% center' }}
            />
          </div>
          <div className="ab-slide-scrim scrim-07" aria-hidden="true" />

          <div className="ab-slide-stage">
            <div className="ab-slide-body is-medium">
              <span className="ab-kicker" data-stagger="1">
                <span className="dot" aria-hidden="true" />
                EVERYDAY MOMENTS &amp; WATER TIPS
              </span>
              <h2 id="slide-07-heading" className="ab-display-h2" data-stagger="2">
                A PART OF YOUR EVERYDAY LIFE.
              </h2>
              <p className="ab-lead" data-stagger="3">
                Making everyday water needs simple and convenient — plus practical container care tips and answers.
              </p>

              <div className="ab-seg-tabs" role="tablist" aria-label="Everyday Moments and Water Tips" data-stagger="4">
                <button
                  type="button"
                  role="tab"
                  aria-selected={slide07Tab === 'everyday'}
                  className={'ab-seg-tab' + (slide07Tab === 'everyday' ? ' is-active' : '')}
                  onClick={() => setSlide07Tab('everyday')}
                >
                  <FiHeart size={14} aria-hidden="true" />
                  <span>Everyday Life</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={slide07Tab === 'tips'}
                  className={'ab-seg-tab' + (slide07Tab === 'tips' ? ' is-active' : '')}
                  onClick={() => setSlide07Tab('tips')}
                >
                  <FiInfo size={14} aria-hidden="true" />
                  <span>Water Tips (6)</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={slide07Tab === 'faq'}
                  className={'ab-seg-tab' + (slide07Tab === 'faq' ? ' is-active' : '')}
                  onClick={() => setSlide07Tab('faq')}
                >
                  <FiHelpCircle size={14} aria-hidden="true" />
                  <span>FAQ (6)</span>
                </button>
              </div>

              <div className="ab-slide07-panel" data-internal-scroll="true" data-stagger="5">
                {slide07Tab === 'everyday' && (
                  <div className="ab-everyday-stack">
                    <div className="ab-everyday-item">
                      <FiHeart size={17} aria-hidden="true" />
                      <div>
                        <strong>Family Convenience</strong>
                        <span>Fast reordering with saved tower/unit addresses and preferred delivery windows.</span>
                      </div>
                    </div>
                    <div className="ab-everyday-item">
                      <FiClock size={17} aria-hidden="true" />
                      <div>
                        <strong>Everyday Water Needs</strong>
                        <span>5-gallon containers for home dispensers plus handy 1 L, 500 ml, and 350 ml bottles.</span>
                      </div>
                    </div>
                    <div className="ab-everyday-item">
                      <FiCheckCircle size={17} aria-hidden="true" />
                      <div>
                        <strong>Dependable Local Station</strong>
                        <span>Clear order tracking, digital receipts, and direct station support inside your building.</span>
                      </div>
                    </div>
                  </div>
                )}

                {slide07Tab === 'tips' && (
                  <div className="ab-glass-grid">
                    {FACTUAL_WATER_TIPS.map((tip) => (
                      <article className="ab-glass-card" key={tip.code}>
                        <small className="tnum">{tip.code}</small>
                        <h3>{tip.title}</h3>
                        <p>{tip.body}</p>
                      </article>
                    ))}
                  </div>
                )}

                {slide07Tab === 'faq' && (
                  <div className="ab-faq-stack">
                    {faqItems.map((faq, idx) => {
                      const isOpen = openFaqIdx === idx;
                      const panelId = `ab-slide-faq-${idx}`;
                      return (
                        <article
                          key={faq.question}
                          className={'ab-faq-item' + (isOpen ? ' is-open' : '')}
                        >
                          <button
                            type="button"
                            className="ab-faq-trigger"
                            aria-expanded={isOpen}
                            aria-controls={panelId}
                            onClick={() => setOpenFaqIdx(isOpen ? -1 : idx)}
                          >
                            <span>{faq.question}</span>
                            {isOpen ? (
                              <FiChevronUp size={16} aria-hidden="true" />
                            ) : (
                              <FiChevronDown size={16} aria-hidden="true" />
                            )}
                          </button>
                          {isOpen && (
                            <div id={panelId} className="ab-faq-body">
                              <p>{faq.answer}</p>
                            </div>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ==================================================================
            SLIDE 08 — CONTACT & LOCATION (SEAMLESS CROSSFADE + INTERACTIVE TOGGLE CARDS)
            Zero vertical split seam; smooth toggle between 8.1 Exterior & 8.2 BM-05 Storefront
           ================================================================== */}
        <section
          id="contact-location"
          className={`ab-slide ab-slide-08 ${slideStateClass(7)}`}
          aria-labelledby="slide-08-heading"
        >
          {/* Seamless Full-Screen Crossfade Background (No harsh center split line!) */}
          <div className="ab-loc-crossfade-bg" aria-hidden="true">
            <div className={'ab-loc-bg-layer' + (scene08View === 'exterior' ? ' is-current' : '')}>
              <img
                src={LANDING_SCENE_ASSETS.scene08Exterior.src}
                alt={LANDING_SCENE_ASSETS.scene08Exterior.alt}
                width={LANDING_SCENE_ASSETS.scene08Exterior.width}
                height={LANDING_SCENE_ASSETS.scene08Exterior.height}
                loading="lazy"
                className="ab-slide-media"
                style={{ objectPosition: '76% center' }}
              />
            </div>
            <div className={'ab-loc-bg-layer' + (scene08View === 'interior' ? ' is-current' : '')}>
              <img
                src={LANDING_SCENE_ASSETS.scene08Interior.src}
                alt={LANDING_SCENE_ASSETS.scene08Interior.alt}
                width={LANDING_SCENE_ASSETS.scene08Interior.width}
                height={LANDING_SCENE_ASSETS.scene08Interior.height}
                loading="lazy"
                className="ab-slide-media"
                style={{ objectPosition: '88% center' }}
              />
            </div>
          </div>

          <div className="ab-slide-scrim scrim-08" aria-hidden="true" />

          <div className="ab-slide-stage">
            <div className="ab-slide-body is-location" data-internal-scroll="true">
              <span className="ab-kicker" data-stagger="1">
                <span className="dot" aria-hidden="true" />
                CONTACT &amp; LOCATION
              </span>
              <h2 id="slide-08-heading" className="ab-display-h2" data-stagger="2">
                WE&apos;RE CLOSER THAN YOU THINK.
              </h2>

              {/* Interactive Location View Tabs */}
              <div className="ab-seg-tabs" role="tablist" aria-label="Station location photos" data-stagger="3">
                <button
                  type="button"
                  role="tab"
                  aria-selected={scene08View === 'exterior'}
                  className={'ab-seg-tab' + (scene08View === 'exterior' ? ' is-active' : '')}
                  onClick={() => setScene08View('exterior')}
                >
                  <FiHome size={14} aria-hidden="true" />
                  <span>Milan Residenze Exterior</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scene08View === 'interior'}
                  className={'ab-seg-tab' + (scene08View === 'interior' ? ' is-active' : '')}
                  onClick={() => setScene08View('interior')}
                >
                  <FiMapPin size={14} aria-hidden="true" />
                  <span>Basement BM-05 Storefront</span>
                </button>
              </div>

              {/* Well-Spaced Dual Preview Switcher Cards (Zero text over images) */}
              <div className="ab-loc-view-cards" data-stagger="4">
                <button
                  type="button"
                  className={'ab-loc-thumb-card' + (scene08View === 'exterior' ? ' is-active' : '')}
                  onClick={() => setScene08View('exterior')}
                  aria-pressed={scene08View === 'exterior'}
                >
                  <span className="ab-loc-thumb-frame">
                    <img
                      src={LANDING_SCENE_ASSETS.scene08Exterior.src}
                      alt={LANDING_SCENE_ASSETS.scene08Exterior.alt}
                      width={LANDING_SCENE_ASSETS.scene08Exterior.width}
                      height={LANDING_SCENE_ASSETS.scene08Exterior.height}
                      loading="lazy"
                    />
                  </span>
                  <span className="ab-loc-thumb-caption">
                    <span>Milan Residenze Exterior</span>
                  </span>
                </button>

                <button
                  type="button"
                  className={'ab-loc-thumb-card' + (scene08View === 'interior' ? ' is-active' : '')}
                  onClick={() => setScene08View('interior')}
                  aria-pressed={scene08View === 'interior'}
                >
                  <span className="ab-loc-thumb-frame">
                    <img
                      src={LANDING_SCENE_ASSETS.scene08Interior.src}
                      alt={LANDING_SCENE_ASSETS.scene08Interior.alt}
                      width={LANDING_SCENE_ASSETS.scene08Interior.width}
                      height={LANDING_SCENE_ASSETS.scene08Interior.height}
                      loading="lazy"
                    />
                  </span>
                  <span className="ab-loc-thumb-caption">
                    <span>Basement BM-05 Storefront</span>
                  </span>
                </button>
              </div>

              {/* Verified Station Info Panel */}
              <div className="ab-loc-info-panel" data-stagger="4">
                <p className="ab-loc-address">{VERIFIED_STATION_INFO.fullAddress}</p>
                <div className="ab-loc-meta-row">
                  <span className="ab-loc-inline-meta">
                    <FiClock size={14} aria-hidden="true" />
                    <span className="tnum">
                      {scheduleSummary.openLabel} · {scheduleSummary.hoursLabel} ({scheduleSummary.closedLabel})
                    </span>
                  </span>
                </div>
                <p className="ab-loc-coverage">{deliveryCoverageText}</p>
                <p className="ab-loc-social">
                  {VERIFIED_STATION_INFO.facebookUrl ? (
                    <a
                      href={VERIFIED_STATION_INFO.facebookUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ab-cyan-link"
                    >
                      Facebook Page <FiExternalLink size={12} aria-hidden="true" />
                    </a>
                  ) : (
                    <span>Facebook: {VERIFIED_STATION_INFO.facebookPlaceholderLabel}</span>
                  )}
                </p>
              </div>

              <div className="ab-loc-actions" data-stagger="5">
                <a href={VERIFIED_STATION_INFO.phoneHref} className="ab-slide-btn ghost">
                  <FiPhone size={15} aria-hidden="true" />
                  <span className="tnum">{VERIFIED_STATION_INFO.phoneDisplay}</span>
                </a>
                <button type="button" className="ab-slide-btn ghost" onClick={() => setMapModalOpen(true)}>
                  <FiMap size={15} aria-hidden="true" />
                  <span>Station Map</span>
                </button>
                <a
                  href={directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ab-slide-btn light"
                >
                  <FiMapPin size={15} aria-hidden="true" />
                  <span>Open Directions</span>
                  <FiExternalLink size={14} aria-hidden="true" />
                </a>
              </div>
            </div>
          </div>
        </section>

        {/* ==================================================================
            SLIDE 09 — FINAL AQUABEST BRAND REVEAL (9.jpg)
            Full-screen brand finale + integrated dark footer bar inside Slide 09
           ================================================================== */}
        <section
          id="brand-reveal"
          className={`ab-slide ab-slide-09 ${slideStateClass(8)}`}
          aria-labelledby="slide-09-heading"
        >
          <div className="ab-slide-bg" aria-hidden="true">
            <img
              src={LANDING_SCENE_ASSETS.scene09.src}
              alt={LANDING_SCENE_ASSETS.scene09.alt}
              width={LANDING_SCENE_ASSETS.scene09.width}
              height={LANDING_SCENE_ASSETS.scene09.height}
              loading="lazy"
              className="ab-slide-media"
              style={{ objectPosition: '94% center' }}
            />
          </div>
          <div className="ab-slide-scrim scrim-09" aria-hidden="true" />

          <div className="ab-slide-stage is-finale">
            <div className="ab-slide-body is-compact">
              <div className="ab-finale-logo-pill" data-stagger="1">
                <img src={LANDING_BRAND_LOGO} alt="AquaBest" className="ab-finale-logo" />
              </div>
              <span className="ab-kicker" data-stagger="2">
                <span className="dot" aria-hidden="true" />
                FROM EVERY DROP TO EVERY HOME
              </span>
              <h2 id="slide-09-heading" className="ab-display-h1" data-stagger="3">
                FRESH WATER. MADE SIMPLE.
              </h2>
              <p className="ab-lead" data-stagger="4">
                Make AquaBest part of your everyday routine. Sign in or create an account to order refills or new
                bottles directly from AquaBest Milan Residenze Fairview.
              </p>
              <div className="ab-cta-row" data-stagger="5">
                <button type="button" className="ab-slide-btn light lg" onClick={onSignUp}>
                  <span>ORDER YOUR REFILL</span>
                  <FiArrowRight size={17} aria-hidden="true" />
                </button>
                <button type="button" className="ab-slide-btn aqua lg" onClick={onSignIn}>
                  <FiLogIn size={16} aria-hidden="true" />
                  <span>Sign In</span>
                </button>
                <button type="button" className="ab-slide-btn ghost lg" onClick={() => navigateToIndex(7)}>
                  <span>Contact Us</span>
                </button>
              </div>
            </div>
          </div>

          {/* Integrated Dark Footer Bar inside Slide 09 (Zero extra strip below Slide 09) */}
          <footer className="ab-slide-09-footer">
            <span>
              © {CURRENT_YEAR} {VERIFIED_STATION_INFO.brandName} · Milan Residenze Fairview
            </span>
            <div className="ab-slide-09-links">
              <a href={`${import.meta.env.BASE_URL}?view=business`}>Staff &amp; Management Portal</a>
              <button type="button" onClick={() => setLegalModal('privacy')}>
                Privacy Policy
              </button>
              <button type="button" onClick={() => setLegalModal('terms')}>
                Terms &amp; Conditions
              </button>
              <button
                type="button"
                className="ab-top-jump"
                onClick={() => navigateToIndex(0)}
                aria-label="Back to Home"
              >
                <FiArrowUp size={13} aria-hidden="true" />
                <span>Top</span>
              </button>
            </div>
          </footer>
        </section>
      </main>

      {/* ====================================================================
          INTERACTIVE STATION MAP MODAL (Dark Theme, preserves 100svh slides)
         ==================================================================== */}
      {mapModalOpen && (
        <div
          className="ab-modal-backdrop"
          role="presentation"
          onClick={() => setMapModalOpen(false)}
        >
          <div
            ref={mapModalRef}
            className="ab-dark-modal is-wide"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ab-map-modal-title"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ab-modal-head">
              <h3 id="ab-map-modal-title">AquaBest Station Map — Milan Residenze Fairview</h3>
              <button
                ref={mapModalCloseRef}
                type="button"
                className="ab-dark-icon-btn"
                aria-label="Close map dialog"
                onClick={() => setMapModalOpen(false)}
              >
                <FiX size={18} aria-hidden="true" />
              </button>
            </div>
            <StationMapPreview station={station} />
          </div>
        </div>
      )}

      {/* ====================================================================
          PRIVACY POLICY / TERMS MODAL (Dark AquaBest Theme)
         ==================================================================== */}
      {legalModal && (
        <div
          className="ab-modal-backdrop"
          role="presentation"
          onClick={() => setLegalModal(null)}
        >
          <div
            ref={legalModalRef}
            className="ab-dark-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ab-legal-modal-title"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ab-modal-head">
              <h3 id="ab-legal-modal-title">
                {legalModal === 'privacy' ? 'Privacy Policy' : 'Terms and Conditions'}
              </h3>
              <button
                ref={legalModalCloseRef}
                type="button"
                className="ab-dark-icon-btn"
                aria-label="Close dialog"
                onClick={() => setLegalModal(null)}
              >
                <FiX size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="ab-modal-body">
              {legalModal === 'privacy' ? (
                <>
                  <p>
                    AquaBest Water Refilling Station (Milan Residenze Fairview) collects only the contact details,
                    delivery address, map pin coordinates, and gallon label information you provide to process and
                    deliver your water orders and generate digital receipts.
                  </p>
                  <p>
                    Customer account details are used strictly for order fulfillment, delivery coordination, and
                    station customer support. For inquiries, contact {VERIFIED_STATION_INFO.phoneDisplay}.
                  </p>
                </>
              ) : (
                <>
                  <p>
                    Orders placed through the AquaBest Milan Residenze Fairview customer portal are fulfilled during
                    station operating hours ({scheduleSummary.openLabel} · {scheduleSummary.hoursLabel}).
                  </p>
                  <p>
                    Product pricing reflects the live station catalog at checkout. Delivery fees follow the active
                    station distance policy, and orders may be self-cancelled online before pickup or refilling
                    begins.
                  </p>
                </>
              )}
            </div>
            <div className="ab-modal-foot">
              <button type="button" className="ab-slide-btn aqua" onClick={() => setLegalModal(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
