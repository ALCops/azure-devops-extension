import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { computeTaskVersion, parseCliArgs, stampTaskVersions } from '../../scripts/lib/task-version.mjs';

const ROOT = path.resolve(__dirname, '..', '..');
const TASKS_DIR = path.resolve(ROOT, 'tasks');
const CLI = path.resolve(ROOT, 'scripts', 'stamp-task-versions.mjs');

type TaskVersion = { Major: number; Minor: number; Patch: number };

/** Compares two task versions the way Azure DevOps orders them: Major, then Minor, then Patch. */
function compareTaskVersions(a: TaskVersion, b: TaskVersion): number {
    return a.Major - b.Major || a.Minor - b.Minor || a.Patch - b.Patch;
}

/** The full task version as shipped: Major stays 1 in task.json, Minor and Patch are stamped. */
function stamp(major: number, minor: number, patch: number): TaskVersion {
    return { Major: 1, ...computeTaskVersion({ major, minor, patch }) };
}

function listTaskNames(): string[] {
    return fs
        .readdirSync(TASKS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(TASKS_DIR, entry.name, 'task.json')))
        .map((entry) => entry.name);
}

/** Copies the real task.json files to <tempDir>/tasks and returns that directory. */
function copyTasksTo(tempDir: string): string {
    const tempTasksDir = path.join(tempDir, 'tasks');
    for (const task of listTaskNames()) {
        fs.mkdirSync(path.join(tempTasksDir, task), { recursive: true });
        fs.copyFileSync(path.join(TASKS_DIR, task, 'task.json'), path.join(tempTasksDir, task, 'task.json'));
    }
    return tempTasksDir;
}

function readVersion(tasksDir: string, task: string): unknown {
    return JSON.parse(fs.readFileSync(path.join(tasksDir, task, 'task.json'), 'utf8')).version;
}

describe('stamp-task-versions: computeTaskVersion', () => {
    it('returns only Minor and Patch, so the task Major always comes from task.json', () => {
        expect(computeTaskVersion({ major: 2, minor: 0, patch: 7 })).toEqual({ Minor: 200, Patch: 7 });
    });

    it('folds the extension major into Minor', () => {
        expect(stamp(2, 0, 7)).toEqual({ Major: 1, Minor: 200, Patch: 7 });
        expect(stamp(2, 1, 0)).toEqual({ Major: 1, Minor: 201, Patch: 0 });
        expect(stamp(3, 0, 0)).toEqual({ Major: 1, Minor: 300, Patch: 0 });
        expect(stamp(0, 0, 0)).toEqual({ Major: 1, Minor: 0, Patch: 0 });
    });

    it('stamps extension 2.0.6 higher than the 1.1.1 shipped by extension 1.1.1 (#57)', () => {
        const shippedByV111: TaskVersion = { Major: 1, Minor: 1, Patch: 1 };
        const v206 = stamp(2, 0, 6);

        expect(v206).toEqual({ Major: 1, Minor: 200, Patch: 6 });
        expect(compareTaskVersions(v206, shippedByV111)).toBeGreaterThan(0);
    });

    it('keeps task versions increasing across extension majors', () => {
        expect(compareTaskVersions(stamp(1, 1, 1), stamp(2, 0, 0))).toBeLessThan(0);
        expect(compareTaskVersions(stamp(2, 99, 999), stamp(3, 0, 0))).toBeLessThan(0);
    });

    it('keeps task versions in the same order as the extension versions', () => {
        const extensionVersions: Array<[number, number, number]> = [
            [1, 0, 0],
            [1, 1, 1],
            [1, 99, 5],
            [2, 0, 0],
            [2, 0, 6],
            [2, 0, 7],
            [2, 1, 0],
            [2, 10, 3],
            [3, 0, 0],
        ];
        const stamped = extensionVersions.map(([major, minor, patch]) => stamp(major, minor, patch));

        for (let i = 1; i < stamped.length; i++) {
            expect(compareTaskVersions(stamped[i - 1], stamped[i])).toBeLessThan(0);
        }
    });

    it.each([
        ['negative major', { major: -1, minor: 0, patch: 0 }],
        ['negative minor', { major: 2, minor: -1, patch: 0 }],
        ['negative patch', { major: 2, minor: 0, patch: -1 }],
        ['non-integer major', { major: 2.5, minor: 0, patch: 0 }],
        ['non-integer minor', { major: 2, minor: 0.1, patch: 0 }],
        ['non-integer patch', { major: 2, minor: 0, patch: 1.5 }],
        ['NaN major', { major: NaN, minor: 0, patch: 0 }],
        ['NaN minor', { major: 2, minor: NaN, patch: 0 }],
        ['NaN patch', { major: 2, minor: 0, patch: NaN }],
        ['Infinity patch', { major: 2, minor: 0, patch: Infinity }],
    ])('throws on %s', (_label, version) => {
        expect(() => computeTaskVersion(version)).toThrow(/Invalid/);
    });

    it('throws when the extension minor reaches 100, which would overlap the next major', () => {
        expect(() => stamp(2, 100, 0)).toThrow(/minor/);
        expect(() => stamp(2, 150, 0)).toThrow(/minor/);
        expect(stamp(2, 99, 0)).toEqual({ Major: 1, Minor: 299, Patch: 0 });
    });
});

