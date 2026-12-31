import { defineConfig } from 'vitest/config';

// The access rules tests: `npm run test:rules` starts the Firebase emulators and runs these.
export default defineConfig({
  test: { include: ['rules/**/*.check.ts'], testTimeout: 20_000, hookTimeout: 60_000, fileParallelism: false },
});
