import { z } from 'zod';

/* ---------- Connectors (D92): services agents can use, through MCP ---------- */

/** How Worklyn signs in to a connector's MCP server. */
export const connectorAuthSchema = z.enum(['oauth', 'token', 'none']);
export type ConnectorAuth = z.infer<typeof connectorAuthSchema>;

export const CONNECTOR_CATEGORIES = [
  'Project management',
  'Docs & knowledge',
  'Code',
  'Design',
  'Monitoring',
  'Data & backend',
  'Payments',
] as const;
export type ConnectorCategory = (typeof CONNECTOR_CATEGORIES)[number];

export interface ConnectorCatalogEntry {
  id: string;
  name: string;
  category: ConnectorCategory;
  /** One line for the card. */
  description: string;
  /** What agents can do with it, shown in the connect sheet. */
  features: string[];
  /** The service's hosted MCP server (people can change it, e.g. for self-hosted). */
  url: string;
  /** Ways to connect, the recommended one first. */
  auth: ConnectorAuth[];
  /** Where to create an access token, for token sign-in. */
  tokenHelp?: string;
  /** Brand-ish color for the tile (hex). */
  color: string;
}

/**
 * Hosted MCP servers of popular services. Anything else connects as a custom MCP server.
 * Each entry only names a public endpoint: nothing here is called until an owner connects it.
 */
