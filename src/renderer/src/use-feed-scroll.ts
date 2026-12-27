import { useEffect, useRef, useState } from 'react';

const END_THRESHOLD = 24;
const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

export function useFeedScroll() {
  const feedRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const jumpRef = useRef<() => void>(() => {});
  const [atEnd, setAtEnd] = useState(true);

  useEffect(() => {
    const feed = feedRef.current;
    const content = contentRef.current;
    if (!feed || !content) return;

    const viewport = feed;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let following = true;
    let target: 'end' | number = 'end';
    let frame: number | undefined;
    let lastFrame = 0;
    const end = () => viewport.scrollHeight - viewport.clientHeight;

    function follow(value: boolean) {
      following = value;
      setAtEnd(value);
    }

    function cancelAnimation() {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      lastFrame = 0;
    }

    function animate(time: number) {
      frame = undefined;
      const elapsed = lastFrame ? Math.min(time - lastFrame, 32) : 16;
      lastFrame = time;
      const destination = target === 'end' ? end() : Math.min(target, end());
      const remaining = destination - viewport.scrollTop;
      if (Math.abs(remaining) <= 1 || reducedMotion.matches) {
        viewport.scrollTop = destination;
        lastFrame = 0;
        return;
      }
      const step = Math.max(1, Math.abs(remaining) * (1 - Math.exp(-elapsed / 58)));
      viewport.scrollTop += Math.sign(remaining) * step;
      frame = requestAnimationFrame(animate);
    }

    function move(next: typeof target) {
      target = next;
      if (reducedMotion.matches) {
        cancelAnimation();
        viewport.scrollTop = next === 'end' ? end() : next;
      } else if (frame === undefined) {
        frame = requestAnimationFrame(animate);
      }
    }

    function onScroll() {
      if (frame === undefined) follow(end() - viewport.scrollTop <= END_THRESHOLD);
    }

    function takeOver() {
      if (frame === undefined) return;
      cancelAnimation();
      onScroll();
    }

    function onKeyDown(event: KeyboardEvent) {
      if (SCROLL_KEYS.has(event.key) && !event.defaultPrevented) takeOver();
    }

    function onWheel(event: WheelEvent) {
      if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
      const nested = (event.target as Element | null)?.closest('pre, .markdown-table, .activity-log ol');
      if (nested && (event.deltaY < 0 ? nested.scrollTop > 0 : nested.scrollHeight - nested.clientHeight - nested.scrollTop > 1)) return;

      if (reducedMotion.matches || !event.cancelable) {
        takeOver();
        return;
      }
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight : 1;
      const origin = frame !== undefined && typeof target === 'number' ? target : viewport.scrollTop;
      const next = Math.max(0, Math.min(end(), origin + event.deltaY * unit));
      follow(end() - next <= END_THRESHOLD);
      move(next);
    }

    const observer = new ResizeObserver(entries => {
      if (!following) return;
      // Reflow can move the bottom by thousands of pixels. Pin before paint
      // instead of animating through the history on maximize/restore.
      if (entries.some(entry => entry.target === viewport)) {
        cancelAnimation();
        viewport.scrollTop = end();
      } else {
        move('end'); // Streaming content, unchanged viewport.
      }
    });
    observer.observe(content);
    observer.observe(viewport);
    viewport.addEventListener('scroll', onScroll, { passive: true });
    viewport.addEventListener('wheel', onWheel, { passive: false });
    viewport.addEventListener('keydown', onKeyDown);
    viewport.addEventListener('pointerdown', takeOver);
    jumpRef.current = () => {
      follow(true);
      move('end');
    };

    return () => {
      observer.disconnect();
      cancelAnimation();
      viewport.removeEventListener('scroll', onScroll);
      viewport.removeEventListener('wheel', onWheel);
      viewport.removeEventListener('keydown', onKeyDown);
      viewport.removeEventListener('pointerdown', takeOver);
    };
  }, []);

  return { feedRef, contentRef, atEnd, jumpToEnd: () => jumpRef.current() };
}
