import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Password hashing is intentionally slow (scrypt) and the end-to-end tests spawn git and
    // agent processes; CI runners (especially Windows) need more than the 5 s default.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Never read who this machine is signed in as (D113): tests pass their own sign-ins.
    env: { WORKLYN_SIGN_INS: 'off' },
  },
});
