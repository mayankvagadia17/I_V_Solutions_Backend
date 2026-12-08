// Preloaded into the server by tests/server.test.js: a promise rejection nobody handles, once the server is up.
setTimeout(() => Promise.reject(new Error('boom from test')), 500);
