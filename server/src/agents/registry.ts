/**
 * Agents the gateway provisions for directly.
 *
 * An entry here describes the gateway-side relationship only: the label used to
 * attribute traffic, budget and spend to that agent. How an agent formats its
 * own configuration is defined by that agent's project, not by the gateway, so
 * nothing here claims a configuration format on the agent's behalf.
 */
export interface AgentDefinition {
  id: string;
  name: string;
  summary: string;
  /** What the gateway gives this agent, stated in gateway terms. */
  provides: string[];
}

export const AGENTS: AgentDefinition[] = [
  {
    id: 'jael',
    name: 'Jael',
    summary:
      'Jael is the flagship coding agent of this ecosystem. It reaches every configured provider through the gateway, so provider credentials stay in one place and are never duplicated into the agent.',
    provides: [
      'One gateway key per Jael installation, with its own budget and spend tracking',
      'The full model catalogue with context windows and reference prices, read live from Providers',
      'Route aliases with their strategies, so Jael asks for a capability rather than a vendor',
      'Both gateway dialects: OpenAI Chat Completions and Anthropic Messages, streaming and tool calls included',
      'Traffic, token and cost attribution under the agent label instead of a guessed user agent',
    ],
  },
];

export function findAgent(agentId: string): AgentDefinition | undefined {
  return AGENTS.find((agent) => agent.id === agentId);
}
