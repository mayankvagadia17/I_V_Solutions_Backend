module.exports = {
  testEnvironment: 'node',
  globalSetup: '<rootDir>/tests/globalSetup.js',
  setupFiles: ['<rootDir>/tests/env.js'],
  setupFilesAfterEnv: ['<rootDir>/tests/setupAfterEnv.js'],
  testTimeout: 30000,
  collectCoverageFrom: ['src/**/*.js', 'scripts/**/*.js', '!src/server.js', '!scripts/generate-postman.js'],
  // Per-folder thresholds for services/wallet, services/assignment and services/billCycle
  // (90%) are added in the phases that create those services.
  coverageThreshold: { global: { lines: 80 } },
};
