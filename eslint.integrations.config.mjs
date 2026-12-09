import parser from '@typescript-eslint/parser'
import ts from '@typescript-eslint/eslint-plugin'
import reactHooks from 'eslint-plugin-react-hooks'
export default [{
  files: ['lib/integrations/**/*.ts', 'lib/oauth/**/*.ts', 'app/oauth/**/*.ts', 'app/account/authorize/**/*.tsx', 'app/account/authorize/**/*.ts', 'components/OAuthConsentPanel.tsx', 'lib/collection-visibility.ts', 'app/api/integrations/**/*.ts', 'app/api/v1/**/*.ts', 'app/mcp/**/*.ts', 'app/.well-known/**/*.ts', 'app/account/integrations/**/*.tsx', 'components/IntegrationsPanel.tsx', 'scripts/check-integrations*.ts', 'scripts/prune-integrations.ts'],
  languageOptions: { parser, parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } } },
  plugins: { '@typescript-eslint': ts, 'react-hooks': reactHooks },
  rules: { '@typescript-eslint/no-explicit-any': 'error', '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }], 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'warn' },
}]
