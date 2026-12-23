import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Camera, KeyRound, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { passwordChangeSchema, profileInputSchema } from '@worklyn/shared';
import {
  AvatarCropper,
  renderCrop,
  type CropFrame,
  type CropSource,
} from '@/components/accounts/avatar-cropper';
import { Field } from '@/components/forms/field';
import { PasswordInput } from '@/components/forms/password-input';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { UserAvatar } from '@/components/user-avatar';
import { errorMessage } from '@/lib/api';
import { serverFieldErrors, validate } from '@/lib/form';
import {
  useChangePassword,
  useMe,
  useRemoveAvatar,
  useSetAvatar,
  useUpdateProfile,
} from '@/lib/queries';

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const MAX_SOURCE_BYTES = 25 * 1024 * 1024;
const START: CropFrame = { zoom: 1, x: 0, y: 0 };
const EASE = [0.22, 1, 0.36, 1] as const;

/** Your profile (D93): the photo and name teammates see. */
export function ProfileSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        panel="profilePanel"
        className="flex w-full flex-col gap-0 sm:max-w-md"
        // Focus the sheet, not the photo: the photo would open showing its hover overlay.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        {open && <ProfileBody />}
      </SheetContent>
    </Sheet>
  );
}

function ProfileBody() {
  const me = useMe().data;
  if (!me) return null;
  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle>Your profile</SheetTitle>
        <SheetDescription>How teammates see you across Worklyn.</SheetDescription>
      </SheetHeader>
      <div className="panel-body flex flex-1 flex-col gap-8 overflow-y-auto p-5">
        <PhotoBlock name={me.user.name} url={me.user.avatarUrl} />
        <NameForm name={me.user.name} email={me.user.email} />
        <PasswordSection />
      </div>
    </>
  );
}

