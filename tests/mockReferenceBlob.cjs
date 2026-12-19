const assert = require("node:assert/strict");
const files = new Map();
exports.__files = files;
exports.put = async (path, bytes, opts) => {
  assert.equal(opts.access, "private");
  assert.equal(opts.token, "fake");
  assert.match(path, /^documents\/[a-f0-9-]{36}$/);
  files.set(path, bytes);
  return {
    pathname: path,
    url: "https://test.private.blob.vercel-storage.com/" + path,
  };
};
exports.get = async (path, opts) => {
  assert.equal(opts.access, "private");
  assert.equal(opts.token, "fake");
  return files.has(path)
    ? { statusCode: 200, stream: new Response(files.get(path)).body }
    : null;
};
