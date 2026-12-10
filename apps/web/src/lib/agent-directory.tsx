import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { AGENT_ROLE_LABELS, type Agent, type AgentRole } from '@worklyn/shared';

/* ---------- Agent directory (D73) ---------- */

interface Directory {
  byId: Map<string, Agent>;
  bySlug: Map<string, Agent>;
  /** The built-in agent of each role. */
  builtin: Map<AgentRole, Agent>;
  custom: Agent[];
}

const EMPTY: Directory = { byId: new Map(), bySlug: new Map(), builtin: new Map(), custom: [] };
const DirectoryContext = createContext<Directory>(EMPTY);

/** Lets avatars and labels anywhere show each agent's own name, look and photo. */
export function AgentDirectoryProvider({
  agents,
  children,
}: {
  agents: Agent[] | undefined;
  children: ReactNode;
}) {
  const value = useMemo<Directory>(() => {
    if (!agents) return EMPTY;
    return {
      byId: new Map(agents.map((a) => [a.id, a])),
      bySlug: new Map(agents.flatMap((a) => (a.slug ? [[a.slug, a] as const] : []))),
      builtin: new Map(agents.filter((a) => !a.custom).map((a) => [a.role, a])),
      custom: agents.filter((a) => a.custom),
    };
  }, [agents]);
  return <DirectoryContext.Provider value={value}>{children}</DirectoryContext.Provider>;
}

export const useAgentDirectory = () => useContext(DirectoryContext);

/** The agent doing work: a custom agent if set (and still there), else the role's built-in. */
export function useAgentFor(role: AgentRole, agentId?: string | null): Agent | undefined {
  const dir = useAgentDirectory();
  return (agentId ? dir.byId.get(agentId) : undefined) ?? dir.builtin.get(role);
}

/** A custom agent's name, or the role's label. */
export function useAgentLabel() {
  const dir = useAgentDirectory();
  return (role: AgentRole, agentId?: string | null) =>
    (agentId && dir.byId.get(agentId)?.name) || AGENT_ROLE_LABELS[role];
}

/** Inline name of the agent doing a task. */
export function AgentName({ role, agentId }: { role: AgentRole; agentId?: string | null }) {
  return <>{useAgentLabel()(role, agentId)}</>;
}
