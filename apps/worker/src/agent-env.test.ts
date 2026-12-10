import { describe, expect, it } from 'vitest';
import { agentEnv } from './agent-env.js';

describe('agentEnv', () => {
  it('drops Worklyn settings, secrets and the SSH agent; keeps the rest', () => {
    const env = agentEnv({
      PATH: '/usr/bin',
      HOME: '/home/a',
      JAVA_HOME: '/opt/java',
      HTTPS_PROXY: 'http://proxy:8080',
      WORKLYN_WORKER_TOKEN: 'wk',
      WORKLYN_DATA_DIR: '/data',
      GH_TOKEN: 'ghp',
      GITLAB_PRIVATE_TOKEN: 'glp',
      NPM_AUTH_TOKEN: 'npm',
      DATABASE_PASSWORD: 'pw',
      OPENAI_API_KEY: 'sk',
      AWS_SECRET_ACCESS_KEY: 'aws',
      SSH_AUTH_SOCK: '/tmp/ssh',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'http.extraHeader',
      GIT_CONFIG_VALUE_0: 'Authorization: Bearer x',
    });
    expect(env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/a',
      JAVA_HOME: '/opt/java',
      HTTPS_PROXY: 'http://proxy:8080',
    });
  });

  it("keeps what Claude Code needs to sign in, and the cloud's variables when it uses one", () => {
    expect(
      agentEnv({
        ANTHROPIC_API_KEY: 'a',
        CLAUDE_CODE_OAUTH_TOKEN: 'c',
        AWS_SECRET_ACCESS_KEY: 's',
      }),
    ).toEqual({ ANTHROPIC_API_KEY: 'a', CLAUDE_CODE_OAUTH_TOKEN: 'c' });
    expect(
      agentEnv({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_SECRET_ACCESS_KEY: 's', AWS_REGION: 'us' }),
    ).toEqual({ CLAUDE_CODE_USE_BEDROCK: '1', AWS_SECRET_ACCESS_KEY: 's', AWS_REGION: 'us' });
  });

  it('adds the extra variables last', () => {
    expect(agentEnv({ A: '1' }, { CLAUDE_CODE_ENTRYPOINT: 'worklyn' })).toEqual({
      A: '1',
      CLAUDE_CODE_ENTRYPOINT: 'worklyn',
    });
  });
});
