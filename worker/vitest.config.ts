import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Property tests check thousands of generated transcripts; on a busy laptop one can pass 5 s.
    // Timing-sensitive tests use their own short deadlines and are not affected.
    testTimeout: 30_000,
  },
})
