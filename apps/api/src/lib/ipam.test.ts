import { expect, it } from 'vitest';
import { nextFree, parseCidr } from './ipam.js';

it('skips gateway and used addresses', () => {
  expect(nextFree('10.1.0.0/24', ['10.1.0.2'], '10.1.0.1')).toBe('10.1.0.3');
});
it('returns null when the subnet is full', () => {
  expect(nextFree('10.1.0.0/30', ['10.1.0.2'], '10.1.0.1')).toBeNull();
});
it('parses prefixes', () => {
  expect(parseCidr('192.168.5.77/16').prefix).toBe(16);
});

it('respects an allocation pool', () => {
  expect(nextFree('10.1.0.0/24', ['10.1.0.100'], '10.1.0.1', { start: '10.1.0.100', end: '10.1.0.101' })).toBe('10.1.0.101');
  expect(nextFree('10.1.0.0/24', ['10.1.0.100'], '10.1.0.1', { start: '10.1.0.100', end: '10.1.0.100' })).toBeNull();
});

it('handles addresses above 128.0.0.0', () => {
  expect(nextFree('185.40.12.0/26', ['185.40.12.2'], '185.40.12.1')).toBe('185.40.12.3');
});
