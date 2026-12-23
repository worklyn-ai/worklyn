/**
 * The environment an agent runs with. Agents run shell commands chosen by a model that reads
 * untrusted text (repo files, task text), so they must not inherit this process's secrets:
 * the worker credential, the server's settings, or other tools' tokens.
 *
 * Kept: everything else (PATH, HOME, language toolchains, proxies…) so builds and tests work,
 * and the variables the running AI itself needs to sign in (only that AI's, D96).
 */
import type { EngineId } from '@worklyn/shared';

/** Each AI's own sign-in and provider settings: it needs these to run at all. */
const SIGN_IN: Record<EngineId, RegExp> = {
  claude: /^(ANTHROPIC_[A-Z0-9_]*|CLAUDE_[A-Z0-9_]*|AWS_BEARER_TOKEN_BEDROCK|VERTEX_[A-Z0-9_]*)$/i,
  codex: /^(OPENAI_[A-Z0-9_]*|CODEX_[A-Z0-9_]*|AZURE_OPENAI_[A-Z0-9_]*)$/i,
  gemini:
    /^(GEMINI_[A-Z0-9_]*|GOOGLE_API_KEY|GOOGLE_GENAI_[A-Z0-9_]*|GOOGLE_CLOUD_[A-Z0-9_]*|GOOGLE_APPLICATION_CREDENTIALS)$/i,
  // The usual model providers' keys. Not every variable OpenCode could sign in with: some are
  // also a git host's or a cloud's (GITLAB_TOKEN, AWS_*); `opencode auth login` covers those.
  opencode:
    /^(OPENCODE_[A-Z0-9_]*|HF_TOKEN|AZURE_API_KEY|(ANTHROPIC|OPENAI|GEMINI|GOOGLE|GOOGLE_GENERATIVE_AI|OPENROUTER|GROQ|MISTRAL|DEEPSEEK|XAI|TOGETHER|FIREWORKS|CEREBRAS|DEEPINFRA|MOONSHOT|KIMI|ZHIPU|MINIMAX|DASHSCOPE|NVIDIA|PERPLEXITY|COHERE|NEBIUS|NOVITA|OLLAMA|LMSTUDIO)_API_KEY)$/i,
  antigravity:
    /^(AGY_[A-Z0-9_]*|GEMINI_API_KEY|GOOGLE_CLOUD_[A-Z0-9_]*|GOOGLE_APPLICATION_CREDENTIALS)$/i,
  // Not GH_TOKEN or GITHUB_TOKEN: those are for git and gh, and can reach every repository.
  copilot: /^COPILOT_[A-Z0-9_]*$/i,
};

/** Names that hold secrets by convention. */
const SECRET_NAME =
  /(TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|PRIVATE_?KEY|CREDENTIAL|ACCESS_?KEY|SESSION_?KEY|AUTH)/i;

/**
 * Worklyn's own settings, git config injected through the environment, and the SSH agent
 * (agents never push to real remotes; Worklyn does that after a person approves).
 */
const ALWAYS_DROP =
  /^(WORKLYN_|GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$|GIT_ASKPASS$|SSH_ASKPASS$|SSH_AUTH_SOCK$)/i;

export function agentEnv(
  source: NodeJS.ProcessEnv,
  extra: Record<string, string> = {},
  engine: EngineId = 'claude',
): NodeJS.ProcessEnv {
  // Claude Code through Amazon Bedrock or Google Vertex signs in with the cloud's variables.
  const cloud =
    engine === 'claude'
      ? [
          ...(source.CLAUDE_CODE_USE_BEDROCK ? [/^AWS_/i] : []),
          ...(source.CLAUDE_CODE_USE_VERTEX ? [/^(GOOGLE_|GCLOUD_|CLOUD_ML_)/i] : []),
        ]
      : [];
  const signIn = SIGN_IN[engine];
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue;
    if (ALWAYS_DROP.test(key)) continue;
    const neededBySignIn = signIn.test(key) || cloud.some((re) => re.test(key));
    if (SECRET_NAME.test(key) && !neededBySignIn) continue;
    env[key] = value;
  }
  return { ...env, ...extra };
}
