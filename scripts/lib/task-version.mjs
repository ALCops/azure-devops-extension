// Library behind scripts/stamp-task-versions.mjs: stamps the version of every tasks/*/task.json
// from the extension version. Pure functions only; it never runs anything on import.
//
// Task Major stays 1: it is the number consumers pin in YAML (`TaskName@1`), so it
// only changes on a breaking task contract change. To keep the task version going up
// across extension majors, the extension major is folded into the task Minor:
//
//   task Major = 1 (left as it is in task.json)
//   task Minor = extMajor * 100 + extMinor
//   task Patch = extPatch (release) or the CI run number (dev extension)
//
// Example: extension 2.0.7 -> task 1.200.7, which is higher than 1.1.1 (extension 1.1.1).
// See https://github.com/ALCops/azure-devops-extension/issues/57.
//
// CLI: node scripts/stamp-task-versions.mjs --major X --minor Y --patch Z [--tasks-dir tasks]

import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseArgs } from 'node:util';

/** The extension minor must stay below this, or task versions stop sorting by extension version. */
export const MINOR_LIMIT = 100;

/**
 * @param {string} name
 * @param {unknown} value
 * @returns {number}
 */
function assertVersionPart(name, value) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new Error(`Invalid ${name}: ${String(value)} (expected a non-negative integer)`);
    }
    return value;
}

/**
 * Computes the task Minor and Patch for an extension version. The task Major is not part of the
 * result: stampTaskVersions keeps whatever Major each task.json already has (1).
 *
 * @param {{ major: number, minor: number, patch: number }} extensionVersion
 * @returns {{ Minor: number, Patch: number }}
 */
export function computeTaskVersion({ major, minor, patch }) {
    assertVersionPart('major', major);
    assertVersionPart('minor', minor);
    assertVersionPart('patch', patch);
    if (minor >= MINOR_LIMIT) {
        throw new Error(
            `Invalid minor: ${minor} (must be below ${MINOR_LIMIT}, or the task version would overlap the next extension major)`,
        );
    }
    return { Minor: major * MINOR_LIMIT + minor, Patch: patch };
}

/**
 * Rewrites version.Minor and version.Patch of every <tasksDir>/<task>/task.json.
 * version.Major and every other field are left untouched. All-or-nothing: if any task.json
 * cannot be parsed or has no version object, it throws before writing any file.
 *
 * @param {string} tasksDir
 * @param {{ major: number, minor: number, patch: number }} extensionVersion
 * @returns {Array<{ task: string, file: string, version: string }>}
 */
export function stampTaskVersions(tasksDir, extensionVersion) {
    const { Minor, Patch } = computeTaskVersion(extensionVersion);

    const files = fs
        .readdirSync(tasksDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => ({ task: entry.name, file: path.join(tasksDir, entry.name, 'task.json') }))
        .filter(({ file }) => fs.existsSync(file))
        .sort((a, b) => a.task.localeCompare(b.task));

    if (files.length === 0) {
        throw new Error(`No task.json files found under ${tasksDir}`);
    }

    // Pass 1: read, parse and validate every file, so that one bad task.json leaves all files untouched.
    const parsed = files.map(({ task, file }) => {
        let json;
        try {
            json = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        } catch (error) {
            throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (json === null || typeof json !== 'object' || Array.isArray(json)) {
            throw new Error(`${file} does not contain a JSON object`);
        }
        if (json.version === null || typeof json.version !== 'object' || Array.isArray(json.version)) {
            throw new Error(`${file} has no version object`);
        }
        return { task, file, json };
    });

    // Pass 2: write.
    return parsed.map(({ task, file, json }) => {
        json.version.Minor = Minor;
        json.version.Patch = Patch;
        // Same output as `jq --indent 4`: UTF-8 without BOM, 4-space indent, trailing newline.
        fs.writeFileSync(file, JSON.stringify(json, null, 4) + '\n', 'utf8');
        return { task, file, version: `${json.version.Major}.${Minor}.${Patch}` };
    });
}

/**
 * @param {string | undefined} value
 * @param {string} name
 * @returns {number}
 */
function parseVersionPart(value, name) {
    if (value === undefined || !/^\d+$/.test(value.trim())) {
        throw new Error(`--${name} is required and must be a non-negative integer (got: ${String(value)})`);
    }
    return Number(value.trim());
}

/**
 * Parses and validates the CLI arguments. The tasks directory is resolved against the current
 * working directory.
 *
 * @param {string[]} argv
 * @returns {{ extensionVersion: { major: number, minor: number, patch: number }, tasksDir: string }}
 */
export function parseCliArgs(argv) {
    const { values } = parseArgs({
        args: argv,
        options: {
            major: { type: 'string' },
            minor: { type: 'string' },
            patch: { type: 'string' },
            'tasks-dir': { type: 'string', default: 'tasks' },
        },
        strict: true,
        allowPositionals: false,
    });

    const extensionVersion = {
        major: parseVersionPart(values.major, 'major'),
        minor: parseVersionPart(values.minor, 'minor'),
        patch: parseVersionPart(values.patch, 'patch'),
    };
    computeTaskVersion(extensionVersion); // reject an out-of-range version before anything is logged or written
    return { extensionVersion, tasksDir: path.resolve(values['tasks-dir'] ?? 'tasks') };
}

/**
 * Runs the CLI: parses the arguments and stamps every task.json, logging each new version.
 * Throws on invalid input or when no file can be stamped.
 *
 * @param {string[]} argv
 * @param {(line: string) => void} [log]
 * @returns {Array<{ task: string, file: string, version: string }>}
 */
export function runCli(argv, log = console.log) {
    const { extensionVersion, tasksDir } = parseCliArgs(argv);
    const { major, minor, patch } = extensionVersion;

    log(`Extension ${major}.${minor}.${patch}: stamping task.json files in ${tasksDir}`);
    const results = stampTaskVersions(tasksDir, extensionVersion);
    for (const { task, version } of results) {
        log(`  ${task}: ${version}`);
    }
    return results;
}
