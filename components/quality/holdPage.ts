const held = new Set<Element>();
const lock = () => { document.documentElement.style.overflow = held.size ? 'hidden' : ''; };
// ponytail: wheel events closer than this are one scroll (trackpad momentum is a stream). Tune both if it lets go too easily.
const GAP_MS = 300;
const MIN_PX = 30;

/** Would this wheel movement scroll something of its own? The transcript always counts, even at its end. */
function scrollsInside(target: Element | null, down: boolean) {
  for (let el = target; el && el !== document.documentElement; el = el.parentElement) {
    if (el.classList.contains('eval-scroll-t')) return true;
    const room = down ? el.scrollHeight - el.clientHeight - el.scrollTop : el.scrollTop;
    if (room > 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) return true;
  }
  return false;
}

/**
 * Ref for an opened evaluation row: brings the row it belongs to to the top and holds the page there, so only the
 * panel's own panes scroll. Only where the whole panel fits on screen; otherwise part of it could never be reached.
 * The hold is soft: scrolling twice anywhere that cannot scroll lets go until the row is opened again.
 */
export function holdPage(panel: HTMLElement | null) {
  if (!panel) return;
  let released = false;
  const apply = () => {
    const opened = (panel.previousElementSibling as HTMLElement | null) ?? panel;
    // Visited views stay mounted but hidden (KeepAliveTab), each with its own title bar: measure the one on screen.
    const header = [...document.querySelectorAll<HTMLElement>('.page-head')].find(h => h.offsetHeight > 0);
    const head = header?.getBoundingClientRect().height ?? 0;
    const gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--frame-gap')) || 0; // the margin round the page panel
    const height = panel.getBoundingClientRect().bottom - opened.getBoundingClientRect().top;
    // No height: its view is hidden, so let go and line the row up again on return.
    // Two panes side by side only: stacked (see .eval-wrap in globals.css), the panel is taller than the screen.
    const fits = !released && height > 0 && window.matchMedia('(min-width: 981px)').matches && height + head + 2 * gap <= window.innerHeight;
    if (fits && !held.has(panel)) {
      held.add(panel);
      opened.style.scrollMarginTop = `${header?.offsetHeight ?? 0}px`; // CSS px, unlike the measured sizes under page zoom
      opened.scrollIntoView({ block: 'start' });
    } else if (!fits) held.delete(panel);
    lock();
  };
  let last = -GAP_MS, moved = 0, counted = false, tries = 0;
  const onWheel = (e: WheelEvent) => {
    if (!held.has(panel)) return;
    if (e.timeStamp - last > GAP_MS) { moved = 0; counted = false; }
    last = e.timeStamp;
    if (counted || Math.abs(e.deltaY) <= Math.abs(e.deltaX) || scrollsInside(e.target as Element, e.deltaY > 0)) return;
    moved += Math.abs(e.deltaY);
    if (moved < MIN_PX) return;
    counted = true;
    if (++tries < 2) return;
    released = true;
    apply();
  };
  const watch = new ResizeObserver(apply);
  watch.observe(panel);
  window.addEventListener('resize', apply);
  window.addEventListener('wheel', onWheel, { passive: true });
  return () => {
    watch.disconnect();
    window.removeEventListener('resize', apply);
    window.removeEventListener('wheel', onWheel);
    held.delete(panel);
    lock();
  };
}
