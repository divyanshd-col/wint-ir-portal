import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdPage } from '../components/quality/holdPage';

test('holds the page only while the opened panel fits on screen', () => {
  const root = { style: { overflow: '' } };
  let wide = true;
  Object.assign(globalThis, {
    document: { documentElement: root, querySelector: () => ({ offsetHeight: 50, getBoundingClientRect: () => ({ height: 50 }) }) },
    window: { innerHeight: 800, matchMedia: () => ({ matches: wide }), addEventListener() {}, removeEventListener() {} },
    ResizeObserver: class { constructor(private run: () => void) {} observe() { this.run(); } disconnect() {} },
  });
  let scrolls = 0;
  const open = (height: number) => holdPage({
    previousElementSibling: { style: {}, scrollIntoView: () => { scrolls++; }, getBoundingClientRect: () => ({ top: 0 }) },
    getBoundingClientRect: () => ({ bottom: height }),
  } as unknown as HTMLElement)!;

  const close = open(700);
  assert.equal(root.style.overflow, 'hidden');
  close();
  assert.equal(root.style.overflow, '', 'closing releases the page');

  open(900)();
  assert.equal(root.style.overflow, '', 'too tall: stays scrollable');

  wide = false;
  open(700)();
  assert.equal(scrolls, 1, 'stacked layout is never held');
});
