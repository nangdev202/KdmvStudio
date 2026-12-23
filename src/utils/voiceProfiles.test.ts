import { expect, it } from 'vitest';
import { withNextStart } from './voiceProfiles';

it('gives each line the start of the line after it, also when only some are voiced again', () => {
  const all = [{ index: 1, startSec: 0 }, { index: 2, startSec: 3 }, { index: 3, startSec: 9 }];
  expect(withNextStart([all[1], all[2]], all).map((l) => l.nextStartSec)).toEqual([9, undefined]);
});
