import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdPage } from '../components/quality/holdPage';

const root = { style: { overflow: '' }, classList: { contains: () => false } };
let wide = true;
let wheel: (e: unknown) => void = () => {};
Object.assign(globalThis, {
  document: { documentElement: root, querySelector: () => ({ offsetHeight: 50, getBoundingClientRect: () => ({ height: 50 }) }) },
  window: {
    innerHeight: 800, matchMedia: () => ({ matches: wide }), removeEventListener() {},
    addEventListener(type: string, fn: (e: unknown) => void) { if (type === 'wheel') wheel = fn; },
  },
  getComputedStyle: () => ({ getPropertyValue: () => '8px' }),
  ResizeObserver: class { constructor(private run: () => void) {} observe() { this.run(); } disconnect() {} },
});
let scrolls = 0;
const open = (height: number) => holdPage({
  previousElementSibling: { style: {}, scrollIntoView: () => { scrolls++; }, getBoundingClientRect: () => ({ top: 0 }) },
  getBoundingClientRect: () => ({ bottom: height }),
} as unknown as HTMLElement)!;

test('holds the page only while the opened panel fits on screen', () => {
  const close = open(700);
  assert.equal(root.style.overflow, 'hidden');
  close();
  assert.equal(root.style.overflow, '', 'closing releases the page');

  open(900)();
  assert.equal(root.style.overflow, '', 'too tall: stays scrollable');

  wide = false;
  open(700)();
  assert.equal(scrolls, 1, 'stacked layout is never held');
  wide = true;
});

test('lets go on the second scroll outside the transcript', () => {
  const at = (timeStamp: number, transcript = false) => wheel({
    timeStamp, deltaY: 100, deltaX: 0,
    target: { classList: { contains: () => transcript }, parentElement: null, scrollHeight: 0, clientHeight: 0, scrollTop: 0 },
  });
  Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: 'visible', getPropertyValue: () => '8px' }) });
  const close = open(700);
  at(1000, true); at(2000, true); at(3000, true);
  assert.equal(root.style.overflow, 'hidden', 'transcript scrolling never counts');
  at(4000); at(4100); at(4200);
  assert.equal(root.style.overflow, 'hidden', 'one continuous scroll counts once');
  at(5000);
  assert.equal(root.style.overflow, '', 'second scroll lets go');
  close();
});