describe('stamp-task-versions: stampTaskVersions', () => {
    let tempDir: string;
    let tempTasksDir: string;

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alcops-stamp-'));
        tempTasksDir = copyTasksTo(tempDir);
    });

    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it('finds every real task', () => {
        expect(listTaskNames().length).toBeGreaterThan(0);
    });

    it('changes only version.Minor and version.Patch of every task.json', () => {
        const originals = new Map(
            listTaskNames().map((task) => [
                task,
                JSON.parse(fs.readFileSync(path.join(TASKS_DIR, task, 'task.json'), 'utf8')),
            ]),
        );

        const results = stampTaskVersions(tempTasksDir, { major: 2, minor: 0, patch: 7 });

        expect(results.map((r) => r.task).sort()).toEqual([...originals.keys()].sort());
        for (const [task, original] of originals) {
            const stamped = JSON.parse(fs.readFileSync(path.join(tempTasksDir, task, 'task.json'), 'utf8'));

            expect(stamped.version).toEqual({ Major: original.version.Major, Minor: 200, Patch: 7 });
            expect({ ...stamped, version: original.version }).toEqual(original);
            expect(results.find((r) => r.task === task)?.version).toBe(`${original.version.Major}.200.7`);
        }
    });

    it('never changes version.Major, even when it is not 1', () => {
        const file = path.join(tempTasksDir, listTaskNames()[0], 'task.json');
        const json = JSON.parse(fs.readFileSync(file, 'utf8'));
        json.version.Major = 2;
        fs.writeFileSync(file, JSON.stringify(json, null, 4) + '\n');

        stampTaskVersions(tempTasksDir, { major: 3, minor: 1, patch: 4 });

        expect(JSON.parse(fs.readFileSync(file, 'utf8')).version).toEqual({ Major: 2, Minor: 301, Patch: 4 });
    });

    it('writes UTF-8 without BOM, 4-space indent and a trailing newline, keeping non-ASCII text', () => {
        const file = path.join(tempTasksDir, listTaskNames()[0], 'task.json');
        const json = JSON.parse(fs.readFileSync(file, 'utf8'));
        json.helpMarkDown = 'Café — naïve ✓';
        fs.writeFileSync(file, '\uFEFF' + JSON.stringify(json, null, 2));

        stampTaskVersions(tempTasksDir, { major: 2, minor: 0, patch: 7 });

        const bytes = fs.readFileSync(file);
        const text = bytes.toString('utf8');
        expect([...bytes.subarray(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf]);
        expect(text.endsWith('}\n')).toBe(true);
        expect(text).toContain('\n    "version": {\n        "Major": ');
        expect(JSON.parse(text).helpMarkDown).toBe('Café — naïve ✓');
    });

    it('throws and writes nothing when the version is invalid', () => {
        const file = path.join(tempTasksDir, listTaskNames()[0], 'task.json');
        const before = fs.readFileSync(file, 'utf8');

        expect(() => stampTaskVersions(tempTasksDir, { major: 2, minor: 100, patch: 0 })).toThrow(/minor/);
        expect(fs.readFileSync(file, 'utf8')).toBe(before);
    });

    it.each([
        ['has no version object', (json: Record<string, unknown>) => JSON.stringify({ ...json, version: undefined })],
        ['has a null version', (json: Record<string, unknown>) => JSON.stringify({ ...json, version: null })],
        ['is not valid JSON', () => '{ "id": '],
    ])('modifies no file when a later task.json %s', (_label, corrupt) => {
        const tasks = listTaskNames().sort((a, b) => a.localeCompare(b));
        expect(tasks.length).toBeGreaterThan(1);

        // Corrupt the task that is processed last, so earlier tasks would already be written
        // if stamping were not all-or-nothing.
        const lastFile = path.join(tempTasksDir, tasks[tasks.length - 1], 'task.json');
        fs.writeFileSync(lastFile, corrupt(JSON.parse(fs.readFileSync(lastFile, 'utf8'))));

        const before = new Map(
            tasks.map((task) => {
                const file = path.join(tempTasksDir, task, 'task.json');
                return [file, fs.readFileSync(file, 'utf8')];
            }),
        );

        expect(() => stampTaskVersions(tempTasksDir, { major: 2, minor: 0, patch: 7 })).toThrow(
            new RegExp(tasks[tasks.length - 1]),
        );
        for (const [file, content] of before) {
            expect(fs.readFileSync(file, 'utf8')).toBe(content);
        }
    });

    it('throws when the directory contains no task.json files', () => {
        const emptyDir = path.join(tempDir, 'empty');
        fs.mkdirSync(emptyDir);

        expect(() => stampTaskVersions(emptyDir, { major: 2, minor: 0, patch: 7 })).toThrow(/No task\.json/);
    });
});

