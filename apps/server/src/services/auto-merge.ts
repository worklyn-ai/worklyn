/**
 * Files that change how agents, tools or CI behave in this repository: agent settings and
 * hooks, MCP servers, project instructions, and CI workflows. An agent could use them to
 * steer later agents or run code on people's machines, so a change to any of them is never
 * merged automatically (D85): a person looks at it first.
 */
const STEERING_FILES = [
  /^\.claude\//,
  /(^|\/)CLAUDE(\.local)?\.md$/i,
  /(^|\/)AGENTS\.md$/i,
  /^\.mcp\.json$/,
  /^\.github\/workflows\//,
  /^\.gitlab-ci\.yml$/,
  /^\.husky\//,
  /^\.githooks\//,
];

/** The changed files that need a person's review before they merge. */
export function filesNeedingReview(files: string[]): string[] {
  return files.filter((f) => STEERING_FILES.some((re) => re.test(f.replaceAll('\\', '/'))));
}
