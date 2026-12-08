// Close each test file's DB pool so Jest exits cleanly.
afterAll(() => require('../src/models').sequelize.close());
