const held = new Set<Element>();
const lock = () => { document.documentElement.style.overflow = held.size ? 'hidden' : ''; };

/**
 * Ref for an opened evaluation row: brings the row it belongs to to the top and holds the page there, so only the
 * panel's own panes scroll. Only where the whole panel fits on screen; otherwise part of it could never be reached.
 */
export function holdPage(panel: HTMLElement | null) {
  if (!panel) return;
  const apply = () => {
    const opened = (panel.previousElementSibling as HTMLElement | null) ?? panel;
    const header = document.querySelector<HTMLElement>('.page-head');
    const head = header?.getBoundingClientRect().height ?? 0;
    const height = panel.getBoundingClientRect().bottom - opened.getBoundingClientRect().top;
    // Two panes side by side only: stacked (see .eval-wrap in globals.css), the panel is taller than the screen.
    const fits = window.matchMedia('(min-width: 981px)').matches && height + head <= window.innerHeight;
    if (fits && !held.has(panel)) {
      held.add(panel);
      opened.style.scrollMarginTop = `${header?.offsetHeight ?? 0}px`; // CSS px, unlike the measured sizes under page zoom
      opened.scrollIntoView({ block: 'start' });
    } else if (!fits) held.delete(panel);
    lock();
  };
  const watch = new ResizeObserver(apply);
  watch.observe(panel);
  window.addEventListener('resize', apply);
  return () => { watch.disconnect(); window.removeEventListener('resize', apply); held.delete(panel); lock(); };
}
