import { useEffect, useRef, useState } from 'react';
import { FiPause, FiPlay } from 'react-icons/fi';

// Full-bleed edge-to-edge slide background video player for Slides 01 & 02.
// - Plays ONLY when `isActiveSlide` is true (never plays both videos simultaneously)
// - Primes Scene 02 metadata cleanly only when approaching or active
// - Zero card frame, zero white footer, zero caption bar
// - Respects prefers-reduced-motion with a discreet bottom-right toggle pill
export default function SceneVideoPlayer({
  src,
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

    const playPromise = video.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          setAutoplayBlocked(false);
        })
        .catch(() => {
          setAutoplayBlocked(true);
        });
    }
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

  // `#t=0.05` decodes the authentic first frame as a crisp poster preview
  const videoSrc = src ? `${src}#t=0.05` : '';

  return (
    <>
      <div className="ab-slide-bg" aria-hidden="true">
        {!hasError ? (
          <video
            ref={videoRef}
            className="ab-slide-media ab-slide-video"
            style={{ objectPosition }}
            src={attachSource ? videoSrc : undefined}
            muted
            playsInline
            loop
            preload={attachSource ? 'metadata' : 'none'}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onError={() => setHasError(true)}
          />
        ) : (
          <div className="ab-slide-bg-fallback" />
        )}
      </div>

      {!hasError && (
        <button
          type="button"
          className="ab-slide-video-pill"
          onClick={handleTogglePlay}
          aria-label={isPlaying ? `Pause ${title}` : `Play ${title}`}
        >
          {isPlaying ? <FiPause size={12} aria-hidden="true" /> : <FiPlay size={12} aria-hidden="true" />}
          <span>{isPlaying ? 'Pause' : autoplayBlocked || reducedMotion ? 'Play Video' : 'Play'}</span>
        </button>
      )}
    </>
  );
}
