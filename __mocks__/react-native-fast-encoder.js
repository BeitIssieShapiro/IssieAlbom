// react-native-fast-encoder is a TurboModule with no JS fallback, so it cannot
// load under Jest. App.tsx only uses it to polyfill TextEncoder/TextDecoder for
// PDF generation; Node's built-ins are a faithful stand-in for tests.
const { TextEncoder } = require('util');

module.exports = TextEncoder;
module.exports.default = TextEncoder;