export const CONNECTOR_CATALOG: ConnectorCatalogEntry[] = [
  {
    id: 'linear',
    name: 'Linear',
    category: 'Project management',
    description: 'Issues, projects and cycles.',
    features: [
      'Read issues, projects and comments for context',
      'With changes allowed: create and update issues, comment',
    ],
    url: 'https://mcp.linear.app/mcp',
    auth: ['oauth', 'token'],
    tokenHelp: 'Linear → Settings → Security & access → Personal API keys',
    color: '#5E6AD2',
  },
  {
    id: 'atlassian',
    name: 'Jira & Confluence',
    category: 'Project management',
    description: 'Jira issues and Confluence pages.',
    features: [
      'Read Jira issues and Confluence pages for context',
      'With changes allowed: create and update issues, comment, edit pages',
    ],
    // v2 (Atlassian retires the v1 address on 2027-03-01).
    url: 'https://mcp.atlassian.com/v2/mcp',
    auth: ['oauth'],
    color: '#1868DB',
  },
  {
    id: 'asana',
    name: 'Asana',
    category: 'Project management',
    description: 'Tasks, projects and goals.',
    features: ['Read tasks and projects', 'With changes allowed: create and update tasks'],
    url: 'https://mcp.asana.com/v2/mcp',
    auth: ['oauth'],
    color: '#F06A6A',
  },
  {
    id: 'notion',
    name: 'Notion',
    category: 'Docs & knowledge',
    description: 'Pages and databases.',
    features: [
      'Search and read specs, notes and databases',
      'With changes allowed: create and edit pages',
    ],
    url: 'https://mcp.notion.com/mcp',
    auth: ['oauth'],
    color: '#E6E6E6',
  },
  {
    id: 'context7',
    name: 'Context7',
    category: 'Docs & knowledge',
    description: 'Up-to-date docs for libraries and frameworks.',
    features: ['Current documentation and examples for the libraries a project uses'],
    url: 'https://mcp.context7.com/mcp',
    auth: ['none', 'token'],
    tokenHelp: 'Optional: an API key from context7.com raises the rate limit',
    color: '#10B981',
  },
  {
    id: 'deepwiki',
    name: 'DeepWiki',
    category: 'Docs & knowledge',
    description: 'Ask about any public GitHub repository.',
    features: ['Explanations and docs of public open-source repositories'],
    url: 'https://mcp.deepwiki.com/mcp',
    auth: ['none'],
    color: '#3B82F6',
  },
  {
    id: 'cloudflare-docs',
    name: 'Cloudflare Docs',
    category: 'Docs & knowledge',
    description: 'Cloudflare developer documentation.',
    features: ['Search Workers, Pages, R2 and other Cloudflare docs'],
    url: 'https://docs.mcp.cloudflare.com/mcp',
    auth: ['none'],
    color: '#F38020',
  },
  {
    id: 'health-vietnam',
    name: 'Health Vietnam',
    category: 'Docs & knowledge',
    description: 'Medical guides, WHO Asia-Pacific calculators and directory.',
    features: [
      'Search bilingual medical reference guides, topics and clinical methodology',
      'Run 16+ deterministic clinical calculators and query public directory tools without PHI',
    ],
    url: 'https://healthvietnam.com/mcp',
    auth: ['none'],
    color: '#15803D',
  },
  {
    id: 'github',
    name: 'GitHub',
    category: 'Code',
    description: 'Issues, pull requests and code across repositories.',
    features: [
      'Read issues, pull requests, reviews and code in other repositories',
      'With changes allowed: comment, open issues, update pull requests',
    ],
    url: 'https://api.githubcopilot.com/mcp/',
    auth: ['token'],
    tokenHelp: 'GitHub → Settings → Developer settings → Personal access tokens',
    color: '#8B949E',
  },
  {
    id: 'gitlab',
    name: 'GitLab',
    category: 'Code',
    description: 'Issues, merge requests and pipelines.',
    features: [
      'Read issues, merge requests and pipelines',
      'With changes allowed: comment, create issues and merge requests',
    ],
    url: 'https://gitlab.com/api/v4/mcp',
    auth: ['oauth'],
    color: '#FC6D26',
  },
  {
    id: 'huggingface',
    name: 'Hugging Face',
    category: 'Code',
    description: 'Models, datasets and papers.',
    features: ['Search models, datasets, Spaces and papers'],
    url: 'https://huggingface.co/mcp',
    auth: ['token'],
    tokenHelp: 'Hugging Face → Settings → Access Tokens (read)',
    color: '#FFD21E',
  },
  {
    id: 'figma',
    name: 'Figma',
    category: 'Design',
    description: 'Designs, components and variables, from a file or layer link.',
    features: [
      'Read a design from a link to build it: layout, components, variables and styles',
      'Match code to the design system and Code Connect mappings',
    ],
    url: 'https://mcp.figma.com/mcp',
    auth: ['oauth'],
    color: '#F24E1E',
  },
  {
    id: 'canva',
    name: 'Canva',
    category: 'Design',
    description: 'Designs, presentations and brand assets.',
    features: [
      'Find and read designs to build from them, or export them',
      'With changes allowed: create and edit designs',
    ],
    url: 'https://mcp.canva.com/mcp',
    auth: ['oauth'],
    color: '#00C4CC',
  },
  {
    id: 'cloudflare-observability',
    name: 'Cloudflare Observability',
    category: 'Monitoring',
    description: 'Logs and analytics of your Workers.',
    features: ['Read Worker logs and analytics to find why something fails'],
    url: 'https://observability.mcp.cloudflare.com/mcp',
    auth: ['oauth'],
    color: '#F38020',
  },
  {
    id: 'sentry',
    name: 'Sentry',
    category: 'Monitoring',
    description: 'Errors, issues and releases.',
    features: [
      'Read errors, stack traces and releases to fix bugs',
      'With changes allowed: resolve and assign issues',
    ],
    url: 'https://mcp.sentry.dev/mcp',
    auth: ['oauth'],
    color: '#A788F8',
  },
  {
    id: 'posthog',
    name: 'PostHog',
    category: 'Monitoring',
    description: 'Product analytics, feature flags and experiments.',
    features: [
      'Read analytics, dashboards, feature flags and experiments',
      'With changes allowed: create and update feature flags and experiments',
    ],
    url: 'https://mcp.posthog.com/mcp',
    auth: ['oauth'],
    color: '#1D4AFF',
  },
  {
    id: 'vercel',
    name: 'Vercel',
    category: 'Data & backend',
    description: 'Projects, deployments and their logs.',
    features: [
      'Read projects, deployments and build or runtime logs to fix a failed deploy',
      'Search the Vercel docs',
    ],
    url: 'https://mcp.vercel.com',
    auth: ['oauth'],
    color: '#000000',
  },
  {
    id: 'netlify',
    name: 'Netlify',
    category: 'Data & backend',
    description: 'Sites, deploys and their logs.',
    features: [
      'Read sites, deploys and build logs to fix a failed deploy',
      'With changes allowed: deploy and manage sites',
    ],
    url: 'https://mcp.netlify.com/mcp',
    auth: ['oauth'],
    color: '#05BDBA',
  },
  {
    id: 'cloudflare-workers',
    name: 'Cloudflare Workers',
    category: 'Data & backend',
    description: 'Workers, KV, R2, D1 and other bindings.',
    features: [
      'Read Workers and their storage: KV, R2 and D1',
      'With changes allowed: create and update them',
    ],
    url: 'https://bindings.mcp.cloudflare.com/mcp',
    auth: ['oauth'],
    color: '#F38020',
  },
  {
    id: 'prisma',
    name: 'Prisma',
    category: 'Data & backend',
    description: 'Prisma Postgres databases and the Prisma docs.',
    features: [
      'Search the Prisma docs and inspect Prisma Postgres databases',
      'With changes allowed: create databases and backups',
    ],
    url: 'https://mcp.prisma.io/mcp',
    auth: ['oauth'],
    color: '#2D3748',
  },
  {
    id: 'planetscale',
    name: 'PlanetScale',
    category: 'Data & backend',
    description: 'Databases, branches, schema and query insights.',
    features: [
      'Read schema, branches and query insights to fix slow queries',
      'With changes allowed: run queries and manage branches',
    ],
    url: 'https://mcp.pscale.dev/mcp/planetscale',
    auth: ['oauth'],
    color: '#000000',
  },
  {
    id: 'supabase',
    name: 'Supabase',
    category: 'Data & backend',
    description: 'Postgres, auth and storage projects.',
    features: [
      'Read schemas, logs and project settings',
      'With changes allowed: run SQL and apply migrations',
    ],
    url: 'https://mcp.supabase.com/mcp',
    auth: ['oauth', 'token'],
    tokenHelp: 'Supabase → Account → Access Tokens',
    color: '#3ECF8E',
  },
  {
    id: 'neon',
    name: 'Neon',
    category: 'Data & backend',
    description: 'Serverless Postgres databases and branches.',
    features: [
      'Read schemas and query plans',
      'With changes allowed: create branches, run SQL, migrate',
    ],
    url: 'https://mcp.neon.tech/mcp',
    auth: ['oauth', 'token'],
    tokenHelp: 'Neon → Account settings → API keys',
    color: '#00E599',
  },
  {
    id: 'stripe',
    name: 'Stripe',
    category: 'Payments',
    description: 'Payments, customers and the Stripe docs.',
    features: [
      'Search the Stripe docs and read account objects',
      'With changes allowed: create products, prices and payment links',
    ],
    url: 'https://mcp.stripe.com',
    auth: ['token', 'oauth'],
    tokenHelp: 'Stripe → Developers → API keys: use a restricted key (test mode first)',
    color: '#635BFF',
  },
];

