import { FiArrowRight, FiCheckCircle, FiMinus, FiPlus, FiTruck, FiHome } from 'react-icons/fi';
import {
  BOTTLE_OWNERSHIP_CHOICES,
  bottleOptions,
  serviceOptions,
  countBottles,
  formatCustomerMoney,
  isDelivery
} from './orderData.js';
import { getDynamicUnitPrice } from '../../services/productCatalogService.js';

export default function OrderWaterStep1({ draft, updateDraft, onNext, products = null }) {
  const catalog = Array.isArray(products) && products.length ? products : bottleOptions;
  const arrangement = draft.ownership === 'sold' ? 'purchase' : draft.ownership === 'lent' ? 'returnable' : 'refill';
  const total = countBottles(draft.quantities);
  const pickedItems = catalog.filter((item) => (draft.quantities[item.id] || 0) > 0);
  const totalAmount = pickedItems.reduce(
    (sum, item) => sum + (Number(draft.quantities[item.id]) || 0) * getDynamicUnitPrice(item.id, draft.ownership, arrangement, catalog),
    0
  );
  const isPurchase = draft.ownership === 'sold';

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
    updateDraft({ ownership, arrangement: nextArrangement, service: nextService });
  };

  const availableServices = serviceOptions[draft.ownership] || serviceOptions.own;

  return (
    <section className="order-screen" aria-labelledby="order-water-title">
      <div className="order-page-heading">
        <span className="order-step-pill">Step 1 of 3</span>
        <h1 id="order-water-title">Order Water</h1>
        <p>Verified Milan Residenze pricing: Purified ₱45, Alkaline ₱65, Ayala Commercial ₱45.</p>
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
      </div>

      <div className="order-panel">
        <h2>2. Select water type &amp; quantities</h2>
        <p className="panel-hint">
          {isPurchase
            ? 'New container + water rates applied (₱180 Purified / ₱200 Alkaline).'
            : draft.ownership === 'lent'
              ? 'Store-owned lent container rates applied (refill price; container logged for return).'
              : 'Standard refill rates applied for your own clean containers.'}
        </p>
        <div className="bottle-rows">
          {catalog.map((item) => {
            const qty = draft.quantities[item.id] || 0;
            const unitPrice = getDynamicUnitPrice(item.id, draft.ownership, arrangement, catalog);
            const lineTotal = qty * unitPrice;
            const imgSrc = item.displayImage || item.image;
            return (
              <div className={'bottle-row ' + (qty > 0 ? 'is-picked' : '')} key={item.id}>
                <img src={imgSrc} alt={`${item.name} ${item.shape || item.containerType || ''}`} className="bottle-thumbnail" />
                <div className="bottle-info">
                  <strong>{item.name}</strong>
                  <small>{item.containerType || item.shape}</small>
                  {item.description && <small className="panel-hint">{item.description}</small>}
                  <span className="bottle-price-line">
                    <span className="bottle-unit-price tabular-money">
                      {formatCustomerMoney(unitPrice)} / {isPurchase ? 'new bottle + water' : 'refill'}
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
      </div>

      <div className="order-mini-summary">
        <div className="order-mini-head">
          <strong>Order summary</strong>
          <span className="tabular-money">{total} container{total === 1 ? '' : 's'}</span>
        </div>
        {pickedItems.map((item) => {
          const qty = draft.quantities[item.id];
          const unitPrice = getDynamicUnitPrice(item.id, draft.ownership, arrangement, catalog);
          const lineTotal = qty * unitPrice;
          return (
            <p key={item.id}>
              <span>{item.name} · {item.containerType || item.shape} ({formatCustomerMoney(unitPrice)} × {qty})</span>
              <b className="tabular-money">{formatCustomerMoney(lineTotal)}</b>
            </p>
          );
        })}
        {total > 0 ? (
          <div className="order-mini-total">
            <span>Subtotal</span>
            <strong className="tabular-money">{formatCustomerMoney(totalAmount)}</strong>
          </div>
        ) : (
          <p>Select at least one 5-gallon water product to continue.</p>
        )}
      </div>

      <button type="button" disabled={total === 0} className="btn order-primary" onClick={onNext}>
        Continue to Order Details <FiArrowRight />
      </button>
    </section>
  );
}
