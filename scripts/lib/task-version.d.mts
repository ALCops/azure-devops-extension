export interface ExtensionVersion {
    major: number;
    minor: number;
    patch: number;
}

/** The task Minor and Patch; the task Major is kept from each task.json. */
export interface TaskVersionStamp {
    Minor: number;
    Patch: number;
}

export interface StampResult {
    task: string;
    file: string;
    version: string;
}

export declare const MINOR_LIMIT: number;
export declare function computeTaskVersion(extensionVersion: ExtensionVersion): TaskVersionStamp;
export declare function stampTaskVersions(tasksDir: string, extensionVersion: ExtensionVersion): StampResult[];
export declare function parseCliArgs(argv: string[]): { extensionVersion: ExtensionVersion; tasksDir: string };
export declare function runCli(argv: string[], log?: (line: string) => void): StampResult[];
