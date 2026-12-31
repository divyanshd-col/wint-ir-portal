'use client';
// The one-time New Year 2027 greeting. The page loads as usual, turns dark, and a see-through night falls over it: a green line runs in from the left edge and
// becomes the Wint logo, crackers go off, and Sköll and Hati (as in God of War) tear the night open from the bottom right corner to the top left, onto the portal in light mode.
// Temporary: to remove it, delete this folder, lib/new-year.ts and its test, and everything named NewYear in app/layout.tsx and WorkspaceSwitcher.
// To try it in development before January, open any page with #newyear at the end of the address and reload.

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import WintLogo from '@/app/login/WintLogo';
import { isHrmsPath } from '@/components/hrms/nav';
import { isAuthPath } from '@/lib/nav';
import './new-year.css';

// Milliseconds from nightfall.
const LOGO_AT = 970; // the line reaches the logo
const WORDS_AT = 2300;
const RIP_AT = 7600;
const RIP_MS = 2600;

// When each cracker bursts and where, as fractions of the screen. They keep clear of the words in the middle.
const CRACKERS = [
  [2500, .2, .25], [2850, .8, .22], [3250, .1, .58], [3550, .9, .55], [3950, .36, .14], [4250, .66, .16], [4650, .16, .36],
  [4950, .86, .34], [5350, .28, .8], [5600, .74, .8], [6000, .5, .12], [6250, .08, .24], [6400, .92, .22],
].map(([at, x, y]) => ({ at, x, y }));
const LAUNCH_MS = 550;
const COLORS = [['#4cc287', '#c8ffe0'], ['#ffd27a', '#fff3d0'], ['#8cc8ff', '#ffffff'], ['#ff8f7a', '#ffe0c8']];

type Spark = { x: number; y: number; vx: number; vy: number; age: number; life: number; color: string };

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const smooth = (v: number) => { const c = clamp(v); return c * c * (3 - 2 * c); };
/** Jagged noise from -1 to 1: the same x always gives the same value, so the tear keeps its shape while it opens. */
const hash = (i: number) => { const s = Math.sin(i * 127.1) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };
const noise = (x: number) => { const i = Math.floor(x); return hash(i) + (hash(i + 1) - hash(i)) * (x - i); };

/** Changes the theme for the greeting only: the saved choice is not touched here, so a reload half way comes back to it. */
function setTheme(theme: string | undefined) {
  if (theme) document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme;
}

// "yes" once the greeting has finished in this browser. Where storage is blocked it counts as played, or it would play on every load.
const PLAYED = 'wint_new_year_2027_played';
const played = () => { try { return localStorage.getItem(PLAYED) === 'yes'; } catch { return true; } };

const lessMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const DEV = process.env.NODE_ENV !== 'production';
const January = createContext(false);

/** Goes round the whole app. `due`: it is January 2027 in India, as the server sees it. */
export default function NewYear({ due, children }: { due: boolean; children: ReactNode }) {
  const pathname = usePathname() || '/';
  const signedIn = useSession().status === 'authenticated';
  // Not over a sign-in page, nor over the HRMS, which is always dark and so has nothing to turn light: it waits for the next page.
  const here = signedIn && !isAuthPath(pathname) && !isHrmsPath(pathname);
  const [on, setOn] = useState(false);
  const toLight = useRef<(() => void) | null>(null); // turns the page light for good, once, when the night is torn away
  const busy = useRef(false);
  useEffect(() => {
    let frame = 0, own: string | undefined, sky: ReturnType<typeof setTimeout> | undefined;
    const start = () => {
      if (busy.current) return;
      busy.current = true;
      own = document.documentElement.dataset.theme;
      toLight.current = () => {
        toLight.current = null;
        setTheme('light');
        if (own === 'dark') try { localStorage.setItem('wint_theme', 'light'); } catch {}
      };
      if (own === 'dark') return setOn(true);
      if (document.startViewTransition && !lessMotion()) document.startViewTransition(() => setTheme('dark')).ready.catch(() => {});
      else setTheme('dark');
      sky = setTimeout(() => setOn(true), 900); // time to see the page in the dark
    };
    const auto = here && (due || (DEV && location.hash === '#newyear'));
    // The page's own entrance comes first. A frame only comes while the tab is in view, so a tab opened behind others waits, and by
    // then another tab may have played it.
    const wait = auto ? setTimeout(() => { frame = requestAnimationFrame(() => { if (!played()) start(); }); }, 900) : undefined;
    window.addEventListener('wint:new-year', start); // a click on the logo (NewYearLogo) plays it whether or not it has played
    return () => {
      clearTimeout(wait); clearTimeout(sky); cancelAnimationFrame(frame);
      window.removeEventListener('wint:new-year', start);
      if (toLight.current) { toLight.current = null; setTheme(own); } // left half way, for example by signing out
      busy.current = false;
    };
  }, [due, here]);
  const finish = () => {
    toLight.current?.();
    try { localStorage.setItem(PLAYED, 'yes'); } catch {}
    busy.current = false;
    setOn(false);
  };
  return (
    <January.Provider value={due || DEV /* always in development, to try it */}>
      {children}
      {on && <Greeting toLight={toLight} onDone={finish} />}
    </January.Provider>
  );
}

