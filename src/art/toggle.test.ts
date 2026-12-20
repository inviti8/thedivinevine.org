import { describe, expect, it } from 'vitest';
import { choiceFrom, decide } from './toggle';

describe('switching the art layer on and off', () => {
  it('reads the choice from the page address', () => {
    expect(choiceFrom('?art=on')).toBe('on');
    expect(choiceFrom('?x=1&art=off')).toBe('off');
    expect(choiceFrom('?art=default')).toBe('default');
    expect(choiceFrom('?art=maybe')).toBeNull();
    expect(choiceFrom('')).toBeNull();
  });

  it("lets a browser's own choice win over the site-wide switch", () => {
    expect(decide(true, null)).toBe(true);
    expect(decide(false, null)).toBe(false);
    expect(decide(false, 'on')).toBe(true);
    expect(decide(true, 'off')).toBe(false);
  });
});
