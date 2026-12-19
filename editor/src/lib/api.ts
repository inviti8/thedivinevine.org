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
export interface UpdateInfo { count: number; notes: string[] }
/** ok: true is fine, false needs attention, null could not be found out. */
export interface CheckLine { label: string; ok: boolean | null; detail: string }
export interface Deploy { state: 'waiting' | 'running' | 'live' | 'checked' | 'failed'; detail: string; url: string | null }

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
  /** null when this copy has nowhere to get site updates from. */
  updateCheck: () => invoke<UpdateInfo | null>('update_check'),
  updateInstall: () => invoke<UpdateInfo>('update_install'),
  installGh: () => invoke<Status>('install_gh'),
  installGit: () => invoke<void>('install_git'),
  /** Resolves to the one-time code to type on GitHub's page (which it also opens). */
  signInStart: () => invoke<string>('sign_in_start'),
  /** Resolves once the code has been entered; rejects if cancelled or refused. */
  signInFinish: () => invoke<Status>('sign_in_finish'),
  signInCancel: () => invoke<void>('sign_in_cancel'),
  /** Makes the signed-in person's own copy of the shop; resolves to "owner/name". */
  createFork: () => invoke<string>('create_fork'),
  checkSetup: () => invoke<CheckLine[]>('check_setup'),
  /** null in test mode, where nothing is deployed. */
  deployStatus: (commit: string) => invoke<Deploy | null>('deploy_status', { commit }),
};

/** Errors from the Rust side arrive as plain strings. */
export const messageOf = (e: unknown) => (typeof e === 'string' ? e : e instanceof Error ? e.message : String(e));
