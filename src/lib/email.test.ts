import { afterEach, describe, expect, it, vi } from 'vitest';
import { esc, sendEmail, EmailError } from './email';
import { parseEnv, type RuntimeEnv } from './env';

const DB = {} as RuntimeEnv['DB'];
const liveEnv = parseEnv(
  { DB, FORWARD_EMAIL_PASSWORD: 'pw', OWNER_EMAIL: 'owner@example.com', DEBUG: 'false' },
  { dev: false }
);

afterEach(() => vi.unstubAllGlobals());

describe('esc', () => {
  it('escapes HTML-significant characters', () => {
    expect(esc(`<a href="x">Tom & Jerry's</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;');
    expect(esc(null)).toBe('');
    expect(esc(42)).toBe('42');
  });
});

describe('sendEmail', () => {
  it('logs instead of sending in debug mode', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await sendEmail(parseEnv({ DB }, { dev: true }), { to: 'a@b.co', subject: 'Hi', html: '<p>Hi</p>' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('to=a@b.co'));
    log.mockRestore();
  });

  it('posts to Forward Email with reply-to and base64 attachments', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"success":true}'));
    vi.stubGlobal('fetch', fetchMock);
    await sendEmail(liveEnv, {
      to: ['a@b.co'],
      subject: 'Booked',
      html: '<p>x</p>',
      attachments: [{ filename: 'invite.ics', content: 'BEGIN:VCALENDAR', type: 'text/calendar' }],
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.forwardemail.net/v1/emails');
    expect(init.headers.Authorization).toBe(`Basic ${btoa('orders@thedivinevine.org:pw')}`);
    expect(JSON.parse(init.body)).toEqual({
      from: { name: 'The Divine Vine', address: 'orders@thedivinevine.org' },
      to: ['a@b.co'],
      replyTo: 'owner@example.com',
      subject: 'Booked',
      html: '<p>x</p>',
      attachments: [
        { filename: 'invite.ics', content: btoa('BEGIN:VCALENDAR'), encoding: 'base64', contentType: 'text/calendar' },
      ],
    });
  });

  it('throws on a Forward Email error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('bad token', { status: 401 })));
    await expect(sendEmail(liveEnv, { to: 'a@b.co', subject: 's', html: 'h' })).rejects.toThrow(EmailError);
  });

  it('needs the mailbox password outside debug', async () => {
    const env = parseEnv({ DB, DEBUG: 'false' }, { dev: false });
    await expect(sendEmail(env, { to: 'a@b.co', subject: 's', html: 'h' })).rejects.toThrow(/FORWARD_EMAIL_PASSWORD/);
  });
});