/** Laid over the logo in the sidebar in January 2027: a soft pulse and two small stars. A click plays the greeting again. */
export function NewYearLogo() {
  return useContext(January) && (
    <button type="button" className="ny-star" title="Play the New Year greeting" aria-label="Play the New Year greeting"
      onClick={() => window.dispatchEvent(new Event('wint:new-year'))} />
  );
}

type ToLight = { current: (() => void) | null };

function Greeting({ toLight, onDone }: { toLight: ToLight; onDone: () => void }) {
  const [t, setStage] = useState(() => (lessMotion() ? WORDS_AT : 0)); // the last of the times above that has passed
  const box = useRef<HTMLDivElement>(null);
  const night = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const skip = useRef(() => {});
  const done = useRef(onDone);
  useEffect(() => { done.current = onDone; });

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null; // the logo, when it was clicked
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') skip.current(); };
    window.addEventListener('keydown', onKey);
    let stop: () => void;
    if (lessMotion()) {
      const timer = setTimeout(() => done.current(), 6000);
      skip.current = () => done.current();
      stop = () => clearTimeout(timer);
    } else {
      stop = play(canvas.current!, night.current!, setStage, skip, toLight, () => done.current());
    }
    return () => { stop(); window.removeEventListener('keydown', onKey); before?.focus({ preventScroll: true }); };
  }, [toLight]);

  const ripping = t >= RIP_AT;
  return (
    <div ref={box} className="ny" data-theme="dark" role="dialog" aria-label="Happy New Year" tabIndex={-1} style={ripping ? { pointerEvents: "none" } : undefined}>
      <div ref={night} className="ny-night">
        <div className="ny-logo">
          <span className="ny-line" />
          {t >= LOGO_AT && <WintLogo />}
        </div>
        <div className="ny-words" aria-live="polite">
          {t >= WORDS_AT && <><h2>Happy New Year 2027</h2><p>A fresh year. New possibilities. Let&rsquo;s make it count.</p></>}
        </div>
        <button type="button" className="ny-skip" onClick={() => skip.current()}>Skip</button>
      </div>
      <canvas ref={canvas} aria-hidden />
    </div>
  );
}

