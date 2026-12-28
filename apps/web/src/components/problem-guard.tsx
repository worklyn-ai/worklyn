import { Component, type ReactNode } from 'react';
import { RotateCcw, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';

/**
 * One part that can't be shown doesn't take the rest of Worklyn with it: without this, React
 * removes the whole page. It tries again by itself at another place.
 */
export class ProblemGuard extends Component<
  { at?: string; small?: boolean; children: ReactNode },
  { at: string | undefined; broken: boolean }
> {
  override state = { at: this.props.at, broken: false };

  static getDerivedStateFromError() {
    return { broken: true };
  }

  static getDerivedStateFromProps(
    props: { at?: string },
    state: { at: string | undefined; broken: boolean },
  ) {
    return props.at === state.at ? null : { at: props.at, broken: false };
  }

  override render() {
    if (!this.state.broken) return this.props.children;
    const again = () => this.setState({ broken: false });
    if (this.props.small) {
      return (
        <p role="alert" className="flex items-center gap-2 text-sm text-muted-foreground">
          <TriangleAlert className="size-4 shrink-0" />
          This part can’t be shown.
          <button type="button" onClick={again} className="underline underline-offset-2">
            Try again
          </button>
        </p>
      );
    }
    return (
      <div
        role="alert"
        className="flex min-h-80 flex-col items-center justify-center gap-4 px-6 text-center"
      >
        <TriangleAlert className="size-6 text-muted-foreground" />
        <div>
          <p className="font-semibold">This page has a problem</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Nothing is lost. Try again, or go to another page.
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" onClick={again}>
            <RotateCcw className="size-3.5" />
            Try again
          </Button>
          <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
            Reload Worklyn
          </Button>
        </div>
      </div>
    );
  }
}
