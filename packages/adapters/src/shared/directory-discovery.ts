import { join } from "node:path";

export interface DirectoryEntry {
  name: string;
  isDirectory: boolean;
}

interface WalkQueueItem {
  directory: string;
  depth: number;
}

interface WalkDirectoryTreeOptions {
  rootDirectory: string;
  maxDepth: number;
  readDir(pathValue: string): Promise<DirectoryEntry[]>;
  shouldEnterDirectory?(input: {
    currentDirectory: string;
    nextDirectory: string;
    entryName: string;
    depth: number;
  }): boolean;
  onFile?(input: {
    currentDirectory: string;
    filePath: string;
    fileName: string;
    depth: number;
  }): void;
}

interface FindFilesBaseOptions {
  rootDirectory: string;
  maxDepth: number;
  readDir(pathValue: string): Promise<DirectoryEntry[]>;
}

interface FindFilesByPatternOptions extends FindFilesBaseOptions {
  fileNamePattern: RegExp;
  skipDirectoryNames?: ReadonlySet<string>;
}

interface FindFilesByNameOptions extends FindFilesBaseOptions {
  targetFileName: string;
}

interface FindDirectoriesByNameOptions extends FindFilesBaseOptions {
  targetDirectoryName: string;
  stopTraversalWhenMatched?: boolean;
}

async function walkDirectoryTree(options: WalkDirectoryTreeOptions): Promise<void> {
  const queue: WalkQueueItem[] = [{ directory: options.rootDirectory, depth: 0 }];
  const visited = new Set<string>();

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const current = queue[cursor];

    if (!current || current.depth > options.maxDepth) {
      continue;
    }

    const visitKey = current.directory.toLowerCase();
    if (visited.has(visitKey)) {
      continue;
    }

    visited.add(visitKey);

    const entries = [...(await options.readDir(current.directory))].sort((left, right) =>
      left.name.localeCompare(right.name),
    );

    for (const entry of entries) {
      const nextPath = join(current.directory, entry.name);

      if (!entry.isDirectory) {
        options.onFile?.({
          currentDirectory: current.directory,
          filePath: nextPath,
          fileName: entry.name,
          depth: current.depth,
        });
        continue;
      }

      if (current.depth >= options.maxDepth) {
        continue;
      }

      if (
        options.shouldEnterDirectory?.({
          currentDirectory: current.directory,
          nextDirectory: nextPath,
          entryName: entry.name,
          depth: current.depth,
        }) === false
      ) {
        continue;
      }

      queue.push({
        directory: nextPath,
        depth: current.depth + 1,
      });
    }
  }
}

export async function findFilesByName(options: FindFilesByNameOptions): Promise<string[]> {
  const files: string[] = [];

  await walkDirectoryTree({
    rootDirectory: options.rootDirectory,
    maxDepth: options.maxDepth,
    readDir: options.readDir,
    onFile: ({ filePath, fileName }) => {
      if (fileName === options.targetFileName) {
        files.push(filePath);
      }
    },
  });

  return files;
}

export async function findFilesByPattern(
  options: FindFilesByPatternOptions,
): Promise<string[]> {
  const files: string[] = [];

  await walkDirectoryTree({
    rootDirectory: options.rootDirectory,
    maxDepth: options.maxDepth,
    readDir: options.readDir,
    shouldEnterDirectory: ({ entryName }) => {
      if (!options.skipDirectoryNames) {
        return true;
      }

      return !options.skipDirectoryNames.has(entryName);
    },
    onFile: ({ filePath, fileName }) => {
      if (options.fileNamePattern.test(fileName)) {
        files.push(filePath);
      }
    },
  });

  return files;
}

export async function findDirectoriesByName(
  options: FindDirectoriesByNameOptions,
): Promise<string[]> {
  const directories = new Set<string>();
  const stopTraversalWhenMatched = options.stopTraversalWhenMatched ?? false;

  await walkDirectoryTree({
    rootDirectory: options.rootDirectory,
    maxDepth: options.maxDepth,
    readDir: options.readDir,
    shouldEnterDirectory: ({ nextDirectory, entryName }) => {
      if (entryName === options.targetDirectoryName) {
        directories.add(nextDirectory);
        return !stopTraversalWhenMatched;
      }

      return true;
    },
  });

  return [...directories].sort((left, right) => left.localeCompare(right));
}