/** Runs the crackers and the tear on one clock, and says which stage it has reached. Returns how to stop it. */
function play(canvas: HTMLCanvasElement, night: HTMLElement, setStage: (t: number) => void, skip: { current: () => void }, toLight: ToLight, done: () => void) {
  const g = canvas.getContext('2d')!;
  let W = 0, H = 0, t = 0, last = performance.now(), ripAt = RIP_AT, frame = 0;
  let sparks: Spark[] = [];
  const burst = new Set<number>();
  skip.current = () => { ripAt = Math.min(ripAt, t); };

  const resize = () => {
    W = innerWidth; H = innerHeight;
    canvas.width = W; canvas.height = H; // one to one even on a sharp screen: it is all glow, and four times the pixels halves the frame rate
  };
  resize();
  window.addEventListener('resize', resize);

  const crackers = () => {
    const size = Math.max(.5, Math.min(1.2, Math.min(W, H) / 800));
    CRACKERS.forEach((c, i) => {
      const x = c.x * W, y = c.y * H, up = (t - c.at + LAUNCH_MS) / LAUNCH_MS;
      if (up < 0 || c.at > ripAt || burst.has(i)) return;
      const [main, pale] = COLORS[i % COLORS.length];
      if (up < 1) {
        const head = H - (H - y) * (1 - (1 - up) ** 2);
        const tail = g.createLinearGradient(0, head, 0, head + 70);
        tail.addColorStop(0, pale); tail.addColorStop(1, 'transparent');
        g.fillStyle = tail; g.fillRect(x - 1, head, 2, 70);
        return;
      }
      burst.add(i);
      for (let n = 0; n < 90; n++) {
        const a = Math.random() * Math.PI * 2, v = (60 + 300 * Math.sqrt(Math.random())) * size;
        sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: .9 + Math.random() * .8, color: n % 4 ? main : pale });
      }
    });
  };

  const drawSparks = (dt: number) => {
    sparks = sparks.filter((s) => (s.age += dt) < s.life);
    g.lineWidth = 2; g.lineCap = 'round';
    for (const s of sparks) {
      const drag = Math.exp(-1.8 * dt);
      s.vx *= drag; s.vy = s.vy * drag + 90 * dt;
      s.x += s.vx * dt; s.y += s.vy * dt;
      g.globalAlpha = 1 - (s.age / s.life) ** 2;
      g.strokeStyle = s.color;
      g.beginPath(); g.moveTo(s.x, s.y); g.lineTo(s.x - s.vx * .06, s.y - s.vy * .06); g.stroke();
    }
    g.globalAlpha = 1;
  };

  let tearing: 'no' | 'soon' | 'yes' = 'no';
  let cut = (path: string) => { night.style.clipPath = path; };
  let end = () => {};
  /** Gets ready for the tear. The browser takes a picture of the dark page with the sky on it, the
      page turns light below, and the picture is what gets torn. Where it cannot do that, the sky closes up and is torn itself. */
  const startTear = async () => {
    tearing = 'soon';
    const root = document.documentElement, back = toLight.current;
    if (back && document.startViewTransition) {
      root.classList.add('ny-tear');
      const picture = document.startViewTransition(() => { night.style.visibility = 'hidden'; back(); });
      end = () => { picture.skipTransition(); root.classList.remove('ny-tear'); };
      try {
        await picture.ready;
        const torn = root.animate({ clipPath: ['none', 'none'] }, { duration: 1, fill: 'both', pseudoElement: '::view-transition-old(root)' });
        torn.pause(); // a paused animation keeps the picture up until end()
        const drop = end;
        end = () => { torn.cancel(); drop(); }; // left alive it takes hold of the next picture, and Chrome's tab crashes on a replay
        cut = (path) => (torn.effect as KeyframeEffect).setKeyframes({ clipPath: [path, path] });
      } catch { return done(); } // the tab was hidden: the page is already light
    } else if (back) { night.style.backgroundColor = '#070c20'; back(); }
    ripAt = t;
    tearing = 'yes';
  };

  /** p goes from 0 to 1. A point of lightning crosses from the bottom right corner to the top left, and the wedge behind it widens until the night is gone. */
  const rip = (p: number) => {
    const tipX = W * (1.05 - 1.2 * smooth(p / .62));
    const axis = (x: number) => (H * x) / W;
    const open = .12 + .3 * p + 7.5 * clamp((p - .42) / .58) ** 2.4;
    // Along each edge (tx, ty) and straight out of it into the night (nx, ny).
    const way = (dir: -1 | 1) => { const m = (H / W) * (1 + dir * open), len = Math.hypot(1, m); return { len, tx: 1 / len, ty: m / len, nx: (-dir * m) / len, ny: dir / len }; };
    const right = W + 80;
    const edge = (dir: -1 | 1, { len } = way(dir)) => Array.from({ length: 181 }, (_, i) => {
      const d = (right - tipX) * (i / 180) ** 1.3, x = tipX + d, jag = Math.min(30, d * .14);
      const y = axis(x) + dir * (H * open * (d / W) ** .92 + jag * len * (.7 * noise(x / 90 + dir * 50 + t / 900) + .35 * noise(x / 26 + dir * 90 - t / 300) + .2 * noise(x / 8 + dir * 20)));
      return { x, y, d };
    });
    const top = edge(-1), bottom = edge(1);

    const gap = [...top].reverse().concat(bottom).map((q) => `${((q.x / W) * 100).toFixed(2)}% ${((q.y / H) * 100).toFixed(2)}%`);
    // Percentages, because the page zoom (--ui-zoom) would scale pixels.
    cut(`polygon(0 0, 110% 0, ${gap.join(',')}, 110% 100%, 0 100%)`);

    // First light through the gap, gone by the time the page is open.
    const line = (pts: { x: number; y: number }[], from = true) => pts.forEach((q, i) => (i || !from ? g.lineTo(q.x, q.y) : g.moveTo(q.x, q.y)));
    g.globalCompositeOperation = 'source-over';
    g.beginPath(); line([...top].reverse()); line(bottom, false); g.closePath();
    g.fillStyle = `rgba(255, 244, 226, ${.7 * (1 - smooth(p / .8))})`; g.fill();

    g.globalCompositeOperation = 'lighter';
    const cast = g.createRadialGradient(tipX, axis(tipX), 0, tipX, axis(tipX), W * .5);
    cast.addColorStop(0, 'rgba(40, 100, 255, .3)'); cast.addColorStop(1, 'rgba(40, 100, 255, 0)');
    g.fillStyle = cast; g.fillRect(0, 0, W, H);

    for (const [pts, dir] of [[top, -1], [bottom, 1]] as const) {
      const { tx, ty, nx, ny } = way(dir);
      // A soft glow, then many thin layers of blue flame swept back into the night, away from the point.
      g.lineJoin = 'round';
      g.strokeStyle = 'rgba(24, 84, 255, .05)';
      for (let width = 16; width <= 118; width += 17) { g.lineWidth = width; g.beginPath(); line(pts); g.stroke(); }
      g.fillStyle = 'rgba(28, 96, 255, .13)';
      for (let k = 1; k <= 9; k++) {
        const outer = pts.map((q) => {
          const reach = Math.min(1, q.d / 420) * k * (9 + 6 * noise(q.x / 9 + k * 31 - t / 160) + 6 * noise(q.x / 70 + k * 3 + t / 400));
          return { x: q.x + reach * (nx + .9 * tx), y: q.y + reach * (ny + .9 * ty) };
        });
        g.beginPath(); line(pts); line(outer.reverse(), false); g.closePath(); g.fill();
      }
      for (const [width, color] of [[14, 'rgba(50, 130, 255, .35)'], [6, 'rgba(150, 200, 255, .7)'], [2.5, '#ffffff']] as const) {
        g.lineWidth = width; g.strokeStyle = color; g.beginPath(); line(pts); g.stroke();
      }
      // A thinner, broken bolt just inside the gap.
      g.lineWidth = 1.5; g.strokeStyle = 'rgba(90, 160, 255, .6)'; g.setLineDash([160, 70, 50, 110]); g.lineDashOffset = t / 6;
      g.beginPath(); line(pts.map((q) => { const inside = Math.min(16, q.d * .05) * (1.2 + noise(q.x / 22 + dir * 7 + t / 200)); return { x: q.x - nx * inside, y: q.y - ny * inside }; })); g.stroke();
      g.setLineDash([]);
    }

    if (tipX > 0 && tipX < W) for (let n = 0; n < 2; n++) {
      sparks.push({ x: tipX, y: axis(tipX), vx: (Math.random() - .5) * 300, vy: (Math.random() - .5) * 600, age: 0, life: .3 + Math.random() * .5, color: '#8cc8ff' });
    }
    canvas.style.opacity = String(1 - smooth((p - .82) / .18));
  };

  const tick = (now: number) => {
    const dt = Math.min(now - last, 100); // coming back to a hidden tab carries on from where it stopped
    last = now; t += dt;
    setStage(t >= ripAt ? RIP_AT : t >= WORDS_AT ? WORDS_AT : t >= LOGO_AT ? LOGO_AT : 0);
    g.clearRect(0, 0, W, H);
    g.globalCompositeOperation = 'lighter';
    crackers();
    if (t >= ripAt && tearing === 'no') startTear();
    if (tearing === 'yes') rip(clamp((t - ripAt) / RIP_MS));
    drawSparks(dt / 1000);
    if (tearing === 'yes' && t >= ripAt + RIP_MS) return done();
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', resize); end(); };
}
