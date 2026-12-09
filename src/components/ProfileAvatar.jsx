import { useState } from 'react';

export default function ProfileAvatar({ name, src, className = '', style }) {
  const [failedSrc, setFailedSrc] = useState('');

  const initials = String(name || 'AquaBest')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase() || 'AB';

  const showImg = Boolean(src && src !== failedSrc);

  return (
    <span className={'ab-account-avatar ' + className} style={style} aria-hidden="true">
      {showImg ? (
        <img
          src={src}
          alt=""
          style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit', display: 'block' }}
          onError={() => setFailedSrc(src)}
        />
      ) : (
        initials
      )}
    </span>
  );
}
