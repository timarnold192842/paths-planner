// Keeps the control you just used where it is on screen while the page re-lays-out around it
// (charts redrawn, tables recomputed, notices appearing). Safari has no native scroll anchoring,
// so without this the page jumps when something above or around the control changes height.
import { useEffect } from 'preact/hooks';

const HOLD_MS = 4000;

export function useScrollAnchor() {
  useEffect(() => {
    let anchor = null;
    let top = 0;
    let until = 0;
    let raf = 0;
    const stop = () => { anchor = null; cancelAnimationFrame(raf); };
    const step = () => {
      if (!anchor || !anchor.isConnected || performance.now() > until) { stop(); return; }
      const dy = anchor.getBoundingClientRect().top - top;
      if (Math.abs(dy) >= 1) window.scrollBy(0, dy);
      raf = requestAnimationFrame(step);
    };
    const press = e => {
      const control = e.target.closest?.('button, select, input, summary, [role=tab], [role=switch]');
      // The side list scrolls on its own; only keep controls in the page itself in place.
      if (!control || control.closest('.edit-panel, .topbar')) return;
      anchor = control.closest('.chart-opts, .chart-toolbar, .card, .wi-card') || control;
      top = anchor.getBoundingClientRect().top;
      until = performance.now() + HOLD_MS;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(step);
    };
    // Any scrolling by the user takes over.
    const release = () => stop();
    document.addEventListener('pointerdown', press, true);
    window.addEventListener('wheel', release, { passive: true });
    window.addEventListener('touchmove', release, { passive: true });
    window.addEventListener('keydown', e => { if (!e.metaKey && !e.ctrlKey && e.key !== 'Shift') release(); });
    return () => { document.removeEventListener('pointerdown', press, true); stop(); };
  }, []);
}
