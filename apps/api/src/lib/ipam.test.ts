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
