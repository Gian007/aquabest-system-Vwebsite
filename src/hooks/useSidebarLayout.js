import { useCallback, useEffect, useRef, useState } from 'react';

export const SIDEBAR_DEFAULT_WIDTH = 264;
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 380;
export const SIDEBAR_COLLAPSED_WIDTH = 72;
const COLLAPSE_SNAP_THRESHOLD = 148;

function clampWidth(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(num)));
}

function readStoredLayout(storageKey) {
  if (typeof window === 'undefined') {
    return { collapsed: false, width: SIDEBAR_DEFAULT_WIDTH };
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return { collapsed: false, width: SIDEBAR_DEFAULT_WIDTH };
    const parsed = JSON.parse(raw);
    return {
      collapsed: parsed?.collapsed === true,
      width: clampWidth(parsed?.width ?? SIDEBAR_DEFAULT_WIDTH)
    };
  } catch {
    return { collapsed: false, width: SIDEBAR_DEFAULT_WIDTH };
  }
}

export function useSidebarLayout(storageKey = 'aquabest-sidebar-layout-v1') {
  const [layout, setLayout] = useState(() => readStoredLayout(storageKey));
  const [isResizing, setIsResizing] = useState(false);
  const cleanupRef = useRef(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(layout));
    } catch {
      // Ignore storage quota issues
    }
  }, [layout, storageKey]);

  useEffect(() => {
    return () => {
      if (typeof cleanupRef.current === 'function') {
        cleanupRef.current();
        cleanupRef.current = null;
      }
    };
  }, []);

  const toggleCollapsed = useCallback(() => {
    setLayout((prev) => ({ ...prev, collapsed: !prev.collapsed }));
  }, []);

  const resetWidth = useCallback(() => {
    setLayout({ collapsed: false, width: SIDEBAR_DEFAULT_WIDTH });
  }, []);

  const startResize = useCallback(
    (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = layout.collapsed ? SIDEBAR_COLLAPSED_WIDTH : layout.width;

      setIsResizing(true);
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (moveEvent) => {
        const nextRaw = startWidth + (moveEvent.clientX - startX);
        if (nextRaw < COLLAPSE_SNAP_THRESHOLD) {
          setLayout((prev) => (prev.collapsed ? prev : { ...prev, collapsed: true }));
        } else {
          const nextWidth = clampWidth(nextRaw);
          setLayout((prev) =>
            !prev.collapsed && prev.width === nextWidth
              ? prev
              : { collapsed: false, width: nextWidth }
          );
        }
      };

      const stop = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', stop);
        window.removeEventListener('pointercancel', stop);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        setIsResizing(false);
        cleanupRef.current = null;
      };

      cleanupRef.current = stop;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', stop);
      window.addEventListener('pointercancel', stop);
    },
    [layout.collapsed, layout.width]
  );

  const handleResizerKeyDown = useCallback((event) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setLayout((prev) => {
        if (prev.collapsed) return prev;
        const next = prev.width - 16;
        if (next < SIDEBAR_MIN_WIDTH) return { ...prev, collapsed: true };
        return { ...prev, width: clampWidth(next) };
      });
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setLayout((prev) =>
        prev.collapsed
          ? { collapsed: false, width: SIDEBAR_MIN_WIDTH }
          : { collapsed: false, width: clampWidth(prev.width + 16) }
      );
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setLayout({ collapsed: false, width: SIDEBAR_DEFAULT_WIDTH });
    }
  }, []);

  return {
    collapsed: layout.collapsed,
    width: layout.width,
    effectiveWidth: layout.collapsed ? SIDEBAR_COLLAPSED_WIDTH : layout.width,
    isResizing,
    toggleCollapsed,
    resetWidth,
    startResize,
    handleResizerKeyDown
  };
}
