// CC-12/2 the shared chart look, from the theme's tokens.
import { expect, test } from 'vitest';
import { chartTemplate, type ChartTokens } from '../../src/components/chart-look';

const TOKENS: ChartTokens = {
  bg: '#ffffff',
  fg: '#222222',
  muted: '#6b6b6b',
  border: '#d9d9d9',
  highlight: '#e8772e',
  fontBody: 'Helvetica, Arial, sans-serif',
  palette: ['#4c72b0', '#8c8c8c', '#7a9cc6', '#555555', '#b0c4de'],
};

test('CC-12/2 backgrounds, font and colour order come from the theme', () => {
  const { layout } = chartTemplate(TOKENS) as { layout: Record<string, any> };
  expect(layout.paper_bgcolor).toBe(TOKENS.bg);
  expect(layout.plot_bgcolor).toBe(TOKENS.bg);
  expect(layout.font.family).toBe(TOKENS.fontBody);
  expect(layout.font.color).toBe(TOKENS.fg);
  expect(layout.colorway).toEqual([...TOKENS.palette]);
});

test('CC-12/2 a dark theme gives a dark chart', () => {
  const dark = { ...TOKENS, bg: '#1b1b1d', fg: '#e6e6e6' };
  const { layout } = chartTemplate(dark) as { layout: Record<string, any> };
  expect(layout.paper_bgcolor).toBe('#1b1b1d');
  expect(layout.font.color).toBe('#e6e6e6');
});
