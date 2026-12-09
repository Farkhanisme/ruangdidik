import { useEffect, useState } from 'react';
import { Toaster as Sonner } from 'sonner';

function useDarkClass() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const sync = () => setDark(document.documentElement.classList.contains('dark'));
    window.addEventListener('simos-theme', sync);
    return () => window.removeEventListener('simos-theme', sync);
  }, []);
  return dark;
}

export function Toaster() {
  const dark = useDarkClass();
  return <Sonner theme={dark ? 'dark' : 'light'} position="bottom-right" richColors closeButton />;
}
