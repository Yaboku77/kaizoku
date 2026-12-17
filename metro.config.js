const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Prevent OOM during bundling on constrained memory hosts
config.maxWorkers = 1;

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const projectWebRoot = escapeRegex(path.resolve(__dirname, 'web'));
const projectAndroidRoot = escapeRegex(path.resolve(__dirname, 'android'));

// Exclude ONLY the project root web/ and android/ folders (not node_modules/*/web)
config.resolver.blockList = [
  new RegExp(`^${projectWebRoot}[\\\\/].*`),
  new RegExp(`^${projectAndroidRoot}[\\\\/].*`),
];

module.exports = config;