describe('stamp-task-versions: parseCliArgs', () => {
    it('parses the version and resolves the tasks directory', () => {
        expect(parseCliArgs(['--major', '2', '--minor', '0', '--patch', '7', '--tasks-dir', 'x'])).toEqual({
            extensionVersion: { major: 2, minor: 0, patch: 7 },
            tasksDir: path.resolve('x'),
        });
        expect(parseCliArgs(['--major', '2', '--minor', '0', '--patch', '7']).tasksDir).toBe(path.resolve('tasks'));
    });

    it.each([
        ['a missing --major', ['--minor', '0', '--patch', '7']],
        ['an empty --patch', ['--major', '2', '--minor', '0', '--patch', '']],
        ['a non-numeric --minor', ['--major', '2', '--minor', 'x', '--patch', '7']],
        ['a negative --patch', ['--major', '2', '--minor', '0', '--patch', '-1']],
        ['a decimal --major', ['--major', '2.5', '--minor', '0', '--patch', '7']],
        ['--minor 100', ['--major', '2', '--minor', '100', '--patch', '7']],
        ['an unknown option', ['--major', '2', '--minor', '0', '--patch', '7', '--mjor', '3']],
        ['a positional argument', ['--major', '2', '--minor', '0', '--patch', '7', 'extra']],
    ])('throws on %s', (_label, argv) => {
        expect(() => parseCliArgs(argv)).toThrow();
    });
});

describe('stamp-task-versions: CLI (node scripts/stamp-task-versions.mjs)', () => {
    let tempDir: string;
    let tempTasksDir: string;

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alcops-stamp-cli-'));
        tempTasksDir = copyTasksTo(tempDir);
    });

    afterEach(() => {
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    function runCliProcess(args: string[]) {
        return spawnSync(process.execPath, [CLI, ...args, '--tasks-dir', tempTasksDir], {
            cwd: ROOT,
            encoding: 'utf8',
        });
    }

    it('stamps every task.json and exits 0', () => {
        const result = runCliProcess(['--major', '2', '--minor', '0', '--patch', '7']);

        expect(result.status).toBe(0);
        for (const task of listTaskNames()) {
            expect(readVersion(tempTasksDir, task)).toEqual({ Major: 1, Minor: 200, Patch: 7 });
            expect(result.stdout).toContain(`${task}: 1.200.7`);
        }
    });

    it.each([
        ['minor 100', ['--major', '2', '--minor', '100', '--patch', '7']],
        ['a non-numeric patch', ['--major', '2', '--minor', '0', '--patch', 'abc']],
        ['a missing major', ['--minor', '0', '--patch', '7']],
    ])('exits non-zero and changes nothing on %s', (_label, args) => {
        const before = listTaskNames().map((task) => readVersion(tempTasksDir, task));

        const result = runCliProcess(args);

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('stamp-task-versions:');
        expect(listTaskNames().map((task) => readVersion(tempTasksDir, task))).toEqual(before);
    });

    it('exits non-zero when the tasks directory has no task.json files', () => {
        const emptyDir = path.join(tempDir, 'empty');
        fs.mkdirSync(emptyDir);

        const result = spawnSync(
            process.execPath,
            [CLI, '--major', '2', '--minor', '0', '--patch', '7', '--tasks-dir', emptyDir],
            { cwd: ROOT, encoding: 'utf8' },
        );

        expect(result.status).not.toBe(0);
        expect(result.stderr).toContain('No task.json');
    });
});
