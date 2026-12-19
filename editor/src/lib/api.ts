// The commands the Rust side offers (src-tauri/src/lib.rs).
import { invoke } from '@tauri-apps/api/core';

export interface Status {
  git: string | null;
  gh: string | null;
  login: string | null;
  repo: string | null;
  testRepo: boolean;
  cloned: boolean;
  dataDir: string;
}
export interface Candidate { repo: string; canPublish: boolean; isFork: boolean }
export interface FileEntry { path: string; text: string }
export interface Change { path: string; text?: string; base64?: string; delete?: boolean }
export interface SaveResult { changed: boolean; commit: string }
export interface LastChange { description: string; canUndo: boolean }

export const api = {
  status: () => invoke<Status>('status'),
  candidates: () => invoke<Candidate[]>('candidates'),
  connect: (repo: string) => invoke<Status>('connect', { repo }),
  sync: () => invoke<string>('sync'),
  listFiles: (dir: string) => invoke<FileEntry[]>('list_files', { dir }),
  listImages: () => invoke<string[]>('list_images'),
  readImage: (path: string) => invoke<string>('read_image', { path }),
  save: (changes: Change[], message: string) => invoke<SaveResult>('save', { changes, message }),
  undo: () => invoke<string>('undo'),
  lastChange: () => invoke<LastChange>('last_change'),
};

/** Errors from the Rust side arrive as plain strings. */
export const messageOf = (e: unknown) => (typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));
