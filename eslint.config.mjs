import tsParser from '@typescript-eslint/parser'
import standardConfig from 'eslint-config-standard'
import pluginN from 'eslint-plugin-n'
import pluginPromise from 'eslint-plugin-promise'
import pluginSvelte from 'eslint-plugin-svelte'
import globals from 'globals'
import svelteParser from 'svelte-eslint-parser'

// eslint-plugin-import@2.29.1 (pulled in by eslint-config-standard@17.1.0)
// calls ESLint 8 context APIs removed in ESLint 9 (e.g. getDeclaredVariables,
// getSourceCode). Filter out import/* rules until upgraded.
const standardRules = Object.fromEntries(
  Object.entries(standardConfig.rules).filter(([name]) => !name.startsWith('import/'))
)

export default [
  {
    name: 'froyo:ignores',
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/*.min.*',
      '**/*.build.*',
      '**/bundle.js',
      '**/bundle.map.js',
      'capacitor/android/**',
      'capacitor/public/**',
      'capacitor/resources/**',
      'common/public/**',
      'electron/resources/**',
      'client/vendor/**',
      'patches/**',
      '.context/**',
      '.roam/**',
      '**/*.d.ts'
    ]
  },

  ...pluginSvelte.configs['flat/recommended'],

  {
    name: 'froyo:base',
    files: ['**/*.{js,mjs,cjs,ts,svelte}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.es2022,
        ...globals.browser,
        ...globals.worker,
        ...globals.node,
        ...globals.serviceworker,
        ...standardConfig.globals,
        launchQueue: 'readonly',
        FileSystemHandle: 'readonly',
        FileSystemFileHandle: 'readonly',
        FileSystemDirectoryHandle: 'readonly',
        FileSystemWritableFileStream: 'readonly',
        ClipboardItem: 'readonly',
        queryLocalFonts: 'readonly'
      }
    },
    plugins: {
      n: pluginN,
      promise: pluginPromise
    },
    rules: {
      ...standardRules,
      'n/no-callback-literal': 'off'
    }
  },

  {
    name: 'froyo:js-ts',
    files: ['**/*.{js,mjs,cjs,ts}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 2022,
        sourceType: 'module'
      }
    }
  },

  {
    name: 'froyo:cjs',
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs'
    }
  },

  {
    name: 'froyo:svelte',
    files: ['**/*.svelte'],
    languageOptions: {
      parser: svelteParser,
      parserOptions: {
        parser: tsParser,
        ecmaVersion: 2022,
        sourceType: 'module',
        extraFileExtensions: ['.svelte']
      }
    },
    rules: {
      indent: 'off',
      'svelte/indent': ['error', { indent: 2, indentScript: true }],
      'no-self-assign': 'off',
      'no-use-before-define': 'off',
      'svelte/html-self-closing': ['error', 'always'],
      'svelte/html-closing-bracket-spacing': ['error', { startTag: 'never', endTag: 'never', selfClosingTag: 'always' }],
      'svelte/html-quotes': ['error', { prefer: 'single', dynamic: { quoted: false, avoidInvalidUnquotedInHTML: false } }],
      'svelte/shorthand-attribute': ['warn', { prefer: 'always' }],
      'svelte/spaced-html-comment': ['error', 'always']
    }
  }
]
