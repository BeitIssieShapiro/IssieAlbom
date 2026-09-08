module.exports = {
  preset: '@react-native/jest-preset',
  // Several RN dependencies ship untranspiled ESM. The preset's default ignore
  // pattern skips all of node_modules, so those must be allow-listed here or
  // any test importing them fails with "Cannot use import statement outside a
  // module".
  transformIgnorePatterns: [
    'node_modules/(?!(?:@react-native|react-native|react-native-fast-encoder|react-native-vector-icons|@react-native-vector-icons|rn-emoji-keyboard|react-native-reanimated|react-native-gesture-handler|@shopify/react-native-skia)/)',
  ],
};
