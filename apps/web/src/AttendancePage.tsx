import { useState } from 'react';
import { Button } from '@/components/ui/button.js';
import { PageHeader } from './components/common/page-header.js';
import { AttendanceDevices } from './components/attendance/attendance-devices.js';
import { AttendanceRecap } from './components/attendance/attendance-recap.js';

export function AttendancePage({
  canManageDevices,
  canCorrect,
  canManage,
}: {
  canManageDevices: boolean;
  canCorrect: boolean;
  canManage: boolean;
}) {
  const [tab, setTab] = useState<'recap' | 'devices'>('recap');
  const current = tab === 'devices' && !canManageDevices ? 'recap' : tab;

  return (
    <div className="grid gap-4">
      <PageHeader
        title="Absensi"
        description="Rekap kehadiran siswa, koreksi absensi, dan monitor perangkat IoT."
      />
      <div className="grid grid-cols-2 gap-1 sm:inline-flex sm:w-fit sm:rounded-lg sm:border sm:border-border sm:bg-muted/60 sm:p-1">
        <Button
          type="button"
          size="sm"
          variant={current === 'recap' ? 'default' : 'ghost'}
          aria-pressed={current === 'recap'}
          onClick={() => setTab('recap')}
        >
          Rekap &amp; Koreksi
        </Button>
        {canManageDevices && (
          <Button
            type="button"
            size="sm"
            variant={current === 'devices' ? 'default' : 'ghost'}
            aria-pressed={current === 'devices'}
            onClick={() => setTab('devices')}
          >
            Perangkat
          </Button>
        )}
      </div>
      {current === 'devices' ? (
        <AttendanceDevices />
      ) : (
        <AttendanceRecap canCorrect={canCorrect} canManage={canManage} />
      )}
    </div>
  );
}
