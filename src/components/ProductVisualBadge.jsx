import { useState } from 'react';
import { inferSizeLabel, inferWaterType } from '../data/officialProductCatalog.js';

const WATER_PALETTES = {
  'Purified Water': {
    bg: 'linear-gradient(145deg, #1b3f8c 0%, #2468b8 55%, #2aa9c5 100%)',
    short: 'PURIFIED'
  },
  'Mineral Water': {
    bg: 'linear-gradient(145deg, #0d695b 0%, #0f8a74 55%, #19b8a3 100%)',
    short: 'MINERAL'
  },
  'Alkaline Water': {
    bg: 'linear-gradient(145deg, #3730a3 0%, #3b4fd4 55%, #2589e6 100%)',
    short: 'ALKALINE'
  }
};

const SHORT_SIZE = {
  '5 Gallon': '5 GAL',
  '1 Liter': '1 L',
  '500 ml': '500 ML',
  '350 ml': '350 ML'
};

export default function ProductVisualBadge({
  product = {},
  size = 64,
  className = ''
}) {
  const imageSrc = String(product.image || product.displayImage || '').trim();
  const [failedSrc, setFailedSrc] = useState('');
  const showImage = Boolean(imageSrc && failedSrc !== imageSrc);

  const waterType = inferWaterType(product.name || product.label || '', product.waterType || '');
  const sizeLabel = inferSizeLabel(
    product.name || product.label || '',
    product.containerType || product.shape || '',
    product.sizeLabel || ''
  );
  const palette = WATER_PALETTES[waterType] || WATER_PALETTES['Purified Water'];
  const sizeTag = SHORT_SIZE[sizeLabel] || sizeLabel.toUpperCase();
  const isGallon = sizeLabel === '5 Gallon';

  if (showImage) {
    return (
      <div
        className={`ab-product-visual ${className}`.trim()}
        style={{
          width: size,
          height: size,
          borderRadius: 12,
          overflow: 'hidden',
          flexShrink: 0,
          background: '#eef4fd',
          display: 'grid',
          placeItems: 'center'
        }}
      >
        <img
          src={imageSrc}
          alt={product.name || `${waterType} ${sizeLabel}`}
          onError={() => setFailedSrc(imageSrc)}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      </div>
    );
  }

  return (
    <div
      className={`ab-product-visual is-placeholder ${className}`.trim()}
      role="img"
      aria-label={`${waterType} ${sizeLabel}`}
      style={{
        width: size,
        height: size,
        borderRadius: 12,
        background: palette.bg,
        color: '#ffffff',
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: size >= 60 ? 3 : 2,
        padding: 4,
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.22)',
        userSelect: 'none'
      }}
    >
      <svg
        width={size >= 60 ? 24 : 19}
        height={size >= 60 ? 24 : 19}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
      >
        {isGallon ? (
          <>
            <rect x="9" y="2.5" width="6" height="2.5" rx="1" fill="rgba(255,255,255,0.95)" />
            <path
              d="M7.5 6.5C6 7.4 5 9 5 10.8V19C5 20.4 6.1 21.5 7.5 21.5H16.5C17.9 21.5 19 20.4 19 19V10.8C19 9 18 7.4 16.5 6.5L15 5.2H9L7.5 6.5Z"
              fill="rgba(255,255,255,0.22)"
              stroke="#ffffff"
              strokeWidth="1.6"
            />
            <path d="M5.6 13.5H18.4" stroke="rgba(255,255,255,0.75)" strokeWidth="1.3" />
            <path d="M5.6 16.8H18.4" stroke="rgba(255,255,255,0.55)" strokeWidth="1.2" />
          </>
        ) : (
          <>
            <rect x="9.5" y="2.5" width="5" height="2.4" rx="1" fill="rgba(255,255,255,0.95)" />
            <path
              d="M9.5 5.2L7.8 8.3C7.3 9.2 7 10.1 7 11.1V19.2C7 20.5 8 21.5 9.3 21.5H14.7C16 21.5 17 20.5 17 19.2V11.1C17 10.1 16.7 9.2 16.2 8.3L14.5 5.2H9.5Z"
              fill="rgba(255,255,255,0.22)"
              stroke="#ffffff"
              strokeWidth="1.6"
            />
            <path d="M12 11.8C12 11.8 9.8 14.3 9.8 15.8C9.8 17 10.8 18 12 18C13.2 18 14.2 17 14.2 15.8C14.2 14.3 12 11.8 12 11.8Z" fill="#ffffff" />
          </>
        )}
      </svg>
      <span
        style={{
          fontSize: size >= 60 ? 9.5 : 8.5,
          fontWeight: 850,
          letterSpacing: '0.04em',
          lineHeight: 1,
          padding: '2px 5px',
          borderRadius: 999,
          background: 'rgba(255,255,255,0.2)'
        }}
      >
        {sizeTag}
      </span>
      {size >= 72 && (
        <span style={{ fontSize: 8, fontWeight: 700, opacity: 0.9, letterSpacing: '0.05em', lineHeight: 1 }}>
          {palette.short}
        </span>
      )}
    </div>
  );
}
