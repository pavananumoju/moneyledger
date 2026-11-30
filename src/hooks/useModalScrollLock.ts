import { useEffect, useRef } from 'react';

/**
 * Mobile and iOS Safari viewport lock for modals.
 * 1. Locks document.body and documentElement to prevent background scrolling and rubber-band panning.
 * 2. Saves and restores exact window scroll position.
 * 3. Adds non-passive touchmove blocker to the backdrop.
 */
export function useModalScrollLock(
  isOpen: boolean,
  backdropRef?: React.RefObject<HTMLElement | null>
) {
  const scrollYRef = useRef<number>(0);

  useEffect(() => {
    if (!isOpen) return;

    scrollYRef.current =
      window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;

    const originalOverflow = document.body.style.overflow;
    const originalPosition = document.body.style.position;
    const originalTop = document.body.style.top;
    const originalLeft = document.body.style.left;
    const originalRight = document.body.style.right;
    const originalWidth = document.body.style.width;
    const originalTouchAction = document.body.style.touchAction;
    const docOriginalOverflow = document.documentElement.style.overflow;
    const docOriginalTouchAction = document.documentElement.style.touchAction;

    document.documentElement.style.overflow = 'hidden';
    document.documentElement.style.touchAction = 'none';
    document.body.style.overflow = 'hidden';
    document.body.style.position = 'fixed';
    document.body.style.top = `-${scrollYRef.current}px`;
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.width = '100%';
    document.body.style.touchAction = 'none';
    document.body.classList.add('modal-open');

    return () => {
      document.documentElement.style.overflow = docOriginalOverflow;
      document.documentElement.style.touchAction = docOriginalTouchAction;
      document.body.style.overflow = originalOverflow;
      document.body.style.position = originalPosition;
      document.body.style.top = originalTop;
      document.body.style.left = originalLeft;
      document.body.style.right = originalRight;
      document.body.style.width = originalWidth;
      document.body.style.touchAction = originalTouchAction;
      document.body.classList.remove('modal-open');

      window.scrollTo(0, scrollYRef.current);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !backdropRef?.current) return;
    const el = backdropRef.current;

    const handleTouchMove = (e: TouchEvent) => {
      if (e.target === el) {
        e.preventDefault();
      }
    };

    el.addEventListener('touchmove', handleTouchMove, { passive: false });
    return () => {
      el.removeEventListener('touchmove', handleTouchMove);
    };
  }, [isOpen, backdropRef]);
}
