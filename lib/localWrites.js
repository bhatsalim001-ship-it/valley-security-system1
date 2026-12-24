'use strict';

// Staged JSON transactions share one queue in the single-writer local server.
// A failed operation rejects its caller without poisoning subsequent requests.
let tail = Promise.resolve();

function serializeLocalWrite(operation) {
  const result = tail.then(operation);
  tail = result.catch(() => {});
  return result;
}

module.exports = { serializeLocalWrite };
