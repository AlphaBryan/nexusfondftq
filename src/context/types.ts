export type StackId = string;

export interface GitRemote {
  owner: string;
  repo: string;
  url: string;
}

export type RepoContext =
  | {
      inGitRepo: true;
      rootDir: string;
      cwd: string;
      remote: GitRemote | null;
      branch: string;
      isClean: boolean;
      detectedStacks: StackId[];
      detectedMarkers: Record<StackId, string[]>;
    }
  | {
      inGitRepo: false;
      cwd: string;
    };

export interface StackDef {
  markers: string[];
}
