export interface DepartmentSnapshot {
  id: string;
  tenantId: string;
  name: string;
  parentId: string | null;
}

/** A department / sub-unit within exactly one organization (Art. IV). */
export type Department = DepartmentSnapshot;

export const makeDepartment = (s: DepartmentSnapshot): Department => ({ ...s });
