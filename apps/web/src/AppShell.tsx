import { useEffect, useRef, useState } from 'react';
import {
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button.js';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.js';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet.js';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip.js';
import { cn } from '@/lib/utils.js';
import { ThemeToggle } from './ThemeToggle.js';

export interface NavItem {
  id: string;
  label: string;
  icon: LucideIcon;
}

function SidebarNav({
  items,
  current,
  collapsed,
  onSelect,
}: {
  items: NavItem[];
  current: string | undefined;
  collapsed: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <nav aria-label="Navigasi utama" className="grid gap-1">
      <p
        className={cn(
          'px-2.5 pb-1.5 text-[11px] font-medium text-sidebar-muted',
          collapsed && 'sr-only',
        )}
      >
        Menu utama
      </p>
      {items.map((item) => {
        const active = current === item.id;
        const button = (
          <Button
            key={collapsed ? undefined : item.id}
            type="button"
            variant="ghost"
            size={collapsed ? 'icon' : 'default'}
            className={cn(
              'h-10 gap-2.5 rounded-lg px-2.5',
              collapsed ? 'w-10 justify-center px-0' : 'w-full justify-start',
              'focus-visible:ring-sidebar-fg focus-visible:ring-offset-sidebar',
              active
                ? 'bg-sidebar-active font-semibold text-sidebar-fg hover:bg-sidebar-active hover:text-sidebar-fg'
                : 'font-medium text-sidebar-muted hover:bg-sidebar-active hover:text-sidebar-fg',
            )}
            aria-current={active ? 'page' : undefined}
            aria-label={collapsed ? item.label : undefined}
            onClick={() => onSelect(item.id)}
          >
            <item.icon className="size-[18px]" aria-hidden="true" />
            {!collapsed && <span className="truncate">{item.label}</span>}
          </Button>
        );

        if (!collapsed) return button;

        return (
          <Tooltip key={item.id}>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent side="right">{item.label}</TooltipContent>
          </Tooltip>
        );
      })}
    </nav>
  );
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
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem('simos.sidebar') === 'closed',
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  const activeLabel = items.find((item) => item.id === current)?.label;

  useEffect(() => {
    localStorage.setItem('simos.sidebar', collapsed ? 'closed' : 'open');
  }, [collapsed]);

  const select = (id: string) => {
    onSelect(id);
    setMobileOpen(false);
  };

  return (
    <TooltipProvider>
      <div className="min-h-screen bg-background md:flex">
        {items.length > 0 && (
          <aside
            className={cn(
              'sticky top-0 hidden h-screen shrink-0 flex-col border-r border-sidebar-line bg-sidebar text-sidebar-fg transition-[width] duration-200 md:flex',
              collapsed ? 'w-16' : 'w-60',
            )}
          >
            <div
              className={cn(
                'flex h-14 shrink-0 items-center gap-3 border-b border-sidebar-line px-4',
                collapsed && 'justify-center px-2',
              )}
            >
              <img
                src="/logo-ruang-didik-v4.svg"
                alt=""
                width={32}
                height={32}
                className="size-8 shrink-0 rounded-lg bg-sidebar-chip p-0.5"
              />
              {!collapsed && (
                <div className="min-w-0">
                  <strong className="block truncate text-[15px] font-bold tracking-tight">
                    Ruang Didik
                  </strong>
                  <span className="block truncate text-[11px] text-sidebar-muted">
                    Admin sekolah
                  </span>
                </div>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <SidebarNav
                items={items}
                current={current}
                collapsed={collapsed}
                onSelect={onSelect}
              />
            </div>

            <div className="border-t border-sidebar-line p-3">
              <Button
                type="button"
                variant="ghost"
                size={collapsed ? 'icon' : 'default'}
                className={cn(
                  'h-10 gap-2 text-sidebar-muted hover:bg-sidebar-active hover:text-sidebar-fg focus-visible:ring-sidebar-fg focus-visible:ring-offset-sidebar',
                  collapsed ? 'w-10 justify-center px-0' : 'w-full justify-start px-2.5',
                )}
                aria-expanded={!collapsed}
                aria-label={collapsed ? 'Lebarkan menu' : 'Ciutkan menu'}
                onClick={() => setCollapsed((value) => !value)}
              >
                {collapsed ? (
                  <PanelLeftOpen className="size-4" aria-hidden="true" />
                ) : (
                  <>
                    <PanelLeftClose className="size-4" aria-hidden="true" />
                    <span>Ciutkan menu</span>
                  </>
                )}
              </Button>
            </div>
          </aside>
        )}

        {items.length > 0 && (
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetContent
              side="left"
              className="w-72 gap-0 border-sidebar-line bg-sidebar p-0 text-sidebar-fg sm:max-w-xs"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                menuRef.current?.focus();
              }}
            >
              <SheetHeader className="h-14 flex-row items-center gap-3 border-b border-sidebar-line px-5 py-0">
                <img
                  src="/logo-ruang-didik-v4.svg"
                  alt=""
                  width={32}
                  height={32}
                  className="size-8 shrink-0 rounded-lg bg-sidebar-chip p-0.5"
                />
                <span className="text-base font-semibold">Ruang Didik</span>
                <SheetTitle className="sr-only">Navigasi utama</SheetTitle>
                <SheetDescription className="sr-only">
                  Menu navigasi halaman admin sekolah.
                </SheetDescription>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                <SidebarNav
                  items={items}
                  current={current}
                  collapsed={false}
                  onSelect={select}
                />
              </div>
            </SheetContent>
          </Sheet>
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-background/90 px-4 backdrop-blur md:px-6">
            {items.length > 0 && (
              <Button
                ref={menuRef}
                type="button"
                variant="ghost"
                size="icon"
                className="md:hidden"
                onClick={() => setMobileOpen(true)}
                aria-label="Buka menu"
                aria-expanded={mobileOpen}
              >
                <Menu className="size-5" aria-hidden="true" />
              </Button>
            )}
            <span className="min-w-0 truncate text-sm font-semibold">
              {activeLabel ?? 'Ruang Didik'}
            </span>
            <span className="flex-1" />
            <ThemeToggle />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="size-9 gap-2 px-0 sm:w-auto sm:px-3"
                  aria-label="Menu akun"
                >
                  <UserRound className="size-4" aria-hidden="true" />
                  <span className="hidden max-w-40 truncate text-sm font-medium sm:inline">
                    {user}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel className="font-normal">
                  <span className="block text-xs text-muted-foreground">Masuk sebagai</span>
                  <span className="mt-0.5 block truncate text-sm font-medium">{user}</span>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={onLogout}>
                  <LogOut aria-hidden="true" />
                  Keluar
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>

          <main className="mx-auto w-full min-w-0 max-w-[1240px] flex-1 p-4 md:p-7">
            {children}
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}
