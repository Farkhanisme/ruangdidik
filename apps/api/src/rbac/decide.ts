export type AssignmentEffect = 'grant' | 'deny';

/** `resourceType = 'school'` berlaku untuk semua resource anak di sekolah itu. */
export interface Resource {
  type: string;
  id?: string | null;
}

export interface AssignmentRow {
  permissionCode: string;
  effect: AssignmentEffect;
  resourceType: string;
  resourceId: string | null;
  validFrom: Date;
  validTo: Date | null;
}

export interface DecisionInput {
  permission: string;
  resource: Resource;
  rolePermissions: readonly string[];
  subRolePermissions: readonly string[];
  assignments: readonly AssignmentRow[];
  now?: Date;
}

function isActive(assignment: AssignmentRow, now: Date): boolean {
  return assignment.validFrom <= now && (assignment.validTo === null || assignment.validTo > now);
}

/** Assignment sekolah memenuhi pemeriksaan resource anak; resource anak tidak memenuhi level sekolah. */
function covers(assignment: AssignmentRow, resource: Resource): boolean {
  if (assignment.resourceType === 'school') return true;
  return (
    assignment.resourceType === resource.type && assignment.resourceId === (resource.id ?? null)
  );
}

/**
 * Deny menang atas grant pada resource mana pun (deny sekolah menutup semua anak).
 * Grant assignment pada satu resource tidak memenuhi pemeriksaan level sekolah.
 */
export function decide(input: DecisionInput): boolean {
  const now = input.now ?? new Date();
  const relevant = input.assignments.filter(
    (row) => row.permissionCode === input.permission && isActive(row, now),
  );

  if (relevant.some((row) => row.effect === 'deny' && covers(row, input.resource))) return false;

  if (
    input.rolePermissions.includes(input.permission) ||
    input.subRolePermissions.includes(input.permission)
  ) {
    return true;
  }

  return relevant.some((row) => row.effect === 'grant' && covers(row, input.resource));
}
