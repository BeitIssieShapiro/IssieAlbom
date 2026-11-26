const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const issieShared = path.resolve(__dirname, '../../issie-shared');

const config = {
  // issie-shared is installed as a file: symlink; Metro must watch it explicitly.
  watchFolders: [issieShared],
  resolver: {
    // When resolving from within issie-shared's own node_modules, also look in
    // the main project's node_modules so react-native and other peers are found.
    nodeModulesPaths: [path.resolve(__dirname, 'node_modules')],
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
