import { useEffect, useRef, useState } from 'react';

const key = 'amadeus.panels.v1';
type Axis = 'side' | 'chat' | 'tree';
const labels = { side: 'Ширина боковой панели', chat: 'Ширина панели ИИ', tree: 'Высота проводника' };
const defaults = { side: 248, chat: 39, tree: 56, sidebar: true, ai: true };
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));

export function parseLayout(raw: string | null) {
  const result = { ...defaults };
  try {
    const value = JSON.parse(raw ?? '{}');
    for (const axis of ['side', 'chat', 'tree'] as const) {
      if (Number.isFinite(value[axis])) result[axis] = axis === 'side'
        ? clamp(value.side, 216, 520) : clamp(value[axis], 5, 95);
    }
    for (const flag of ['sidebar', 'ai'] as const) {
      if (typeof value[flag] === 'boolean') result[flag] = value[flag];
    }
  } catch { /* Invalid preferences are disposable. */ }
  return result;
}

export function usePanels() {
  const [layout, set] = useState(() => {
    try { return parseLayout(localStorage.getItem(key)); } catch { return defaults; }
  });
  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(layout)); } catch { /* Session only */ }
  }, [layout]);
  const [mobileChat, showMobileChat] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const style = { '--sidebar-width': `min(${layout.side}px, 36vw)`, '--chat': `${layout.chat}%`, '--tree': `${layout.tree}%` } as React.CSSProperties;
  return { root, style, layout, mobileChat, showMobileChat,
    resize: (axis: Axis, value: number) => set(prev => ({ ...prev, [axis]: value })),
    sidebar: (sidebar: boolean) => set(prev => ({ ...prev, sidebar })),
    toggleAI: () => set(prev => ({ ...prev, ai: !prev.ai })) };
}

export function dimension(axis: Axis, px: number, total: number) {
  if (axis === 'side') return clamp(px, 216, Math.min(520, total * .36));
  const limited = axis === 'chat' ? clamp(px, 420, total - 420) : clamp(px, 110, total - 82);
  return clamp(limited * 100 / Math.max(total, 1), 5, 95);
}

type Drag = { start: number; size: number; total: number; root: HTMLElement; frame?: number; next?: number };
export function Divider({ axis, panels }: { axis: Axis; panels: ReturnType<typeof usePanels> }) {
  const drag = useRef<Drag | null>(null);
  const vertical = axis !== 'tree';
  function measure(handle: HTMLElement, start: number): Drag {
    const root = panels.root.current!;
    const target = axis === 'side' ? root.querySelector('.sidebar')! : axis === 'chat' ? handle.nextElementSibling! : handle.previousElementSibling!;
    const prop = vertical ? 'width' : 'height';
    return { root, start, size: target.getBoundingClientRect()[prop], total: axis === 'side' ? window.innerWidth : handle.parentElement!.getBoundingClientRect()[prop] };
  }
  function move(d: Drag, delta: number) {
    return dimension(axis, d.size + (axis === 'chat' ? -delta : delta), d.total);
  }
  const variable = axis === 'side' ? '--sidebar-width' : `--${axis}`;
  function stop() {
    const d = drag.current;
    if (!d) return;
    if (d.frame !== undefined) cancelAnimationFrame(d.frame);
    d.root.style.setProperty(variable, String((panels.style as Record<string, string>)[variable]));
    drag.current = null;
  }
  useEffect(() => stop, [panels.layout[axis]]);
  const reset = () => panels.resize(axis, defaults[axis]);
  return <div className={`divider divider-${axis}`} role="separator" tabIndex={0}
    aria-label={labels[axis]} aria-orientation={vertical ? 'vertical' : 'horizontal'}
    aria-valuenow={Math.round(panels.layout[axis])} aria-valuemin={axis === 'side' ? 216 : 5} aria-valuemax={axis === 'side' ? 520 : 95}
    title={`${labels[axis]} · Двойной щелчок — сбросить`}
    onDoubleClick={reset}
    onKeyDown={e => {
      if (e.key === 'Enter') { reset(); return; }
      const step = e.key === (vertical ? 'ArrowLeft' : 'ArrowUp') ? -1 : e.key === (vertical ? 'ArrowRight' : 'ArrowDown') ? 1 : 0;
      if (!step) return;
      e.preventDefault();
      panels.resize(axis, move(measure(e.currentTarget, 0), step * (e.shiftKey ? 40 : 12)));
    }}
    onPointerDown={e => {
      if (e.button || !e.isPrimary) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = measure(e.currentTarget, vertical ? e.clientX : e.clientY);
    }}
    onPointerMove={e => {
      const d = drag.current;
      if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      d.next = move(d, (vertical ? e.clientX : e.clientY) - d.start);
      if (d.frame !== undefined) return;
      d.frame = requestAnimationFrame(() => {
        d.frame = undefined;
        d.root.style.setProperty(variable, `${d.next}${axis === 'side' ? 'px' : '%'}`);
      });
    }}
    onPointerUp={e => {
      const d = drag.current;
      if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
      stop();
      if (d.next !== undefined) panels.resize(axis, d.next);
    }}
    onLostPointerCapture={stop} />;
}
