const assert = require("node:assert/strict");
const files = new Map();
exports.__files = files;
exports.__fail = {};
exports.put = async (path, bytes, opts) => {
  assert.equal(opts.access, "private");
  assert.equal(opts.token, "fake");
  assert.match(path, /^documents\/[a-f0-9-]{36}$/);
  if (exports.__fail.put) throw Error("Unavailable");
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

exports.del = async (path, opts) => {
  assert.equal(opts.token, "fake");
  assert.match(path, /^documents\/[a-f0-9-]{36}$/);
  if (exports.__fail.del) throw Error("Unavailable");
  files.delete(path);
};
