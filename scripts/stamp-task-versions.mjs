#!/usr/bin/env node
// Stamps the version of every tasks/*/task.json from the extension version (see #57):
//
//   task Major = 1 (left as it is in task.json, because pipelines pin `@1`)
//   task Minor = extMajor * 100 + extMinor
//   task Patch = extPatch (release) or the CI run number (dev extension)
//
// Usage: node scripts/stamp-task-versions.mjs --major X --minor Y --patch Z [--tasks-dir tasks]
//
// This file is only the CLI entry point and always runs: the logic lives in ./lib/task-version.mjs.
// It exits non-zero on invalid input or when nothing can be stamped, so the workflow step fails
// instead of publishing unstamped (1.0.0) tasks.

import { runCli } from './lib/task-version.mjs';

try {
    runCli(process.argv.slice(2));
} catch (error) {
    console.error(`stamp-task-versions: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
}
