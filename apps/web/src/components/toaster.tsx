import { Toaster as Sonner } from 'sonner';
import { useTheme } from '@/lib/theme';

export function Toaster() {
  const { resolved } = useTheme();
  return (
    <Sonner
      theme={resolved}
      position="bottom-right"
      toastOptions={{
        classNames: {
          toast: 'glass !rounded-xl !border-border !bg-popover/90 !text-foreground',
          description: '!text-muted-foreground',
        },
      }}
    />
  );
}
