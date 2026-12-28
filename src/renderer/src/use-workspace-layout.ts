import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

export function useWorkspaceLayout(interfaceStyle: string) {
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try { return JSON.parse(localStorage.getItem('amadeus.panels.v1') ?? '{}').sidebar !== false; }
    catch { return true; }
  });
  useEffect(() => {
    try {
      const key = 'amadeus.panels.v1';
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), sidebar: sidebarOpen }));
    } catch { /* Session only */ }
  }, [sidebarOpen]);
  const [compactSidebar, setCompactSidebar] = useState(false);
  const [compactLayout, setCompactLayout] = useState(() => window.matchMedia('(max-width: 759px)').matches);
  const visibleSidebar = compactLayout ? compactSidebar : sidebarOpen;
  const workspaceRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const composerDockRef = useRef<HTMLElement>(null);
  const slide = useRef<Animation | null>(null);
  function toggleSidebar() {
    if (compactLayout) return setCompactSidebar(!compactSidebar);
    const pane = workspaceRef.current;
    if (!pane || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return setSidebarOpen(!sidebarOpen);
    }
    // FLIP: measure the current visual bounds even if a previous slide is in progress.
    const before = pane.getBoundingClientRect();
    slide.current?.cancel();
    flushSync(() => setSidebarOpen(!sidebarOpen));
    const after = pane.getBoundingClientRect();
    if (!after.width) return;
    slide.current = pane.animate([
      { transformOrigin: 'left center', transform: `translateX(${before.left - after.left}px) scaleX(${before.width / after.width})` },
      { transformOrigin: 'left center', transform: 'translateX(0) scaleX(1)' }
    ], { duration: 200, easing: 'cubic-bezier(.2,.75,.25,1)' });
  }
  useEffect(() => {
    const media = window.matchMedia('(max-width: 759px)');
    const update = () => { setCompactLayout(media.matches); setCompactSidebar(false); };
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    const pane = workspaceRef.current;
    const header = headerRef.current;
    const dock = composerDockRef.current;
    if (!pane || !header || !dock) return;
    if (interfaceStyle !== 'liquid-glass') return;
    const measure = () => {
      // Read both dimensions before invalidating styles on the workspace subtree.
      const top = `${Math.ceil(header.offsetTop + header.offsetHeight)}px`;
      const bottom = `${Math.ceil(dock.offsetHeight)}px`;
      if (pane.style.getPropertyValue('--workspace-header-h') !== top) pane.style.setProperty('--workspace-header-h', top);
      if (pane.style.getPropertyValue('--workspace-composer-h') !== bottom) pane.style.setProperty('--workspace-composer-h', bottom);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    observer.observe(dock);
    return () => observer.disconnect();
  }, [interfaceStyle]);

  return { visibleSidebar, compactLayout, setCompactSidebar, toggleSidebar, workspaceRef, headerRef, composerDockRef };
}