export const catalogEntry = (id: string) => CONNECTOR_CATALOG.find((c) => c.id === id) ?? null;

/** The catalog id of servers people add by URL. */
export const CUSTOM_CONNECTOR = 'custom';

const httpUrl = z
  .string()
  .trim()
  .max(500)
  .url('Use a full address, like https://example.com/mcp')
  .regex(/^https?:\/\//, 'Use an http(s) address');

export const connectorSchema = z.object({
  id: z.string(),
  /** Catalog entry, or "custom". */
  catalogId: z.string(),
  /** MCP server name agents see (tools are mcp__<key>__…). */
  key: z.string(),
  name: z.string(),
  url: z.string(),
  auth: connectorAuthSchema,
  /** Who Worklyn is signed in as, when the service says. */
  account: z.string().nullable(),
  /** Agents get its tools. */
  enabled: z.boolean(),
  /** Agents may also change things (otherwise read-only tools only). Deleting never. */
  write: z.boolean(),
  /** Tools it offers (null until checked). */
  toolCount: z.number().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
});
export type Connector = z.infer<typeof connectorSchema>;

/** Connect with an access token, or with no sign-in. */
export const connectorInputSchema = z
  .object({
    catalogId: z.string().trim().min(1).max(64),
    /** For custom servers. */
    name: z.string().trim().min(1, 'Name it').max(60).optional(),
    url: httpUrl,
    auth: z.enum(['token', 'none']),
    token: z.string().trim().max(2000).optional(),
  })
  .refine((v) => v.auth === 'none' || (v.token && v.token.length >= 8), {
    path: ['token'],
    message: 'Paste the access token',
  });
export type ConnectorInput = z.input<typeof connectorInputSchema>;

/** Start an OAuth sign-in on the service's page. */
export const connectorOAuthStartSchema = z.object({
  catalogId: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(60).optional(),
  url: httpUrl,
});
export type ConnectorOAuthStart = z.input<typeof connectorOAuthStartSchema>;

export const connectorUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  write: z.boolean().optional(),
});
export type ConnectorUpdate = z.infer<typeof connectorUpdateSchema>;
