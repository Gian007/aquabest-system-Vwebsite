import { useMemo, useState } from 'react';
import { FiArrowRight, FiBookmark, FiCheckCircle, FiMinus, FiPlus, FiTruck, FiHome } from 'react-icons/fi';
import ProductVisualBadge from '../../components/ProductVisualBadge.jsx';
import {
  BOTTLE_OWNERSHIP_CHOICES,
  bottleOptions,
  serviceOptions,
  countBottles,
  formatCustomerMoney,
  isDelivery
} from './orderData.js';
import {
  WATER_TYPE_OPTIONS,
  computeDefaultBottlePrice,
  inferSizeLabel,
  inferWaterType
} from '../../data/officialProductCatalog.js';
import { deduplicateCatalogProducts, getDynamicUnitPrice } from '../../services/productCatalogService.js';
import CustomRefillSelectorCard from '../../components/CustomRefillSelectorCard.jsx';
import { describeCustomRefillItem } from '../../services/customRefillService.js';
import '../../components/orderMetaBadges.css';

export default function OrderWaterStep1({ draft, updateDraft, onSaveDraft, onNext, products = null }) {
  const [waterFilter, setWaterFilter] = useState('All');
  const catalog = useMemo(
    () => deduplicateCatalogProducts(Array.isArray(products) ? products : bottleOptions),
    [products]
  );
  const arrangement = draft.ownership === 'sold' ? 'purchase' : draft.ownership === 'lent' ? 'returnable' : 'refill';
  const customRefills = draft.ownership === 'own' && Array.isArray(draft.customRefills) ? draft.customRefills : [];
  const customQty = customRefills.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const customSubtotal = Math.round(customRefills.reduce((sum, item) => sum + (Number(item.lineTotal) || 0) * 100, 0)) / 100;
  const total = countBottles(draft.quantities) + customQty;
  const pickedItems = catalog.filter((item) => (draft.quantities[item.id] || 0) > 0);
  const totalAmount =
    pickedItems.reduce(
      (sum, item) => sum + (Number(draft.quantities[item.id]) || 0) * getDynamicUnitPrice(item.id, draft.ownership, arrangement, catalog),
      0
    ) + customSubtotal;
  const hasSelectedItems = pickedItems.length > 0 || customRefills.length > 0;
  const isPurchase = draft.ownership === 'sold';

  const qtyByWaterType = useMemo(() => {
    const counts = {};
    WATER_TYPE_OPTIONS.forEach((wt) => {
      counts[wt] = 0;
    });
    catalog.forEach((item) => {
      const q = Number(draft.quantities[item.id]) || 0;
      if (q > 0) {
        const wt = inferWaterType(item.name, item.waterType);
        counts[wt] = (counts[wt] || 0) + q;
      }
    });
    return counts;
  }, [catalog, draft.quantities]);

  const visibleCatalog = useMemo(() => {
    if (waterFilter === 'All') return catalog;
    return catalog.filter((item) => inferWaterType(item.name, item.waterType) === waterFilter);
  }, [catalog, waterFilter]);

  const otherTypePicked =
    waterFilter === 'All'
      ? []
      : pickedItems.filter((item) => inferWaterType(item.name, item.waterType) !== waterFilter);

  const setQuantity = (id, amount) => {
    updateDraft({
      quantities: {
        ...draft.quantities,
        [id]: Math.max(0, Math.min(99, (draft.quantities[id] || 0) + amount))
      }
    });
  };

  const chooseOwnership = (ownership) => {
    const nextArrangement = ownership === 'sold' ? 'purchase' : ownership === 'lent' ? 'returnable' : 'refill';
    const nextService = ownership === 'own' ? 'pickup-return' : 'delivery';
    updateDraft({
      ownership,
      arrangement: nextArrangement,
      service: nextService,
      // Switching away from Own Bottle immediately clears custom-size refill selections
      ...(ownership !== 'own' ? { customRefills: [] } : {})
    });
  };

  const availableServices = serviceOptions[draft.ownership] || serviceOptions.own;

  return (
    <section className="order-screen" aria-labelledby="order-water-title">
      <div className="order-page-heading">
        <span className="order-step-pill">Step 1 of 3</span>
        <h1 id="order-water-title">Order Water</h1>
        <p>Official AquaBest catalog: Purified, Mineral &amp; Alkaline Water across 5 Gallon, 1 Liter, 500 ml, and 350 ml sizes.</p>
      </div>

      <div className="order-panel">
        <h2>1. Container ownership</h2>
        <div className="ownership-grid ownership-grid-3">
          {BOTTLE_OWNERSHIP_CHOICES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={'choice-card ' + (draft.ownership === item.id ? 'is-selected' : '')}
              aria-pressed={draft.ownership === item.id}
              onClick={() => chooseOwnership(item.id)}
            >
              <span className="choice-check">{draft.ownership === item.id && <FiCheckCircle />}</span>
              <strong>{item.shortLabel}</strong>
              <small>{item.detail}</small>
            </button>
          ))}
        </div>

        <CustomRefillSelectorCard
          ownership={draft.ownership}
          items={customRefills}
          idPrefix="customer-custom-refill"
          onChange={(nextCustom) => updateDraft({ customRefills: nextCustom })}
        />
      </div>

      <div className="order-panel">
        <h2>2. Select water type, size &amp; quantities</h2>
        <p className="panel-hint">
          {isPurchase
            ? 'Refill with Bottle (New Bottle + Water) rates applied per selected item and container size.'
            : draft.ownership === 'lent'
              ? 'Store-owned lent container rates applied (Refill Only price; container logged for return).'
              : 'Refill Only rates applied for your own clean containers.'}
        </p>

        <div className="ab-history-filter-bar" role="group" aria-label="Select water type" style={{ marginBottom: 12 }}>
          {['All', ...WATER_TYPE_OPTIONS].map((wt) => {
            const shortLabel = wt === 'All' ? 'All' : wt.replace(/\s+Water$/i, '');
            const typeQty = wt === 'All' ? total : (qtyByWaterType[wt] || 0);
            return (
              <button
                key={wt}
                type="button"
                className={'ab-history-chip' + (waterFilter === wt ? ' is-active' : '')}
                aria-pressed={waterFilter === wt}
                onClick={() => setWaterFilter(wt)}
              >
                <span>{shortLabel}</span>
                {typeQty > 0 && (
                  <strong className="tnum" style={{ marginLeft: 6, fontSize: 11, opacity: 0.92 }}>
                    ({typeQty})
                  </strong>
                )}
              </button>
            );
          })}
        </div>

        {otherTypePicked.length > 0 && (
          <p className="panel-hint" style={{ marginTop: -4, marginBottom: 10 }}>
            Also in your order:{' '}
            <strong>
              {otherTypePicked.map((item) => `${draft.quantities[item.id]}× ${item.name}`).join(' · ')}
            </strong>
          </p>
        )}

        <div className="bottle-rows">
          {!catalog.length && (
            <p className="panel-hint" role="status">
              No active products are available right now. Refresh the page or contact the station administrator.
            </p>
          )}
          {visibleCatalog.map((item) => {
            const qty = draft.quantities[item.id] || 0;
            const unitPrice = getDynamicUnitPrice(item.id, draft.ownership, arrangement, catalog);
            const refillPrice = getDynamicUnitPrice(item.id, 'own', 'refill', catalog);
            const withBottlePrice = getDynamicUnitPrice(item.id, 'sold', 'purchase', catalog);
            const bottlePrice =
              item.bottlePrice != null && Number.isFinite(Number(item.bottlePrice))
                ? Number(item.bottlePrice)
                : computeDefaultBottlePrice(withBottlePrice, refillPrice);
            const lineTotal = qty * unitPrice;
            const sizeLabel = inferSizeLabel(item.name, item.containerType || item.shape, item.sizeLabel);
            const waterLabel = inferWaterType(item.name, item.waterType);
            return (
              <div className={'bottle-row ' + (qty > 0 ? 'is-picked' : '')} key={item.id}>
                <ProductVisualBadge product={item} size={58} />
                <div className="bottle-info">
                  <strong>
                    {sizeLabel}{' '}
                    <span style={{ fontWeight: 600, fontSize: 12, opacity: 0.72 }}>· {waterLabel}</span>
                  </strong>
                  <small>
                    Refill {formatCustomerMoney(refillPrice)} · With Bottle {formatCustomerMoney(withBottlePrice)} (Bottle: {formatCustomerMoney(bottlePrice)})
                  </small>
                  <span className="bottle-price-line">
                    <span className="bottle-unit-price tabular-money">
                      {formatCustomerMoney(unitPrice)} / {isPurchase ? 'refill + bottle' : 'refill'}
                    </span>
                    {qty > 0 && (
                      <span className="bottle-line-subtotal tabular-money">
                        {formatCustomerMoney(unitPrice)} × {qty} = <strong>{formatCustomerMoney(lineTotal)}</strong>
                      </span>
                    )}
                  </span>
                </div>
                <div className="bottle-qty">
                  <button type="button" aria-label={`Remove one ${item.name}`} disabled={!qty} onClick={() => setQuantity(item.id, -1)}>
                    <FiMinus />
                  </button>
                  <output aria-label={`Quantity for ${item.name}`} className="tabular-money">{qty}</output>
                  <button type="button" aria-label={`Add one ${item.name}`} disabled={qty >= 99} onClick={() => setQuantity(item.id, 1)}>
                    <FiPlus />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <CustomRefillSelectorCard
          ownership={draft.ownership}
          items={customRefills}
          idPrefix="customer-custom-refill"
          onChange={(nextCustom) => updateDraft({ customRefills: nextCustom })}
        />
      </div>

      <div className="order-panel">
        <h2>3. Delivery or station pickup</h2>
        <div className="service-choices">
          {availableServices.map((item) => (
            <button
              key={item.id}
              type="button"
              className={'service-choice ' + (draft.service === item.id ? 'is-selected' : '')}
              aria-pressed={draft.service === item.id}
              onClick={() => updateDraft({ service: item.id, deliveryFee: isDelivery(item.id) ? (draft.deliveryFee || 0) : 0 })}
            >
              {isDelivery(item.id) ? <FiTruck size={22} /> : <FiHome size={22} />}
              <span>
                <strong>{item.name}</strong>
                <small>{item.detail}</small>
              </span>
              <span className="radio-indicator" />
            </button>
          ))}
        </div>

        <CustomRefillSelectorCard
          ownership={draft.ownership}
          items={customRefills}
          idPrefix="customer-custom-refill"
          onChange={(nextCustom) => updateDraft({ customRefills: nextCustom })}
        />
      </div>

      <div className="order-mini-summary">
        <div className="order-mini-head">
          <strong>Order summary</strong>
          <span className="tabular-money">{total} item{total === 1 ? '' : 's'}</span>
        </div>
        {pickedItems.map((item) => {
          const qty = draft.quantities[item.id];
          const unitPrice = getDynamicUnitPrice(item.id, draft.ownership, arrangement, catalog);
          const lineTotal = qty * unitPrice;
          return (
            <p key={item.id}>
              <span>{item.name} ({formatCustomerMoney(unitPrice)} × {qty})</span>
              <b className="tabular-money">{formatCustomerMoney(lineTotal)}</b>
            </p>
          );
        })}
        {customRefills.map((item, idx) => {
          const desc = describeCustomRefillItem(item);
          return (
            <p key={`${item.sizeId}-${item.customCapacityLiters}-${idx}`}>
              <span>{desc.compactSummary}</span>
              <b className="tabular-money">{formatCustomerMoney(item.lineTotal)}</b>
            </p>
          );
        })}
        {total > 0 ? (
          <div className="order-mini-total">
            <span>Subtotal</span>
            <strong className="tabular-money">{formatCustomerMoney(totalAmount)}</strong>
          </div>
        ) : (
          <p>Select at least one water product to continue.</p>
        )}
      </div>

      <div className="order-actions" style={{ gridTemplateColumns: onSaveDraft ? 'auto minmax(0, 1fr)' : '1fr' }}>
        {onSaveDraft && (
          <button
            type="button"
            className="ab-save-draft-btn"
            disabled={total === 0 || !hasSelectedItems}
            onClick={onSaveDraft}
          >
            <FiBookmark size={15} aria-hidden="true" /> Save Draft
          </button>
        )}
        <button type="button" disabled={total === 0 || !hasSelectedItems} className="btn order-primary" onClick={onNext}>
          Continue to Order Details <FiArrowRight />
        </button>
      </div>
    </section>
  );
}
