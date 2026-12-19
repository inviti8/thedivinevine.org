// The two S3 calls the backups need (PUT and GET), signed by hand with AWS
// Signature V4 so the site doesn't carry an SDK. Works with any S3-compatible
// store; production uses Fly's Tigris bucket.
import { createHash, createHmac } from 'node:crypto';

export interface S3Config {
  /** e.g. https://fly.storage.tigris.dev */
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export class S3Error extends Error {
  name = 'S3Error';
}

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Uint8Array, data: string) => createHmac('sha256', key).update(data).digest();

/** 20130524T000000Z */
const amzDate = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/**
 * The Authorization header for a request. `headers` must already hold every
 * header that will be sent and signed, including host, x-amz-date and x-amz-content-sha256.
 */
export function authorization(
  cfg: Pick<S3Config, 'region' | 'accessKeyId' | 'secretAccessKey'>,
  method: string,
  url: URL,
  headers: Record<string, string>
): string {
  const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v.trim()]));
  const signedHeaders = names.join(';');
  const canonical = [
    method,
    url.pathname,
    [...url.searchParams].map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).sort().join('&'),
    ...names.map((h) => `${h}:${lower[h]}`),
    '',
    signedHeaders,
    lower['x-amz-content-sha256'],
  ].join('\n');

  const stamp = lower['x-amz-date'];
  const scope = `${stamp.slice(0, 8)}/${cfg.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n');
  const key = ['s3', 'aws4_request'].reduce(
    (k, part) => hmac(k, part),
    hmac(hmac(`AWS4${cfg.secretAccessKey}`, stamp.slice(0, 8)), cfg.region)
  );
  return `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${hmac(key, toSign).toString('hex')}`;
}

async function send(cfg: S3Config, method: 'PUT' | 'GET', key: string, body?: Uint8Array, contentType?: string) {
  const endpoint = new URL(cfg.endpoint);
  // Bucket in the host name ("virtual-hosted style"), which every S3-compatible store accepts.
  const url = new URL(`${endpoint.protocol}//${cfg.bucket}.${endpoint.host}/${key.split('/').map(encodeURIComponent).join('/')}`);
  const headers: Record<string, string> = {
    host: url.host,
    'x-amz-content-sha256': sha256(body ?? ''),
    'x-amz-date': amzDate(new Date()),
    ...(contentType && { 'content-type': contentType }),
  };
  const { host: _host, ...sent } = headers;
  return fetch(url, {
    method,
    headers: { ...sent, authorization: authorization(cfg, method, url, headers) },
    // Node's fetch takes bytes; the DOM typings just don't say so for this array type.
    body: body as BodyInit | undefined,
  });
}

export async function putObject(cfg: S3Config, key: string, body: Uint8Array, contentType: string): Promise<void> {
  const res = await send(cfg, 'PUT', key, body, contentType);
  if (!res.ok) throw new S3Error(`Upload of ${key} failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
}

/** The object's bytes, or null when there is no such object. */
export async function getObject(cfg: S3Config, key: string): Promise<Uint8Array | null> {
  const res = await send(cfg, 'GET', key);
  if (res.status === 404) return null;
  if (!res.ok) throw new S3Error(`Download of ${key} failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return new Uint8Array(await res.arrayBuffer());
}
