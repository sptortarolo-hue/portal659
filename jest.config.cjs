/** Jest root. `npm test` no debe arrastrar tests ESM de `services/*` (tienen sus propios `npm test`). */
module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/**/__tests__/**/*.test.{ts,tsx}", "<rootDir>/src/**/*.test.{ts,tsx}", "<rootDir>/scripts/**/*.test.mjs"],
  testPathIgnorePatterns: ["<rootDir>/node_modules/", "<rootDir>/services/", "<rootDir>/.next/", "<rootDir>/portal659-twa/", "<rootDir>/reparto/", "<rootDir>/android/"],
  transform: {
    "^.+\\.tsx?$": ["ts-jest", { tsconfig: { jsx: "react-jsx", module: "commonjs", esModuleInterop: true, allowJs: true } }],
  },
  moduleNameMapper: { "^@/(.*)$": "<rootDir>/src/$1" },
  passWithNoTests: true,
};
