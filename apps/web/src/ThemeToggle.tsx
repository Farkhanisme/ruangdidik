import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Button } from '@/components/ui/button.js';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.js';
import {
  getTheme,
  resolveTheme,
  setTheme,
  watchSystemTheme,
  type ThemeChoice,
} from './lib/theme.js';

export function ThemeToggle() {
  const [choice, setChoice] = useState<ThemeChoice>(() => getTheme());
  const [resolved, setResolved] = useState<'light' | 'dark'>(() => resolveTheme(getTheme()));

  useEffect(() => {
    setResolved(resolveTheme(choice));
    const stop = watchSystemTheme(() => setResolved(resolveTheme(getTheme())));
    return stop;
  }, [choice]);

  const pick = (value: string) => {
    const next = value as ThemeChoice;
    setChoice(next);
    setTheme(next);
    setResolved(resolveTheme(next));
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label="Ganti tema"
          title="Ganti tema"
        >
          {resolved === 'dark' ? <Moon /> : <Sun />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={choice} onValueChange={pick}>
          <DropdownMenuRadioItem value="light">
            <Sun /> Terang
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <Moon /> Gelap
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">
            <Monitor /> Sistem
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
