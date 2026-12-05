import { useEffect, useRef, useState } from 'react';
import { FiPlus, FiEdit2, FiPackage, FiImage, FiCheck, FiX, FiTrash2, FiRefreshCw } from 'react-icons/fi';
import { formatMoney } from '../data/managerDemo.js';
import {
  fetchLiveProducts,
  getCachedProducts,
  saveAdminProduct,
  subscribeProductCatalog,
  toggleAdminProductActive
} from '../services/productCatalogService.js';

const empty = {
  id: '',
  name: '',
  containerType: '5-Gallon Container',
  category: 'Water Refill',
  description: '',
  price: '',
  purchasePrice: '',
  active: true,
  image: '',
  availability: 'Walk-in & Online'
};

export default function ProductCatalog({ onEvent }) {
  const [products, setProducts] = useState(() => getCachedProducts({ activeOnly: false }));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(empty);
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
      setError(err?.message || 'Could not refresh products from backend.');
    } finally {
      setLoading(false);
    }
  };

  const set = (key, value) => {
    setError('');
    setForm((f) => ({ ...f, [key]: value }));
  };

  const start = (p = null) => {
    setError('');
    setImageFile(null);
    setEditing(p?.id || null);
    setForm(
      p
        ? {
            id: p.id,
            name: p.name || '',
            containerType: p.containerType || p.shape || '5-Gallon Container',
            category: p.category || 'Water Refill',
            description: p.description || '',
            price: p.price ?? '',
            purchasePrice: p.purchasePrice ?? '',
            active: p.active !== false,
            image: p.image || '',
            availability: p.availability || 'Walk-in & Online'
          }
        : empty
    );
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
    const amount = Number(form.price);
    const purchase = form.purchasePrice === '' ? 0 : Number(form.purchasePrice);
    if (!form.name.trim() || form.price === '' || !Number.isFinite(amount) || amount < 0) {
      const msg = 'Product needs a name and valid non-negative refill price.';
      setError(msg);
      onEvent?.(msg);
      return;
    }
    if (!Number.isFinite(purchase) || purchase < 0) {
      const msg = 'New bottle + water price must be a valid non-negative number.';
      setError(msg);
      onEvent?.(msg);
      return;
    }

    setSaving(true);
    setError('');
    try {
      const { product: saved, products: nextList } = await saveAdminProduct(
        {
          ...form,
          id: editing || form.id || undefined,
          name: form.name.trim(),
          containerType: form.containerType.trim() || '5-Gallon Container',
          price: amount,
          purchasePrice: purchase
        },
        { imageFile }
      );
      setProducts(nextList);
      onEvent?.(`${editing ? 'Updated' : 'Added'} product: ${saved.name}`, {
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

  return (
    <>
      <div className="mgmt-heading">
        <div className="overline">Live Station Catalog · Milan Residenze, Fairview</div>
        <h1>Products &amp; Services</h1>
        <p>Updates saved here sync directly to Customer Ordering and POS (photo, name, water/container details, pricing, and active status).</p>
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

      {error && <div className="mgmt-notice" role="alert" style={{ marginBottom: 12 }}>{error}</div>}

      {open && (
        <div className="mgmt-card owner-form">
          <div className="mgmt-section-title">
            <h2>{editing ? 'Edit Product' : 'New Product'}</h2>
            <button type="button" className="mgmt-link" disabled={saving} onClick={() => setOpen(false)}><FiX /> Close</button>
          </div>
          <div className="owner-product-upload">
            <div className="owner-product-image">
              {form.image ? <img src={form.image} alt="Product preview" /> : <FiImage size={25} />}
            </div>
            <div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="mgmt-btn secondary" disabled={saving} onClick={() => input.current?.click()}>
                  {form.image ? 'Change Photo' : 'Upload Photo'}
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
              <p className="mgmt-sub">JPG, PNG, WebP · Max 2 MB · Uploads to Supabase Storage</p>
              <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" onChange={handleImageSelect} style={{ display: 'none' }} />
            </div>
          </div>
          <div className="mgmt-formgrid">
            <div className="mgmt-field">
              <label>Product Name / Water Type</label>
              <input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g., Purified 5 Gal (Round)" />
            </div>
            <div className="mgmt-field">
              <label>Container / Bottle Details</label>
              <input value={form.containerType} onChange={(e) => set('containerType', e.target.value)} placeholder="e.g., Round Container, Slim Container" />
            </div>
            <div className="mgmt-field">
              <label>Category</label>
              <select value={form.category} onChange={(e) => set('category', e.target.value)}>
                <option>Water Refill</option>
                <option>Commercial Refill</option>
                <option>Container</option>
                <option>Bundle</option>
              </select>
            </div>
            <div className="mgmt-field">
              <label>Available Through</label>
              <select value={form.availability} onChange={(e) => set('availability', e.target.value)}>
                <option>Walk-in &amp; Online</option>
                <option>Ayala Commercial Accounts</option>
                <option>Walk-in Only</option>
                <option>Online Only</option>
              </select>
            </div>
            <div className="mgmt-field">
              <label>Refill Price (₱)</label>
              <input type="number" min="0" step="1" value={form.price} onChange={(e) => set('price', e.target.value)} />
            </div>
            <div className="mgmt-field">
              <label>New Bottle + Water Price (₱)</label>
              <input type="number" min="0" step="1" value={form.purchasePrice} onChange={(e) => set('purchasePrice', e.target.value)} placeholder="e.g., 180 or 200" />
            </div>
            <div className="mgmt-field">
              <label>Catalog Status</label>
              <select value={form.active ? 'active' : 'inactive'} onChange={(e) => set('active', e.target.value === 'active')}>
                <option value="active">Active (Visible in Customer &amp; POS)</option>
                <option value="inactive">Inactive (Hidden from ordering)</option>
              </select>
            </div>
            <div className="mgmt-field owner-span">
              <label>Description</label>
              <textarea value={form.description} onChange={(e) => set('description', e.target.value)} rows="3" placeholder="Description shown in product catalog" />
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

      <div className="owner-product-list">
        {products.map((p) => (
          <article className="mgmt-card owner-product" key={p.id}>
            <div className="owner-product-image">
              {p.displayImage || p.image ? (
                <img src={p.displayImage || p.image} alt={p.name} />
              ) : (
                <FiPackage size={25} />
              )}
            </div>
            <div className="owner-product-info">
              <strong>{p.name}</strong>
              <p className="mgmt-sub">
                {p.containerType || p.shape} · {p.category} · {p.availability}
              </p>
              {p.description && <p className="mgmt-sub" style={{ marginTop: 2 }}>{p.description}</p>}
              <div className="owner-product-pricing">
                <strong className="tnum">Refill: {formatMoney(p.price)}</strong>
                {Number.isFinite(p.purchasePrice) && (
                  <span className="mgmt-sub tnum"> · New Bottle + Water: {formatMoney(p.purchasePrice)}</span>
                )}
              </div>
              <span className={'owner-state ' + (p.active ? 'active' : '')}>{p.active ? 'Active' : 'Inactive'}</span>
            </div>
            <div className="owner-product-actions">
              <button type="button" className="mgmt-btn secondary" onClick={() => start(p)}><FiEdit2 /> Edit</button>
              <button
                type="button"
                className="mgmt-btn secondary"
                disabled={togglingId === p.id}
                onClick={() => toggle(p)}
              >
                {togglingId === p.id ? 'Saving…' : p.active ? 'Deactivate' : 'Activate'}
              </button>
            </div>
          </article>
        ))}
      </div>
      <div className="mgmt-notice">
        Free delivery inside Milan Residenze &amp; immediate Fairview vicinity. Optional delivery fee may be entered at POS or checkout for distant subdivisions. Existing sales records always preserve their original billed unit prices.
      </div>
    </>
  );
}
