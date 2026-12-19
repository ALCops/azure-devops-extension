import tseslint from 'typescript-eslint';

export default tseslint.config(
    {
        files: ['shared/**/*.ts', 'tasks/*/src/**/*.ts', 'scripts/**/*.mjs', 'scripts/**/*.d.mts'],
        extends: [...tseslint.configs.recommended],
    },
    {
        ignores: ['**/dist/', 'dist-tsc/', 'out/', 'node_modules/'],
    },
);
