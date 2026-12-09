import { useEffect, useRef, useState } from 'react';
import { FiPause, FiPlay } from 'react-icons/fi';

// Full-bleed edge-to-edge slide background video player for Slides 01 & 02.
// - Plays ONLY when `isActiveSlide` is true (never plays both videos simultaneously)
// - Primes Scene 02 metadata cleanly only when approaching or active
// - Zero card frame, zero white footer, zero caption bar
// - Respects prefers-reduced-motion with a discreet bottom-right toggle pill
export default function SceneVideoPlayer({
  src,
  poster,
  title,
  isActiveSlide = false,
  shouldPreload = false,
  reducedMotion = false,
  objectPosition = '72% center'
}) {
  const videoRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [hasError, setHasError] = useState(false);

  const attachSource = isActiveSlide || shouldPreload;

  // Play strictly while this slide is active; pause immediately when leaving slide
  useEffect(() => {
    const video = videoRef.current;
    if (!video || hasError || !attachSource) return;

    if (!isActiveSlide || reducedMotion || userPaused) {
      if (!video.paused) video.pause();
      return;
    }

    let cancelled = false;
    video.play()
      .then(() => { if (!cancelled) setAutoplayBlocked(false); })
      .catch((error) => { if (!cancelled && error.name !== 'AbortError') setAutoplayBlocked(true); });
    return () => { cancelled = true; };
  }, [attachSource, isActiveSlide, reducedMotion, userPaused, hasError]);

  const handleTogglePlay = () => {
    const video = videoRef.current;
    if (!video || hasError) return;
    if (video.paused) {
      setUserPaused(false);
      setAutoplayBlocked(false);
      const p = video.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => setAutoplayBlocked(true));
      }
    } else {
      setUserPaused(true);
      video.pause();
    }
  };

  const visibleControlLabel = isPlaying ? 'Pause' : autoplayBlocked || reducedMotion ? 'Play Video' : 'Play';
  const accessibleControlLabel = title ? `${visibleControlLabel} — ${title}` : visibleControlLabel;

  return (
    <>
      <div className="ab-slide-bg" aria-hidden="true">
        {src && !hasError ? (
          <video
            ref={videoRef}
            className="ab-slide-media ab-slide-video"
            style={{ objectPosition }}
            src={attachSource ? src : undefined}
            poster={poster}
            muted
            playsInline
            loop
            preload={attachSource ? 'metadata' : 'none'}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onError={() => { if (attachSource) setHasError(true); }}
          />
        ) : (
          <img src={poster} alt="" className="ab-slide-media" style={{ objectPosition }} />
        )}
      </div>

      {src && !hasError && (
        <button
          type="button"
          className="ab-slide-video-pill"
          onClick={handleTogglePlay}
          aria-label={accessibleControlLabel}
          aria-pressed={isPlaying}
        >
          {isPlaying ? <FiPause size={12} aria-hidden="true" /> : <FiPlay size={12} aria-hidden="true" />}
          <span>{visibleControlLabel}</span>
        </button>
      )}
    </>
  );
}
