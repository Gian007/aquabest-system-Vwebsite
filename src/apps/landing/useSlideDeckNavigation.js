import { useCallback, useEffect, useRef, useState } from 'react';

// Smooth cubic ease-in-out curve for cinematic slide transitions
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// Controlled full-screen vertical slide deck engine:
// - One physical wheel gesture / key press / swipe advances strictly ONE complete slide
// - Respects internally scrollable sub-panels (`[data-internal-scroll]`) before switching slides
// - Keeps slides aligned cleanly to 100svh on resize with zero partial next-slide bleed
// - Smooth rAF easing transition (instant when prefers-reduced-motion is enabled)
export function useSlideDeckNavigation({
  deckRef,
  slideCount,
  isModalOpen = false,
  transitionMs = 680
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  const activeIndexRef = useRef(0);
  const lockedUntilRef = useRef(0);
  const animFrameRef = useRef(0);
  const touchStartYRef = useRef(null);
  const touchStartXRef = useRef(null);

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  // Listen live to OS reduced-motion preference
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const cancelAnimation = useCallback(() => {
    if (animFrameRef.current) {
      window.cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = 0;
    }
  }, []);

  const goToSlide = useCallback(
    (rawIndex, { instant = false } = {}) => {
      const deck = deckRef.current;
      const targetIndex = Math.max(0, Math.min(slideCount - 1, rawIndex));
      if (!deck) {
        setActiveIndex(targetIndex);
        return;
      }

      const slideHeight = deck.clientHeight || window.innerHeight || 1;
      const targetTop = targetIndex * slideHeight;

      cancelAnimation();
      activeIndexRef.current = targetIndex;
      setActiveIndex(targetIndex);

      if (instant || reducedMotion) {
        lockedUntilRef.current = Date.now() + 180;
        deck.scrollTop = targetTop;
        return;
      }

      const startTop = deck.scrollTop;
      const distance = targetTop - startTop;
      if (Math.abs(distance) < 2) {
        deck.scrollTop = targetTop;
        return;
      }

      // Lock out trackpad momentum / repeated ticks while animating one slide
      const duration = Math.min(820, Math.max(480, transitionMs));
      lockedUntilRef.current = Date.now() + duration + 140;

      // Temporarily suspend native snap during programmatic rAF animation so easing is silky smooth
      deck.classList.add('is-animating-slide');
      const startTime = performance.now();

      const step = (now) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / duration);
        deck.scrollTop = startTop + distance * easeInOutCubic(progress);
        if (progress < 1) {
          animFrameRef.current = window.requestAnimationFrame(step);
        } else {
          deck.scrollTop = targetTop;
          deck.classList.remove('is-animating-slide');
          animFrameRef.current = 0;
        }
      };

      animFrameRef.current = window.requestAnimationFrame(step);
    },
    [cancelAnimation, deckRef, reducedMotion, slideCount, transitionMs]
  );

  const stepSlide = useCallback(
    (delta) => {
      if (Date.now() < lockedUntilRef.current) return;
      const next = activeIndexRef.current + delta;
      if (next < 0 || next >= slideCount) return;
      goToSlide(next);
    },
    [goToSlide, slideCount]
  );

  // Check if an event originates inside an internal scroll box that still has room to scroll
  const canInnerElementScroll = (target, deltaY) => {
    if (!target || typeof target.closest !== 'function') return false;
    const scroller = target.closest('[data-internal-scroll]');
    if (!scroller) return false;
    const { scrollTop, scrollHeight, clientHeight } = scroller;
    if (scrollHeight <= clientHeight + 2) return false;
    if (deltaY > 0 && scrollTop + clientHeight < scrollHeight - 2) return true;
    if (deltaY < 0 && scrollTop > 2) return true;
    return false;
  };

  // Controlled single-gesture wheel handler (one wheel gesture = strictly one slide)
  useEffect(() => {
    const deck = deckRef.current;
    if (!deck) return undefined;

    const onWheel = (e) => {
      if (isModalOpen) return;
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      if (canInnerElementScroll(e.target, e.deltaY)) return;

      e.preventDefault();
      if (Date.now() < lockedUntilRef.current) return;
      if (Math.abs(e.deltaY) < 10) return;

      stepSlide(e.deltaY > 0 ? 1 : -1);
    };

    deck.addEventListener('wheel', onWheel, { passive: false });
    return () => deck.removeEventListener('wheel', onWheel);
  }, [deckRef, isModalOpen, stepSlide]);

  // Controlled touch swipe handler on mobile/tablet
  useEffect(() => {
    const deck = deckRef.current;
    if (!deck) return undefined;

    const onTouchStart = (e) => {
      if (isModalOpen || e.touches.length !== 1) return;
      touchStartYRef.current = e.touches[0].clientY;
      touchStartXRef.current = e.touches[0].clientX;
    };

    const onTouchEnd = (e) => {
      if (isModalOpen || touchStartYRef.current == null || !e.changedTouches.length) return;
      const dy = touchStartYRef.current - e.changedTouches[0].clientY;
      const dx = Math.abs((touchStartXRef.current ?? 0) - e.changedTouches[0].clientX);
      touchStartYRef.current = null;
      touchStartXRef.current = null;

      if (Math.abs(dy) < 46 || Math.abs(dy) < dx) return;
      if (canInnerElementScroll(e.target, dy)) return;
      stepSlide(dy > 0 ? 1 : -1);
    };

    deck.addEventListener('touchstart', onTouchStart, { passive: true });
    deck.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      deck.removeEventListener('touchstart', onTouchStart);
      deck.removeEventListener('touchend', onTouchEnd);
    };
  }, [deckRef, isModalOpen, stepSlide]);

  // Keyboard slide navigation (ArrowUp/Down, PageUp/Down, Home, End)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (isModalOpen) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        e.preventDefault();
        stepSlide(1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        e.preventDefault();
        stepSlide(-1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        goToSlide(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        goToSlide(slideCount - 1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goToSlide, isModalOpen, slideCount, stepSlide]);

  // Sync activeIndex when native scrollbar drag or scroll-snap settles, and re-align on resize
  useEffect(() => {
    const deck = deckRef.current;
    if (!deck) return undefined;

    let scrollTimer = 0;
    const onScroll = () => {
      if (animFrameRef.current) return;
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        const h = deck.clientHeight || window.innerHeight || 1;
        const nearest = Math.max(0, Math.min(slideCount - 1, Math.round(deck.scrollTop / h)));
        if (nearest !== activeIndexRef.current) {
          activeIndexRef.current = nearest;
          setActiveIndex(nearest);
        }
      }, 90);
    };

    const onResize = () => {
      const h = deck.clientHeight || window.innerHeight || 1;
      deck.scrollTop = activeIndexRef.current * h;
    };

    deck.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.clearTimeout(scrollTimer);
      deck.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      cancelAnimation();
    };
  }, [cancelAnimation, deckRef, slideCount]);

  return {
    activeIndex,
    goToSlide,
    stepSlide,
    reducedMotion
  };
}
