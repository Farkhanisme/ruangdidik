import { describe, expect, it } from 'vitest';
import { decide, type AssignmentRow } from './decide.js';

const now = new Date('2026-12-09T00:00:00Z');

const assignment = (
  over: Partial<AssignmentRow> & Pick<AssignmentRow, 'permissionCode'>,
): AssignmentRow => ({
  effect: 'grant',
  resourceType: 'school',
  resourceId: null,
  validFrom: new Date('2026-12-01T00:00:00Z'),
  validTo: null,
  ...over,
});

const base = {
  permission: 'finance.expense.record',
  resource: { type: 'school' },
  rolePermissions: [] as string[],
  subRolePermissions: [] as string[],
  assignments: [] as AssignmentRow[],
  now,
};

describe('decide', () => {
  it('memberi izin dari role atau sub-role', () => {
    expect(decide({ ...base, rolePermissions: ['finance.expense.record'] })).toBe(true);
    expect(decide({ ...base, subRolePermissions: ['finance.expense.record'] })).toBe(true);
    expect(decide(base)).toBe(false);
  });

  it('assignment sekolah memenuhi pemeriksaan resource anak', () => {
    expect(
      decide({
        ...base,
        resource: { type: 'fund_component', id: 'dana-a' },
        assignments: [assignment({ permissionCode: 'finance.expense.record' })],
      }),
    ).toBe(true);
  });

  it('assignment satu resource tidak memenuhi pemeriksaan level sekolah', () => {
    expect(
      decide({
        ...base,
        assignments: [
          assignment({
            permissionCode: 'finance.expense.record',
            resourceType: 'fund_component',
            resourceId: 'dana-a',
          }),
        ],
      }),
    ).toBe(false);
  });

  it('assignment resource lain tidak berlaku', () => {
    expect(
      decide({
        ...base,
        resource: { type: 'class', id: 'kelas-a' },
        assignments: [
          assignment({
            permissionCode: 'finance.expense.record',
            resourceType: 'class',
            resourceId: 'kelas-b',
          }),
        ],
      }),
    ).toBe(false);
  });

  it('deny menang atas grant, termasuk deny sekolah atas grant anak', () => {
    expect(
      decide({
        ...base,
        rolePermissions: ['finance.expense.record'],
        assignments: [assignment({ permissionCode: 'finance.expense.record', effect: 'deny' })],
      }),
    ).toBe(false);

    expect(
      decide({
        ...base,
        resource: { type: 'fund_component', id: 'dana-a' },
        assignments: [
          assignment({
            permissionCode: 'finance.expense.record',
            resourceType: 'fund_component',
            resourceId: 'dana-a',
          }),
          assignment({ permissionCode: 'finance.expense.record', effect: 'deny' }),
        ],
      }),
    ).toBe(false);
  });

  it('deny pada satu resource tidak menutup resource lain', () => {
    expect(
      decide({
        ...base,
        resource: { type: 'fund_component', id: 'dana-b' },
        rolePermissions: ['finance.expense.record'],
        assignments: [
          assignment({
            permissionCode: 'finance.expense.record',
            effect: 'deny',
            resourceType: 'fund_component',
            resourceId: 'dana-a',
          }),
        ],
      }),
    ).toBe(true);
  });

  it('mengabaikan assignment kedaluwarsa dan yang belum berlaku', () => {
    const expired = {
      ...base,
      assignments: [
        assignment({
          permissionCode: 'finance.expense.record',
          validFrom: new Date('2026-11-01T00:00:00Z'),
          validTo: new Date('2026-11-30T00:00:00Z'),
        }),
      ],
    };
    expect(decide(expired)).toBe(false);

    // Deny kedaluwarsa juga tidak boleh menghalangi grant role.
    expect(
      decide({
        ...base,
        rolePermissions: ['finance.expense.record'],
        assignments: [
          assignment({
            permissionCode: 'finance.expense.record',
            effect: 'deny',
            validTo: new Date('2026-12-08T00:00:00Z'),
          }),
        ],
      }),
    ).toBe(true);

    expect(
      decide({
        ...base,
        assignments: [
          assignment({
            permissionCode: 'finance.expense.record',
            validFrom: new Date('2026-12-10T00:00:00Z'),
          }),
        ],
      }),
    ).toBe(false);
  });

  it('hanya menghitung permission yang diminta', () => {
    expect(
      decide({ ...base, assignments: [assignment({ permissionCode: 'finance.income.record' })] }),
    ).toBe(false);
  });
});
