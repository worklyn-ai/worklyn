import * as React from 'react';
import { Switch as SwitchPrimitive } from 'radix-ui';
import { cn } from '@/lib/utils';

/** An on/off setting that takes effect at once. */
function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        'peer group/switch relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full p-0.5 outline-none',
        'bg-foreground/12 shadow-[inset_0_1px_2px_rgb(0_0_0/0.12)] transition-[background-color,box-shadow] duration-200 ease-out',
        'hover:bg-foreground/18 data-[state=checked]:bg-primary data-[state=checked]:hover:bg-primary/90',
        'focus-visible:ring-[3px] focus-visible:ring-ring/50',
        'disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          'pointer-events-none block size-4 rounded-full bg-white shadow-[0_1px_3px_rgb(0_0_0/0.25),0_0_0_0.5px_rgb(0_0_0/0.06)]',
          'transition-[translate,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
          'translate-x-0 data-[state=checked]:translate-x-4',
          // A small stretch while pressed, like a native switch.
          'group-active/switch:w-[18px] group-active/switch:data-[state=checked]:translate-x-[14px]',
        )}
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
