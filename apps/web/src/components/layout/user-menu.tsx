import { lazy, Suspense, useState } from 'react';
import { ChevronsUpDown, KeyRound, LogOut, Moon, Star, Sun, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { isBuilder } from '@worklyn/shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { UserAvatar } from '@/components/user-avatar';
import { openMyAccounts } from '@/lib/accounts';
import { errorMessage } from '@/lib/api';
import { useLogout, useMe } from '@/lib/queries';
import { useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';

/** With its photo cropper: only for who opens it. */
const ProfileSheet = lazy(async () => ({
  default: (await import('@/components/accounts/profile-sheet')).ProfileSheet,
}));

/** Worklyn's source. A quiet "star it" link in this menu, never a prompt (D173). */
const REPO_URL = 'https://github.com/worklyn-ai/worklyn';

/** `compact`: just the photo or initials, for the closed sidebar. */
export function UserMenu({
  compact = false,
  arrows = true,
}: {
  compact?: boolean;
  /** Off where something else sits at the end of the line. */
  arrows?: boolean;
}) {
  const { data: me } = useMe();
  const logout = useLogout();
  const { resolved, setTheme } = useTheme();
  const [profileOpen, setProfileOpen] = useState(false);
  if (!me) return null;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={compact ? `Account: ${me.user.name}` : undefined}
          className={cn(
            'flex min-w-0 items-center gap-3 rounded-xl p-2 text-left outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/60',
            !compact && 'w-full',
          )}
        >
          <UserAvatar name={me.user.name} url={me.user.avatarUrl} className="size-8 text-xs" />
          {!compact && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{me.user.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {me.user.client ?? me.organization.name}
                </span>
              </span>
              {arrows && <ChevronsUpDown className="h-4 w-4 text-muted-foreground" />}
            </>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent
          side={compact ? 'right' : 'top'}
          align={compact ? 'end' : 'start'}
          sideOffset={compact ? 8 : 4}
          className="w-56"
        >
          <DropdownMenuLabel className="flex items-center gap-2.5 font-normal">
            <UserAvatar name={me.user.name} url={me.user.avatarUrl} className="size-9 text-xs" />
            <div className="min-w-0">
              <div className="truncate text-sm font-medium">{me.user.name}</div>
              <div className="truncate text-xs text-muted-foreground">{me.user.email}</div>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setProfileOpen(true)}>
            <UserRound />
            Edit profile
          </DropdownMenuItem>
          {isBuilder(me.user.role) && (
            <DropdownMenuItem onSelect={openMyAccounts}>
              <KeyRound />
              Your accounts
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}>
            {resolved === 'dark' ? <Sun /> : <Moon />}
            {resolved === 'dark' ? 'Light theme' : 'Dark theme'}
          </DropdownMenuItem>
          {me.user.role !== 'client' && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => window.open(REPO_URL, '_blank', 'noopener,noreferrer')}
              >
                <Star className="text-amber-400" />
                Star Worklyn on GitHub
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() =>
              logout.mutate(undefined, { onError: (err) => toast.error(errorMessage(err)) })
            }
          >
            <LogOut />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {profileOpen && (
        <Suspense fallback={null}>
          <ProfileSheet open={profileOpen} onOpenChange={setProfileOpen} />
        </Suspense>
      )}
    </>
  );
}
