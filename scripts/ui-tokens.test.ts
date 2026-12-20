import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { iqsTheme } from '../lib/quality';

test('one set of IQS score bands: green from 85, amber from 70, red below', () => {
  assert.deepEqual([85, 84.9, 70, 69.9].map(n => iqsTheme(n).label), ['Good', 'Average', 'Average', 'At Risk']);
});

test('every dark-mode variable a screen uses is defined', () => {
  const css = readFileSync('app/dark-theme.css', 'utf8');
  const code = ['components', 'app', 'lib'].flatMap(dir =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(f => /\.tsx?$/.test(f)).map(f => readFileSync(`${dir}/${f}`, 'utf8'))).join('\n');
  const used = new Set([...code.matchAll(/var\((--dk-(?:fg|bg|bd)-[0-9a-f]+)/g)].map(m => m[1]));
  assert.deepEqual([...used].filter(v => !css.includes(`${v}:`)), []);
});
