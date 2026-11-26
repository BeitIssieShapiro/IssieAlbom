module.exports = {
  preset: '@react-native/jest-preset',
  // e2e/ holds the Detox tests, run with `detox test` (see e2e/README.md)
  testPathIgnorePatterns: ['/node_modules/', '/e2e/', '/.maestro/'],
  // Several RN dependencies ship untranspiled ESM. The preset's default ignore
  // pattern skips all of node_modules, so those must be allow-listed here or
  // any test importing them fails with "Cannot use import statement outside a
  // module". All react-native-* / @react-native* packages are allowed.
  transformIgnorePatterns: [
    'node_modules/(?!(?:@react-native[^/]*|react-native[^/]*|rn-emoji-keyboard|@shopify/react-native-skia|@beitissieshapiro)/)',
  ],
  moduleNameMapper: {
    '\\.(ttf|otf|wav|mp3|mp4|m4a)$': '<rootDir>/test-utils/issie-shared/file-stub.js',
  },
  collectCoverageFrom: ['src/**/*.{ts,tsx}'],
};
