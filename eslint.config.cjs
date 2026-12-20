const next = require("@next/eslint-plugin-next");
const hooks = require("eslint-plugin-react-hooks");

module.exports = [
  {
    files: ["src/**/*.{ts,tsx,js,mjs}", "tests/**/*.{cts,cjs,mjs}"],
    languageOptions: {
      parser: require("@typescript-eslint/parser"),
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { "@next/next": next, "react-hooks": hooks },
    rules: {
      ...next.configs.recommended.rules,
      ...hooks.configs.recommended.rules,
      "no-unreachable": "error",
      "no-duplicate-case": "error",
      "no-constant-binary-expression": "error",
    },
  },
];
