import { Eye, Globe, PencilLine, Terminal, type LucideIcon } from 'lucide-react';

/** What an agent may do, read from its tools. */
export const ABILITIES: { label: string; icon: LucideIcon; has: RegExp }[] = [
  { label: 'Reads code', icon: Eye, has: /^(Read|Grep|Glob|LS)\b/ },
  { label: 'Writes code', icon: PencilLine, has: /^(Edit|Write|MultiEdit|NotebookEdit)\b/ },
  { label: 'Runs commands', icon: Terminal, has: /^Bash\b/ },
  { label: 'Uses the web', icon: Globe, has: /^Web/ },
];
