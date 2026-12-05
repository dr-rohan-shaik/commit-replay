/**
 * Frontend-facing types for the repo replay page.
 * These are simplified versions of database types suitable for UI consumption.
 */

export interface FileChange {
  path: string;
  oldPath?: string | null;
  additions: number;
  deletions: number;
  status: 'ADDED' | 'COPIED' | 'MODIFIED' | 'RENAMED' | 'DELETED';
  fileType: 'CODE' | 'DOCUMENTATION' | 'CONFIG' | 'TEST' | 'BINARY' | 'OTHER';
}

export interface Commit {
  sha: string;
  message: string;
  authorName: string;
  authorDate: string;
  insertions: number;
  deletions: number;
  filesChanged: number;
  isMerge: boolean;
  changedFiles?: FileChange[];
}

export interface NarrationInfo {
  id: string;
  chapterId: string;
  content?: string | null;
  generatedBy?: string | null;
  createdAt: Date;
}

export interface Chapter {
  id: string;
  order: number;
  title: string;
  description?: string | null;
  commitCount: number;
  startSha?: string | null;
  endSha?: string | null;
  narration?: NarrationInfo | null;
  commits: Commit[];
}