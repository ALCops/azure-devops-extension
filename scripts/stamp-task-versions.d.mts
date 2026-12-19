export interface ExtensionVersion {
    major: number;
    minor: number;
    patch: number;
}

export interface TaskVersion {
    Major: number;
    Minor: number;
    Patch: number;
}

export interface StampResult {
    task: string;
    file: string;
    version: string;
}

export declare const MINOR_LIMIT: number;
export declare function computeTaskVersion(extensionVersion: ExtensionVersion): TaskVersion;
export declare function stampTaskVersions(tasksDir: string, extensionVersion: ExtensionVersion): StampResult[];
export declare function main(argv: string[]): void;
