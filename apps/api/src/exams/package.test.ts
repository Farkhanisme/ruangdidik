import { describe, expect, it } from 'vitest';
import { checksumOf, packageJson, signChecksum, type PackagePayload } from './package.js';

const payload: PackagePayload = {
  exam: { id: 'exam-1', title: 'Ujian' },
  classes: [{ id: 'class-1', name: 'VII A', gradeLevel: 7 }],
  questions: [
    {
      id: 'q-1',
      position: 1,
      code: null,
      stemText: '<p>1 + 1</p>',
      direction: 'ltr',
      groupId: null,
      stimulus: null,
      scoreWeight: 1,
      options: [
        { id: 'o-1', label: 'A', contentText: '2', contentMediaId: null, isCorrect: true },
        { id: 'o-2', label: 'B', contentText: '3', contentMediaId: null, isCorrect: false },
      ],
    },
  ],
};

describe('paket ujian', () => {
  it('checksum deterministik dan berubah bila isi berubah', () => {
    const first = checksumOf(packageJson(payload));
    const second = checksumOf(packageJson(payload));
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toBe(first);

    const changed = structuredClone(payload);
    changed.questions[0]!.stemText = '<p>2 + 2</p>';
    expect(checksumOf(packageJson(changed))).not.toBe(first);
  });

  it('tanda tangan HMAC bergantung pada secret', () => {
    const checksum = checksumOf(packageJson(payload));
    const signature = signChecksum('rahasia-satu', checksum);
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    expect(signChecksum('rahasia-satu', checksum)).toBe(signature);
    expect(signChecksum('rahasia-dua', checksum)).not.toBe(signature);
  });
});
