// This module replaces the database connector only in the cleanup test bundle.
const { openLocal } = require("../src/db/local");
let connection;
exports.getDbConnection = () => {
  if (process.env.NODE_ENV !== "test") throw new Error("Test database required");
  return connection ??= openLocal();
};
