import { useEffect, useMemo, useRef, useState } from 'react';
import { formatUserFacingSupabaseError } from '../services/supabaseClient.js';
import { FiPlus, FiEdit2, FiCheck, FiX, FiTrash2, FiRefreshCw, FiRotateCcw } from 'react-icons/fi';
import ProductVisualBadge from '../components/ProductVisualBadge.jsx';
import AdminCustomRefillCard from '../components/AdminCustomRefillCard.jsx';
import {
  CONTAINER_SIZE_OPTIONS,
  GALLON_SIZE_INCREMENT,
  GALLON_SIZE_MAX,
  GALLON_SIZE_MIN,
  WATER_TYPE_OPTIONS,
  computeDefaultBottlePrice,
  formatGallonSizeLabel,
  inferSizeLabel,
  inferWaterType,
  parseGallonSizeNumber
} from '../data/officialProductCatalog.js';
import {
  fetchLiveProducts,
  getCachedProducts,
  saveAdminProduct,
  subscribeProductCatalog,
  toggleAdminProductActive
} from '../services/productCatalogService.js';

const formatPeso = (val) =>
  `₱${Number(val || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const emptyForm = () => ({
  id: '',
  name: 'Purified Water — 5 Gallon',
  waterType: 'Purified Water',
  sizeLabel: '5 Gallon',
  containerType: '5 Gallon',
  category: 'Water Refill',
  description: '',
  price: '50',
  purchasePrice: '260',
  bottlePrice: '210',
  bottlePriceAuto: true,
  active: true,
  image: '',
  availability: 'Walk-in & Online'
});

const FILTER_TABS = ['All', ...WATER_TYPE_OPTIONS, 'Commercial'];

export default function ProductCatalog({ onEvent }) {
  const [products, setProducts] = useState(() => getCachedProducts({ activeOnly: false }));
  const [waterFilter, setWaterFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [imageFile, setImageFile] = useState(null);
  const input = useRef(null);

  useEffect(() => {
    let active = true;
    fetchLiveProducts({ activeOnly: false })
      .then((rows) => {
        if (active && Array.isArray(rows)) setProducts(rows);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    const unsub = subscribeProductCatalog(
      (rows) => {
        if (active && Array.isArray(rows)) setProducts(rows);
      },
      { activeOnly: false }
    );
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const refreshCatalog = async () => {
    setLoading(true);
    setError('');
    try {
      const rows = await fetchLiveProducts({ activeOnly: false });
      setProducts(rows);
    } catch (err) {
      setError(formatUserFacingSupabaseError(err, 'product-catalog-refresh'));
    } finally {
      setLoading(false);
    }
  };

  const set = (key, value) => {
    setError('');
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if ((key === 'waterType' || key === 'sizeLabel') && !editing) {
        const prevDefaultName = `${prev.waterType} — ${prev.sizeLabel}`;
        if (!prev.name.trim() || prev.name.trim() === prevDefaultName) {
          next.name = `${next.waterType} — ${next.sizeLabel}`;
        }
      }
      if (key === 'sizeLabel') {
        if (!prev.containerType.trim() || prev.containerType === prev.sizeLabel) {
          next.containerType = value;
        }
      }
      if ((key === 'price' || key === 'purchasePrice') && prev.bottlePriceAuto) {
        const refillNum = Number(key === 'price' ? value : prev.price);
        const withBottleNum = Number(key === 'purchasePrice' ? value : prev.purchasePrice);
        if (Number.isFinite(refillNum) && Number.isFinite(withBottleNum)) {
          next.bottlePrice = String(computeDefaultBottlePrice(withBottleNum, refillNum));
        }
      }
      return next;
    });
  };

  const start = (p = null) => {
    setError('');
    setImageFile(null);
    setEditing(p?.id || null);
    if (p) {
      const waterType = inferWaterType(p.name, p.waterType);
      const sizeLabel = inferSizeLabel(p.name, p.containerType || p.shape, p.sizeLabel);
      const refill = Number(p.price ?? p.refillPrice ?? 0);
      const withBottle = Number(p.purchasePrice ?? refill);
      const expectedAutoBottle = computeDefaultBottlePrice(withBottle, refill);
      const actualBottle =
        p.bottlePrice != null && Number.isFinite(Number(p.bottlePrice))
          ? Number(p.bottlePrice)
          : expectedAutoBottle;
      setForm({
        id: p.id,
        name: p.name || `${waterType} — ${sizeLabel}`,
        waterType,
        sizeLabel,
        containerType: p.containerType || p.shape || sizeLabel,
        category: p.category || 'Water Refill',
        description: p.description || '',
        price: String(refill),
        purchasePrice: String(withBottle),
        bottlePrice: String(actualBottle),
        bottlePriceAuto: Math.abs(actualBottle - expectedAutoBottle) < 0.001,
        active: p.active !== false,
        image: p.image || '',
        availability: p.availability || 'Walk-in & Online'
      });
    } else {
      setForm(emptyForm());
    }
    setOpen(true);
  };

  const handleImageSelect = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      const msg = 'Use JPG, PNG, or WebP under 2 MB.';
      setError(msg);
      onEvent?.(msg);
      return;
    }
    setImageFile(file);
    const reader = new FileReader();
    reader.onload = () => set('image', String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const save = async () => {
    if (saving) return;
    const refillAmount = Number(form.price);
    const withBottleAmount = form.purchasePrice === '' ? refillAmount : Number(form.purchasePrice);
    const bottleAmount =
      form.bottlePrice === ''
        ? computeDefaultBottlePrice(withBottleAmount, refillAmount)
        : Number(form.bottlePrice);

    if (!form.name.trim() || form.price === '' || !Number.isFinite(refillAmount) || refillAmount < 0) {
      const msg = 'Enter a product name and a valid non-negative Refill Only price.';
      setError(msg);
      onEvent?.(msg);
      return;
    }
    if (!Number.isFinite(withBottleAmount) || withBottleAmount < 0) {
      const msg = 'Refill with Bottle price must be a valid non-negative number.';
      setError(msg);
      onEvent?.(msg);
      return;
    }
    if (!Number.isFinite(bottleAmount) || bottleAmount < 0) {
      const msg = 'Container / Bottle-Only price must be a valid non-negative number.';
      setError(msg);
      onEvent?.(msg);
      return;
    }

    setSaving(true);
    setError('');
    try {
      const { product: saved, products: nextList } = await saveAdminProduct(
        {
          id: editing || form.id || undefined,
          name: form.name.trim(),
          waterType: form.waterType,
          sizeLabel: form.sizeLabel,
          containerType: form.containerType.trim() || form.sizeLabel,
          category: form.category,
          description: form.description,
          price: refillAmount,
          purchasePrice: withBottleAmount,
          bottlePrice: bottleAmount,
          active: form.active,
          image: form.image,
          availability: form.availability
        },
        { imageFile }
      );
      setProducts(nextList);
      onEvent?.(`${editing ? 'Updated' : 'Added'} product: ${saved.name} (Refill ${formatPeso(saved.price)} · With Bottle ${formatPeso(saved.purchasePrice)} · Bottle ${formatPeso(saved.bottlePrice)})`, {
        category: 'Products',
        action: editing ? 'product_updated' : 'product_created',
        entityType: 'product',
        entityId: saved.id
      });
      setOpen(false);
      setEditing(null);
      setImageFile(null);
    } catch (err) {
      const msg = err?.message || 'Could not save product changes to the backend.';
      setError(msg);
      onEvent?.(msg);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (p) => {
    if (togglingId) return;
    setTogglingId(p.id);
    setError('');
    try {
      const { active: nextActive, products: nextList } = await toggleAdminProductActive(p);
      setProducts(nextList);
      onEvent?.(`${nextActive ? 'Activated' : 'Deactivated'} product: ${p.name}`, {
        category: 'Products',
        action: nextActive ? 'product_activated' : 'product_deactivated',
        entityType: 'product',
        entityId: p.id
      });
    } catch (err) {
      const msg = err?.message || 'Could not update product active status.';
      setError(msg);
      onEvent?.(msg);
    } finally {
      setTogglingId('');
    }
  };

  const visibleProducts = useMemo(() => {
    if (waterFilter === 'All') return products;
    if (waterFilter === 'Commercial') return products.filter((p) => p.category === 'Commercial Refill' || p.id === 'ayala_commercial5');
    return products.filter((p) => inferWaterType(p.name, p.waterType) === waterFilter && p.category !== 'Commercial Refill');
  }, [products, waterFilter]);

  const autoBottlePreview = computeDefaultBottlePrice(form.purchasePrice, form.price);

  return (
    <>
      <div className="mgmt-heading">
        <div className="overline">Live Station Catalog · Milan Residenze, Fairview</div>
        <h1>Products &amp; Services</h1>
        <p>Manage AquaBest water types, container sizes, and item-dependent Refill Only, Refill with Bottle, and Bottle-Only prices. Changes sync live to Customer Ordering and POS.</p>
      </div>
      <div className="owner-actions" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="mgmt-sub">
          {loading ? 'Syncing catalog…' : `${products.filter((p) => p.active).length} active · ${products.length} products`}
        </span>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="mgmt-btn secondary" disabled={loading} onClick={refreshCatalog}>
            <FiRefreshCw /> Refresh
          </button>
          <button type="button" className="mgmt-btn" onClick={() => start()}><FiPlus /> Add Product</button>
        </div>
      </div>

      <div className="ab-history-filter-bar" role="group" aria-label="Filter catalog by water type" style={{ marginBottom: 14 }}>
        {FILTER_TABS.map((tab) => {
          const count =
            tab === 'All'
              ? products.length
              : tab === 'Commercial'
                ? products.filter((p) => p.category === 'Commercial Refill' || p.id === 'ayala_commercial5').length
                : products.filter((p) => inferWaterType(p.name, p.waterType) === tab && p.category !== 'Commercial Refill').length;
          return (
            <button
              key={tab}
              type="button"
              className={'ab-history-chip' + (waterFilter === tab ? ' is-active' : '')}
              onClick={() => setWaterFilter(tab)}
            >
              {tab} <span className="tnum">({count})</span>
            </button>
          );
        })}
      </div>

      {error && <div className="mgmt-notice" role="alert" style={{ marginBottom: 12 }}>{error}</div>}

      {open && (
        <div className="mgmt-card owner-form">
          <div className="mgmt-section-title">
            <h2>{editing ? 'Edit Product' : 'New Product'}</h2>
            <button type="button" className="mgmt-link" disabled={saving} onClick={() => setOpen(false)}><FiX /> Close</button>
          </div>
          <div className="owner-product-upload">
            <ProductVisualBadge
              product={{
                name: form.name,
                waterType: form.waterType,
                sizeLabel: form.sizeLabel,
                containerType: form.containerType,
                image: form.image
              }}
              size={84}
            />
            <div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="mgmt-btn secondary" disabled={saving} onClick={() => input.current?.click()}>
                  {form.image ? 'Change Photo' : 'Upload Photo (Optional)'}
                </button>
                {form.image && (
                  <button
                    type="button"
                    className="mgmt-btn secondary"
                    disabled={saving}
                    onClick={() => {
                      setImageFile(null);
                      set('image', '');
                    }}
                  >
                    <FiTrash2 /> Remove Photo
                  </button>
                )}
              </div>
              <p className="mgmt-sub">Optional · JPG, PNG, WebP under 2 MB. Items without a photo use a clean water-type &amp; size badge.</p>
              <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImageSelect} style={{ display: 'none' }} />
            </div>
          </div>

          <div className="mgmt-formgrid">
            <div className="mgmt-field">
              <label htmlFor="prod-water-type">Water Type</label>
              <select id="prod-water-type" value={form.waterType} onChange={(e) => set('waterType', e.target.value)}>
                {WATER_TYPE_OPTIONS.map((wt) => (
                  <option key={wt} value={wt}>{wt}</option>
                ))}
              </select>
            </div>
            <div className="mgmt-field">
              <label htmlFor="prod-size-label">Container / Gallon Size</label>
              <select
                id="prod-size-label"
                value={CONTAINER_SIZE_OPTIONS.includes(form.sizeLabel) ? form.sizeLabel : '__custom_gallon__'}
                onChange={(e) => {
                  const chosen = e.target.value;
                  if (chosen === '__custom_gallon__') {
                    const currentGal = parseGallonSizeNumber(form.sizeLabel) ?? 5;
                    set('sizeLabel', formatGallonSizeLabel(currentGal));
                  } else {
                    set('sizeLabel', chosen);
                  }
                }}
              >
                {CONTAINER_SIZE_OPTIONS.map((sz) => (
                  <option key={sz} value={sz}>{sz}</option>
                ))}
                <option value="__custom_gallon__">Custom Gallon Size (Configurable Increment)</option>
              </select>
              {parseGallonSizeNumber(form.sizeLabel) != null && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                  <button
                    type="button"
                    className="ab-table-btn"
                    aria-label="Decrease gallon size"
                    onClick={() => {
                      const cur = parseGallonSizeNumber(form.sizeLabel) ?? 5;
                      const next = Math.max(GALLON_SIZE_MIN, Number((cur - GALLON_SIZE_INCREMENT).toFixed(2)));
                      set('sizeLabel', formatGallonSizeLabel(next));
                    }}
                  >
                    −{GALLON_SIZE_INCREMENT} gal
                  </button>
                  <input
                    type="number"
                    min={GALLON_SIZE_MIN}
                    max={GALLON_SIZE_MAX}
                    step={GALLON_SIZE_INCREMENT}
                    aria-label="Gallon size value"
                    value={parseGallonSizeNumber(form.sizeLabel) ?? 5}
                    onChange={(e) => {
                      const nextNum = Number(e.target.value);
                      if (Number.isFinite(nextNum) && nextNum >= GALLON_SIZE_MIN && nextNum <= GALLON_SIZE_MAX) {
                        set('sizeLabel', formatGallonSizeLabel(nextNum));
                      }
                    }}
                    style={{ width: 84, textAlign: 'center', fontWeight: 700 }}
                  />
                  <button
                    type="button"
                    className="ab-table-btn"
                    aria-label="Increase gallon size"
                    onClick={() => {
                      const cur = parseGallonSizeNumber(form.sizeLabel) ?? 5;
                      const next = Math.min(GALLON_SIZE_MAX, Number((cur + GALLON_SIZE_INCREMENT).toFixed(2)));
                      set('sizeLabel', formatGallonSizeLabel(next));
                    }}
                  >
                    +{GALLON_SIZE_INCREMENT} gal
                  </button>
                  <small className="mgmt-sub">({form.sizeLabel})</small>
                </div>
              )}
            </div>
            <div className="mgmt-field">
              <label htmlFor="prod-name">Display Product Name</label>
              <input
                id="prod-name"
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
                placeholder="e.g., Purified Water — 5 Gallon"
              />
            </div>
            <div className="mgmt-field">
              <label htmlFor="prod-container">Container / Bottle Details</label>
              <input
                id="prod-container"
                value={form.containerType}
                onChange={(e) => set('containerType', e.target.value)}
                placeholder="e.g., 5 Gallon, 1 Liter, 500 ml, 350 ml"
              />
            </div>

            <div className="mgmt-field">
              <label htmlFor="prod-refill-price">Refill Only Price (₱)</label>
              <input
                id="prod-refill-price"
                type="number"
                min="0"
                step="0.50"
                value={form.price}
                onChange={(e) => set('price', e.target.value)}
                placeholder="e.g., 50.00"
              />
            </div>
            <div className="mgmt-field">
              <label htmlFor="prod-with-bottle-price">Refill with Bottle / New Bottle + Water (₱)</label>
              <input
                id="prod-with-bottle-price"
                type="number"
                min="0"
                step="0.50"
                value={form.purchasePrice}
                onChange={(e) => set('purchasePrice', e.target.value)}
                placeholder="e.g., 260.00"
              />
            </div>
            <div className="mgmt-field">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <label htmlFor="prod-bottle-only-price" style={{ margin: 0 }}>Container / Bottle-Only Price (₱)</label>
                {!form.bottlePriceAuto && (
                  <button
                    type="button"
                    className="mgmt-link"
                    style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        bottlePriceAuto: true,
                        bottlePrice: String(computeDefaultBottlePrice(prev.purchasePrice, prev.price))
                      }))
                    }
                  >
                    <FiRotateCcw size={11} /> Auto ({formatPeso(autoBottlePreview)})
                  </button>
                )}
              </div>
              <input
                id="prod-bottle-only-price"
                type="number"
                min="0"
                step="0.50"
                value={form.bottlePrice}
                onChange={(e) => {
                  setError('');
                  setForm((prev) => ({ ...prev, bottlePrice: e.target.value, bottlePriceAuto: false }));
                }}
                placeholder="Auto: Refill+Bottle − Refill Only"
              />
              <small className="mgmt-sub">
                {form.bottlePriceAuto
                  ? `Auto-calculated: ${formatPeso(form.purchasePrice)} − ${formatPeso(form.price)} = ${formatPeso(autoBottlePreview)}`
                  : 'Custom bottle price override active (item-specific).'}
              </small>
            </div>

            <div className="mgmt-field">
              <label htmlFor="prod-category">Category</label>
              <select id="prod-category" value={form.category} onChange={(e) => set('category', e.target.value)}>
                <option>Water Refill</option>
                <option>Commercial Refill</option>
                <option>Container</option>
                <option>Bundle</option>
              </select>
            </div>
            <div className="mgmt-field">
              <label htmlFor="prod-availability">Available Through</label>
              <select id="prod-availability" value={form.availability} onChange={(e) => set('availability', e.target.value)}>
                <option>Walk-in &amp; Online</option>
                <option>Ayala Commercial Accounts</option>
                <option>Walk-in Only</option>
                <option>Online Only</option>
              </select>
            </div>
            <div className="mgmt-field">
              <label htmlFor="prod-active">Catalog Status</label>
              <select id="prod-active" value={form.active ? 'active' : 'inactive'} onChange={(e) => set('active', e.target.value === 'active')}>
                <option value="active">Active (Visible in Customer &amp; POS)</option>
                <option value="inactive">Inactive (Hidden from ordering)</option>
              </select>
            </div>
            <div className="mgmt-field owner-span">
              <label htmlFor="prod-desc">Description</label>
              <textarea id="prod-desc" value={form.description} onChange={(e) => set('description', e.target.value)} rows="2" placeholder="Description shown in product catalog" />
            </div>
          </div>

          <div className="owner-actions">
            <button type="button" className="mgmt-btn" disabled={saving} onClick={save}>
              <FiCheck /> {saving ? 'Saving…' : 'Save Product'}
            </button>
            <button type="button" className="mgmt-btn secondary" disabled={saving} onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}

      <AdminCustomRefillCard onSaved={(msg) => onEvent?.(msg)} />

      <div className="owner-product-list">
        {visibleProducts.map((p) => {
          const waterType = inferWaterType(p.name, p.waterType);
          const sizeLabel = inferSizeLabel(p.name, p.containerType || p.shape, p.sizeLabel);
          const bottlePrice =
            p.bottlePrice != null && Number.isFinite(Number(p.bottlePrice))
              ? Number(p.bottlePrice)
              : computeDefaultBottlePrice(p.purchasePrice, p.price);
          return (
            <article className="mgmt-card owner-product" key={p.id}>
              <ProductVisualBadge product={p} size={68} />
              <div className="owner-product-info">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong>{p.name}</strong>
                  <span className={'owner-state ' + (p.active ? 'active' : '')}>{p.active ? 'Active' : 'Inactive'}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span className="ab-activity-pill is-loyal">{waterType}</span>
                  <span className="gallon-tag">{sizeLabel}</span>
                  <span className="mgmt-sub">{p.category} · {p.availability}</span>
                </div>
                {p.description && <p className="mgmt-sub" style={{ marginTop: 2 }}>{p.description}</p>}
                <div
                  className="owner-product-pricing"
                  style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', marginTop: 4, fontSize: 12.5 }}
                >
                  <span className="tnum"><strong>Refill Only:</strong> {formatPeso(p.price)}</span>
                  <span className="tnum"><strong>Refill + Bottle:</strong> {formatPeso(p.purchasePrice)}</span>
                  <span className="tnum mgmt-sub" style={{ fontSize: 12.5 }}>
                    <strong>Bottle Price:</strong> {formatPeso(bottlePrice)}
                  </span>
                </div>
              </div>
              <div className="owner-product-actions">
                <button type="button" className="mgmt-btn secondary" onClick={() => start(p)}>
                  <FiEdit2 /> Edit
                </button>
                <button
                  type="button"
                  className="mgmt-btn secondary"
                  disabled={togglingId === p.id}
                  onClick={() => toggle(p)}
                >
                  {togglingId === p.id ? 'Updating…' : p.active ? 'Deactivate' : 'Activate'}
                </button>
              </div>
            </article>
          );
        })}
        {!visibleProducts.length && (
          <div className="mgmt-card">
            <p className="mgmt-sub" style={{ margin: 0 }}>No products in this filter.</p>
          </div>
        )}
      </div>
    </>
  );
}
