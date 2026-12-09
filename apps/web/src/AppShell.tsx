import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, LogOut, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button.js';
import { cn } from '@/lib/utils.js';
import { ThemeToggle } from './ThemeToggle.js';

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
}

export function AppShell({
  user,
  items,
  current,
  onSelect,
  onLogout,
  children,
}: {
  user: string;
  items: NavItem[];
  current: string | undefined;
  onSelect: (id: string) => void;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(() => {
    // Di layar kecil sidebar mulai tertutup (rail) agar konten tetap lapang.
    if (window.innerWidth < 768) return false;
    return localStorage.getItem('simos.sidebar') !== 'closed';
  });
  const [mobile, setMobile] = useState(() => window.innerWidth < 768);

  useEffect(() => {
    localStorage.setItem('simos.sidebar', open ? 'open' : 'closed');
  }, [open]);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const sync = () => setMobile(query.matches);
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  const select = (id: string) => {
    onSelect(id);
    if (mobile) setOpen(false);
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-background px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <img src="/logo-ruang-didik-v4.svg" alt="" className="size-7 shrink-0 rounded-lg" />
          <strong className="truncate text-[15px] font-bold tracking-tight">Ruang Didik</strong>
        </div>
        <span className="flex-1" />
        <span className="hidden max-w-64 truncate text-[13px] text-muted-foreground sm:inline">
          {user}
        </span>
        <ThemeToggle />
        <Button type="button" size="sm" variant="outline" onClick={onLogout}>
          <LogOut />
          Keluar
        </Button>
      </header>

      <div className="flex items-start">
        {items.length > 0 && open && mobile && (
          <button
            type="button"
            aria-label="Tutup menu"
            className="fixed inset-0 top-14 z-40 bg-black/50 md:hidden"
            onClick={() => setOpen(false)}
          />
        )}

        {items.length > 0 && (
          <aside
            className={cn(
              'z-50 shrink-0 border-r border-border bg-card',
              'md:sticky md:top-14 md:z-0 md:h-[calc(100vh_-_3.5rem)] md:overflow-y-auto',
              open ? 'fixed inset-y-0 left-0 top-14 w-60' : 'w-14',
            )}
          >
            <div className={cn('flex px-2.5 py-2.5', open ? 'justify-end' : 'justify-center')}>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground"
                onClick={() => setOpen((value) => !value)}
                aria-label={open ? 'Tutup menu' : 'Buka menu'}
                aria-expanded={open}
              >
                {open ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}
              </Button>
            </div>
            <nav className="grid gap-0.5 px-2.5 pb-3.5" aria-label="Navigasi utama">
              {items.map((item) =>
                open ? (
                  <Button
                    key={item.id}
                    type="button"
                    variant={current === item.id ? 'default' : 'ghost'}
                    className="h-9 justify-start gap-2.5 rounded-[9px] px-2.5 font-medium"
                    aria-current={current === item.id ? 'page' : undefined}
                    onClick={() => select(item.id)}
                  >
                    <item.icon className="size-[18px]" />
                    {item.label}
                  </Button>
                ) : (
                  <Button
                    key={item.id}
                    type="button"
                    size="icon"
                    variant={current === item.id ? 'default' : 'ghost'}
                    title={item.label}
                    aria-label={item.label}
                    aria-current={current === item.id ? 'page' : undefined}
                    className="h-9 rounded-[9px]"
                    onClick={() => select(item.id)}
                  >
                    <item.icon className="size-[18px]" />
                  </Button>
                ),
              )}
            </nav>
          </aside>
        )}

        <main className="mx-auto w-full min-w-0 max-w-[1240px] flex-1 p-5 md:p-7">{children}</main>
      </div>
    </div>
  );
}
