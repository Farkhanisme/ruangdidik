export const ROLES: { value: string; label: string }[] = [
  { value: 'school_admin', label: 'Administrator Sekolah' },
  { value: 'principal', label: 'Kepala Sekolah' },
  { value: 'teacher_staff', label: 'Guru / Staf' },
  { value: 'student', label: 'Siswa' },
  { value: 'guardian', label: 'Wali Murid' },
];

export const roleLabel = (role: string) => ROLES.find((item) => item.value === role)?.label ?? role;
