module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  // `npm start` compiles into ./dist, which would otherwise be collected as a
  // second (stale) copy of every test suite.
  testPathIgnorePatterns: ['/node_modules/', '/dist/'],
};