import { FiCheckCircle } from 'react-icons/fi';
import { extractPHMobileSuffix } from '../services/customerAuth.js';

// Split Philippine Mobile Input: fixed `+639` prefix block paired with a clean 9-digit input.
// Automatically strips leading `09`, `639`, or `+639` on type/paste so prefixes never duplicate,
// and emits clean `+639XXXXXXXXX` strings.
export default function PhonePHInput({
  id = 'phone',
  value = '',
  onChange,
  required = false,
  disabled = false,
  readOnly = false,
  placeholder = '171234567',
  ariaLabel = 'Philippine mobile number (9 digits after +639)',
  showStatus = false
}) {
  const suffix = extractPHMobileSuffix(value);
  const isComplete = suffix.length === 9;

  const emitFromRaw = (rawText) => {
    const nextSuffix = extractPHMobileSuffix(rawText);
    const formatted = nextSuffix ? `+639${nextSuffix}` : '';
    onChange?.(formatted);
  };

  return (
    <div className="ab-phone-split-wrap">
      <div className={'ab-phone-split' + (isComplete ? ' is-valid' : '') + (disabled || readOnly ? ' is-disabled' : '')}>
        <span className="ab-phone-prefix tnum" aria-hidden="true">
          +639
        </span>
        <input
          id={id}
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          className="ab-phone-digits tnum"
          value={suffix}
          onChange={(e) => emitFromRaw(e.target.value)}
          onPaste={(e) => {
            const pasted = e.clipboardData?.getData('text');
            if (pasted) {
              e.preventDefault();
              emitFromRaw(pasted);
            }
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          required={required}
          disabled={disabled}
          readOnly={readOnly}
          maxLength={16}
        />
        {isComplete && (
          <span className="ab-phone-check" aria-hidden="true" title={`Valid: +639${suffix}`}>
            <FiCheckCircle size={16} />
          </span>
        )}
      </div>
      {showStatus && (
        <small className="ab-phone-hint tnum">
          {isComplete
            ? `Saved format: +639${suffix}`
            : suffix.length > 0
              ? `Enter ${9 - suffix.length} more digit${9 - suffix.length === 1 ? '' : 's'} after +639`
              : 'Enter the 9 digits after +639 (pasting 09… or +639… auto-formats)'}
        </small>
      )}
    </div>
  );
}
