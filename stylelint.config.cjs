const mod = require('stylelint-config-obsidianmd')
const obsidianmd = mod.default ?? mod

/** @type {import('stylelint').Config} */
module.exports = {
  plugins: obsidianmd.plugins,
  rules: {
    ...obsidianmd.rules,
    'plugin/no-unsupported-browser-features': [
      true,
      {
        severity: 'warning',
        browsers: ['electron >= 30'],
        ignore: ['css-nesting', 'css-cascade-layers'],
      },
    ],
  },
}
