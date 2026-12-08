module.exports = {
  testEnvironment: 'node',
  globalSetup: '<rootDir>/tests/globalSetup.js',
  setupFiles: ['<rootDir>/tests/env.js'],
  setupFilesAfterEnv: ['<rootDir>/tests/setupAfterEnv.js'],
  testTimeout: 30000,
  collectCoverageFrom: ['src/**/*.js', 'scripts/**/*.js', '!src/server.js', '!scripts/generate-postman.js'],
  // services/wallet (90%) joins these in Phase 5, when it is built.
  coverageThreshold: {
    global: { lines: 80 },
    './src/services/assignment/': { lines: 90 },
    './src/services/billCycle/': { lines: 90 },
  },
};
