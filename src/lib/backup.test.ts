import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestDb } from '~/test/db';
import { backupConfig, backupIfDue, lastBackupDay, runBackup } from './backup';
import { authorization, type S3Config } from './s3';

const CFG: S3Config = { endpoint: 'https://store.test', region: 'auto', bucket: 'b', accessKeyId: 'id', secretAccessKey: 'secret' };
const NOW = new Date('2026-12-19T03:00:00Z');

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

function recorder() {
  const uploads: { key: string; body: Uint8Array; contentType: string }[] = [];
  const upload = async (_cfg: S3Config, key: string, body: Uint8Array, contentType: string) => {
    uploads.push({ key, body, contentType });
  };
  return { uploads, upload };
}

describe('backups', () => {
  it('uploads a compressed copy that opens as a database with the data in it', async () => {
    const db = createTestDb();
    await db.prepare("INSERT INTO subscribers (email, status) VALUES ('a@b.co', 'confirmed')").run();
    const { uploads, upload } = recorder();

    const done = await runBackup(db, CFG, NOW, upload);
    expect(done).toMatchObject({ day: '2026-12-19', key: 'daily/19.db.gz' });
    expect(uploads.map((u) => u.key)).toEqual(['daily/19.db.gz', 'monthly/2026-12.db.gz']);

    dir = mkdtempSync(join(tmpdir(), 'vine-restore-'));
    const restored = join(dir, 'restored.db');
    writeFileSync(restored, gunzipSync(uploads[0].body));
    const copy = new DatabaseSync(restored);
    expect(copy.prepare('SELECT email, status FROM subscribers').all()).toEqual([{ email: 'a@b.co', status: 'confirmed' }]);
    copy.close();
  });

  it('runs once a day', async () => {
    const db = createTestDb();
    const { uploads, upload } = recorder();
    expect(await lastBackupDay(db)).toBeNull();

    expect(await backupIfDue(db, CFG, NOW, upload)).not.toBeNull();
    expect(await backupIfDue(db, CFG, new Date('2026-12-19T23:59:00Z'), upload)).toBeNull();
    expect(uploads).toHaveLength(2);
    expect(await lastBackupDay(db)).toBe('2026-12-19');

    expect(await backupIfDue(db, CFG, new Date('2026-12-20T00:01:00Z'), upload)).toMatchObject({ key: 'daily/20.db.gz' });
    expect(await lastBackupDay(db)).toBe('2026-12-20');
  });

  it('does not record a day when the upload fails', async () => {
    const db = createTestDb();
    const failing = async () => {
      throw new Error('bucket is down');
    };
    await expect(runBackup(db, CFG, NOW, failing)).rejects.toThrow('bucket is down');
    expect(await lastBackupDay(db)).toBeNull();
  });

  it('is off until every bucket setting is present', () => {
    const full = { AWS_ACCESS_KEY_ID: 'id', AWS_SECRET_ACCESS_KEY: 's', AWS_ENDPOINT_URL_S3: 'https://store.test', BUCKET_NAME: 'b' };
    expect(backupConfig(full)).toMatchObject({ bucket: 'b', region: 'auto' });
    expect(backupConfig({ ...full, AWS_REGION: 'us-east-1' })?.region).toBe('us-east-1');
    expect(backupConfig({ ...full, BUCKET_NAME: undefined })).toBeNull();
    expect(backupConfig({})).toBeNull();
  });
});

describe('S3 request signing', () => {
  // The "GET Object" example from AWS's Signature Version 4 documentation.
  it('matches the published AWS example', () => {
    const url = new URL('https://examplebucket.s3.amazonaws.com/test.txt');
    const header = authorization(
      { region: 'us-east-1', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' },
      'GET',
      url,
      {
        host: 'examplebucket.s3.amazonaws.com',
        range: 'bytes=0-9',
        'x-amz-content-sha256': 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        'x-amz-date': '20130524T000000Z',
      }
    );
    expect(header).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, ' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41'
    );
  });
});