function PhotoBlock({ name, url }: { name: string; url: string | null }) {
  const input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<CropSource | null>(null);
  const [frame, setFrame] = useState<CropFrame>(START);
  const setAvatar = useSetAvatar();
  const remove = useRemoveAvatar();

  // The picked photo stays in memory only while it's being framed.
  useEffect(() => {
    if (!source) return;
    return () => URL.revokeObjectURL(source.src);
  }, [source]);

  const pick = (file: File | undefined) => {
    if (!file) return;
    if (!ACCEPT.split(',').includes(file.type)) {
      toast.error('Choose a PNG, JPEG, WebP or GIF photo');
      return;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      toast.error('That photo is over 25 MB');
      return;
    }
    const src = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setFrame(START);
      setSource({ src, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(src);
      toast.error("Couldn't read that photo");
    };
    img.src = src;
  };

  const save = async () => {
    if (!source) return;
    try {
      const image = await renderCrop(source, frame);
      setAvatar.mutate(image, {
        onSuccess: () => {
          setSource(null);
          toast.success('Photo updated');
        },
        onError: (err) => toast.error(errorMessage(err)),
      });
    } catch {
      toast.error("Couldn't prepare that photo");
    }
  };

  return (
    <section aria-labelledby="photo-heading">
      <h3 id="photo-heading" className="sr-only">
        Photo
      </h3>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <AnimatePresence mode="wait" initial={false}>
        {source ? (
          <motion.div
            key="crop"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.2, ease: EASE }}
            className="mt-3 flex flex-col items-center gap-4 rounded-2xl border bg-card/30 p-5"
          >
            <AvatarCropper source={source} frame={frame} onFrame={setFrame} />
            <p className="text-xs text-muted-foreground">Drag to move · scroll to zoom</p>
            <div className="flex w-full justify-end gap-2 border-t pt-4">
              <Button
                variant="ghost"
                size="sm"
                disabled={setAvatar.isPending}
                onClick={() => setSource(null)}
              >
                Cancel
              </Button>
              <Button size="sm" disabled={setAvatar.isPending} onClick={() => void save()}>
                {setAvatar.isPending && <Loader2 className="size-3.5 animate-spin" />}
                Save photo
              </Button>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="show"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="mt-4 flex justify-center"
          >
            {/* The photo is the control: click to change it; × removes it. */}
            <div className="relative">
              <button
                type="button"
                onClick={() => input.current?.click()}
                aria-label={url ? 'Change photo' : 'Upload a photo'}
                className="group relative block rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                <UserAvatar
                  name={name}
                  url={url}
                  className="size-24 text-2xl transition-transform duration-200 group-hover:scale-[1.02]"
                />
                <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/60 text-white opacity-0 backdrop-blur-sm transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
                  <Camera className="size-6" aria-hidden />
                </span>
              </button>
              <AnimatePresence>
                {url && (
                  <motion.span
                    initial={{ opacity: 0, scale: 0.6 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.6 }}
                    transition={{ duration: 0.18, ease: EASE }}
                    className="absolute top-0.5 right-0.5"
                  >
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          aria-label="Remove photo"
                          disabled={remove.isPending}
                          onClick={() =>
                            remove.mutate(undefined, {
                              onSuccess: () => toast.success('Photo removed'),
                              onError: (err) => toast.error(errorMessage(err)),
                            })
                          }
                          className="flex size-7 items-center justify-center rounded-full border-2 border-background bg-muted text-muted-foreground shadow-sm outline-none transition-colors hover:bg-destructive hover:text-white focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-60"
                        >
                          {remove.isPending ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden />
                          ) : (
                            <X className="size-3.5" aria-hidden />
                          )}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="right" sideOffset={6}>
                        Remove photo
                      </TooltipContent>
                    </Tooltip>
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function NameForm({ name, email }: { name: string; email: string }) {
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string>();
  const update = useUpdateProfile();
  const unchanged = value.trim() === name;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const result = validate(profileInputSchema, { name: value });
    if (!result.ok) {
      setError(result.errors.name);
      return;
    }
    setError(undefined);
    update.mutate(result.data, {
      onSuccess: (me) => {
        setValue(me.user.name);
        toast.success('Name saved');
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <h3 className="text-sm font-semibold">Details</h3>
      <Field id="profile-name" label="Name" error={error}>
        <Input
          id="profile-name"
          value={value}
          maxLength={80}
          autoComplete="name"
          aria-invalid={!!error}
          aria-describedby={error ? 'profile-name-error' : undefined}
          onChange={(e) => setValue(e.target.value)}
        />
      </Field>
      <Field id="profile-email" label="Email" hint="Your sign-in email can't be changed here.">
        <Input id="profile-email" value={email} readOnly disabled />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={unchanged || update.isPending}>
          {update.isPending && <Loader2 className="size-3.5 animate-spin" />}
          Save
        </Button>
      </div>
    </form>
  );
}

/** Change your password: a row that opens into a short form (D93). */
function PasswordSection() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const change = useChangePassword();

  const close = () => {
    setOpen(false);
    setCurrent('');
    setNext('');
    setErrors({});
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const result = validate(passwordChangeSchema, { currentPassword: current, newPassword: next });
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    change.mutate(result.data, {
      onSuccess: () => {
        close();
        toast.success('Password changed. You were signed out on your other devices.');
      },
      onError: (err) => {
        const fields = serverFieldErrors(err);
        if (Object.keys(fields).length) setErrors(fields);
        else toast.error(errorMessage(err));
      },
    });
  };

  return (
    <section className="flex flex-col gap-4 border-t pt-6">
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted/50 text-muted-foreground ring-1 ring-inset ring-border">
          <KeyRound className="size-4" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Password</h3>
          <p className="text-xs text-muted-foreground">
            {open ? 'Other devices will be signed out.' : 'Used to sign in with your email.'}
          </p>
        </div>
        {!open && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            Change
          </Button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.form
            key="password"
            onSubmit={submit}
            noValidate
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22, ease: EASE }}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-4 pb-1">
              <Field id="current-password" label="Current password" error={errors.currentPassword}>
                <PasswordInput
                  id="current-password"
                  value={current}
                  autoComplete="current-password"
                  autoFocus
                  aria-invalid={!!errors.currentPassword}
                  aria-describedby={errors.currentPassword ? 'current-password-error' : undefined}
                  onChange={(e) => setCurrent(e.target.value)}
                />
              </Field>
              <Field
                id="new-password"
                label="New password"
                error={errors.newPassword}
                hint="At least 10 characters."
              >
                <PasswordInput
                  id="new-password"
                  value={next}
                  autoComplete="new-password"
                  aria-invalid={!!errors.newPassword}
                  aria-describedby={errors.newPassword ? 'new-password-error' : undefined}
                  onChange={(e) => setNext(e.target.value)}
                />
              </Field>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={change.isPending}
                  onClick={close}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={change.isPending || !current || !next}>
                  {change.isPending && <Loader2 className="size-3.5 animate-spin" />}
                  Update password
                </Button>
              </div>
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </section>
  );
}
