import { describe, expect, it } from 'vitest';
import { isResultReleased } from './release.js';

const end = new Date('2026-12-10T10:00:00Z');

describe('isResultReleased', () => {
  it('immediate selalu terbuka', () => {
    expect(
      isResultReleased({ policy: 'immediate', releasedAt: null, scheduledEndAt: end, now: end }),
    ).toBe(true);
  });

  it('after_window menunggu jadwal selesai, manual menunggu rilis', () => {
    const before = new Date('2026-12-10T09:00:00Z');
    expect(
      isResultReleased({
        policy: 'after_window',
        releasedAt: null,
        scheduledEndAt: end,
        now: before,
      }),
    ).toBe(false);
    expect(
      isResultReleased({ policy: 'after_window', releasedAt: null, scheduledEndAt: end, now: end }),
    ).toBe(true);

    expect(
      isResultReleased({ policy: 'manual', releasedAt: null, scheduledEndAt: end, now: end }),
    ).toBe(false);
    expect(
      isResultReleased({ policy: 'manual', releasedAt: end, scheduledEndAt: end, now: before }),
    ).toBe(true);
  });
});
