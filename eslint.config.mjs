import { defineConfig, globalIgnores } from 'eslint/config'
import obsidianmd from 'eslint-plugin-obsidianmd'

export default defineConfig([
  globalIgnores([
    'node_modules/**',
    'main.js',
    'esbuild.config.mjs',
    'scripts/**',
    'vitest*.config.ts',
    'eslint.config.mjs',
    'stylelint.config.*',
    '**/*.test.ts',
  ]),
  ...obsidianmd.configs.recommended,
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
])
