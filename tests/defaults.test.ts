import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS } from '../src/lib/defaults';

describe('new account defaults', () => {
  it('starts every new account on a cycling plan', () => {
    expect(DEFAULT_PREFS.sport).toBe('cycling');
  });
});
