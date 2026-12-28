import { describe, expect, it } from 'vitest';
import styles from '../../styles.css?raw';
import { PARKED, pagePlace } from './pagePlace.ts';

const slot = { left: 300, top: 40, width: 500, height: 700 };

describe('pagePlace', () => {
  it('puts a page over its slot, never faint, also while its picture is taken', () => {
    const over = { faint: false, box: { left: '300px', top: '40px', width: '500px', height: '700px' } };
    expect(pagePlace(slot, 100, 0)).toEqual(over);
    expect(pagePlace(slot, 100, 12_100)).toEqual(over);
  });

  it('keeps a page without a slot in the window until its time is over, then parks it', () => {
    expect(pagePlace(null, 100, 12_100)).toEqual({ faint: true, box: { ...PARKED, left: '0px' } });
    expect(pagePlace(null, 12_100, 12_100)).toEqual({ faint: false, box: PARKED });
    expect(pagePlace(null, 100, 0)).toEqual({ faint: false, box: PARKED });
  });

  it('is too faint to see and out of the pointer’s way', () => {
    const at = styles.indexOf('[data-web-preview-faint] {');
    const rule = styles.slice(at, styles.indexOf('}', at));
    expect(rule).toContain('opacity: 0.001;');
    expect(rule).toContain('pointer-events: none !important;');
  });
});
