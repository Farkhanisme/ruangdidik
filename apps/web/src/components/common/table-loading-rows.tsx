import { Skeleton } from '@/components/ui/skeleton.js';
import { TableCell, TableRow } from '@/components/ui/table.js';

export function TableLoadingRows({
  columns,
  rows = 3,
  label = 'Memuat data…',
}: {
  columns: number;
  rows?: number;
  label?: string;
}) {
  return (
    <>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <TableRow key={rowIndex}>
          {Array.from({ length: columns }).map((_, columnIndex) => (
            <TableCell key={columnIndex}>
              {rowIndex === 0 && columnIndex === 0 && (
                <span role="status" className="sr-only">
                  {label}
                </span>
              )}
              <Skeleton className="h-4 w-full min-w-24 max-w-40" />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </>
  );
}
