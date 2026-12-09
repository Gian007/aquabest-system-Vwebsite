export default function ProfileAvatar({ name, src, className = '' }) {
  const initials = String(name || 'AquaBest').trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
  return (
    <span className={'ab-account-avatar ' + className} aria-hidden="true">
      {src ? <img src={src} alt="" /> : initials}
    </span>
  );
}
