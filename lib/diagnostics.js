'use strict';

// Use only known categories. Provider errors and SQL details may include personal data.
const categories = new Map([
  ['23505', 'unique constraint'], ['23503', 'reference constraint'], ['23514', 'check constraint'],
  ['40001', 'serialization failure'], ['40P01', 'deadlock'], ['57P01', 'database shutdown'],
  ['08006', 'database disconnect'], ['ECONNRESET', 'connection reset'], ['ECONNREFUSED', 'connection refused'],
  ['ETIMEDOUT', 'timeout'], ['ENOTFOUND', 'name resolution'], ['ENOENT', 'missing file'],
  ['EACCES', 'access denied'], ['ENOSPC', 'storage full'], ['EADDRINUSE', 'port occupied'],
  ['INTAKE_CONFLICT', 'intake conflict'], ['INVALID_SHEET_LAYOUT', 'invalid sheet geometry']
]);

function diagnostic(error) {
  const category = categories.get(error?.code);
  if (category) return category;
  if (error instanceof SyntaxError) return 'syntax error';
  if (error instanceof TypeError) return 'type error';
  if (error instanceof RangeError) return 'range error';
  return 'operation failed';
}

module.exports = { diagnostic };
