import { useEffect, useState } from 'react';
import { LogOut, PanelLeftClose, PanelLeftOpen, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button.js';
import { cn } from '@/lib/utils.js';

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
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-background px-3">
        <div className="flex min-w-0 items-center gap-2">
          <img src="/logo.svg" alt="" className="size-8 shrink-0" />
          <strong className="truncate">Ruang Didik</strong>
        </div>
        <span className="flex-1" />
        <span className="hidden truncate text-sm text-muted-foreground sm:inline">{user}</span>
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
            <div className={cn('flex p-2', open ? 'justify-end' : 'justify-center')}>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setOpen((value) => !value)}
                aria-label={open ? 'Tutup menu' : 'Buka menu'}
                aria-expanded={open}
              >
                {open ? <PanelLeftClose /> : <PanelLeftOpen />}
              </Button>
            </div>
            <nav className="grid gap-1 px-2 pb-3" aria-label="Navigasi utama">
              {items.map((item) =>
                open ? (
                  <Button
                    key={item.id}
                    type="button"
                    variant={current === item.id ? 'default' : 'ghost'}
                    className="justify-start gap-2"
                    aria-current={current === item.id ? 'page' : undefined}
                    onClick={() => select(item.id)}
                  >
                    <item.icon className="size-4" />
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
                    onClick={() => select(item.id)}
                  >
                    <item.icon className="size-4" />
                  </Button>
                ),
              )}
            </nav>
          </aside>
        )}

        <main className="mx-auto w-full min-w-0 max-w-[1180px] flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
