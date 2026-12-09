import { useEffect, useState } from 'react';
import { LogOut, Menu, X, type LucideIcon } from 'lucide-react';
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
    // Di layar kecil sidebar selalu mulai tertutup agar tidak menutupi konten.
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
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-background px-3">
        {items.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setOpen((value) => !value)}
            aria-label={open ? 'Tutup menu' : 'Buka menu'}
            aria-expanded={open}
          >
            {open ? <X /> : <Menu />}
          </Button>
        )}
        <strong>Ruang Didik</strong>
        <span className="flex-1" />
        <span className="hidden text-sm text-muted-foreground sm:inline">{user}</span>
        <Button type="button" size="sm" variant="outline" onClick={onLogout}>
          <LogOut />
          Keluar
        </Button>
      </header>

      <div className="flex">
        {items.length > 0 && open && mobile && (
          <button
            type="button"
            aria-label="Tutup menu"
            className="fixed inset-0 z-40 bg-black/50 md:hidden"
            onClick={() => setOpen(false)}
          />
        )}
        {items.length > 0 && (
          <aside
            className={cn(
              'z-50 w-60 shrink-0 border-r border-border bg-card',
              'fixed inset-y-0 left-0 top-14 md:static md:top-auto',
              open ? 'translate-x-0' : '-translate-x-full md:hidden',
            )}
          >
            <nav className="grid gap-1 p-3" aria-label="Navigasi utama">
              {items.map((item) => (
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
              ))}
            </nav>
          </aside>
        )}

        <main className="mx-auto w-full min-w-0 max-w-[1180px] flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
