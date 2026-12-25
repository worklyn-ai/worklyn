import { Field } from '@/components/forms/field';
import { Pick } from '@/components/ui/select';
import { useProjectBranches, useWorkProjects } from '@/lib/queries';

/** The branch new work starts from and goes back into (D226); '' = the project's default. */
export function StartFrom({
  projectId,
  value,
  error,
  onChange,
}: {
  projectId: string;
  value: string;
  error?: string | undefined;
  onChange: (branch: string) => void;
}) {
  const found = useProjectBranches(projectId || null);
  const project = useWorkProjects().data?.find((p) => p.id === projectId);
  const main = found.data?.defaultBranch ?? project?.defaultBranch ?? 'main';
  const others = (found.data?.branches ?? []).filter((b) => b !== main);
  return (
    <Field
      id="baseBranch"
      label="Start from"
      error={error}
      hint={
        value
          ? `The result goes back into ${value}.`
          : found.isError
            ? 'The other branches could not be read just now.'
            : undefined
      }
      info="The branch the work starts from and goes back into. The project's default branch is right for most work; pick another one for a fix on a release, for example."
    >
      <Pick
        id="baseBranch"
        value={value}
        onChange={onChange}
        disabled={others.length === 0}
        options={[
          { value: '', label: `${main} (default)` },
          ...others.map((b) => ({ value: b, label: b })),
        ]}
        className="w-full"
      />
    </Field>
  );
}
