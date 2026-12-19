// Calendar invites (.ics attachments) for booking emails. Written by hand: one
// event is a dozen lines, not worth a library.

export interface Invite {
  uid: string;
  start: number;
  end: number;
  title: string;
  description: string;
  /** A meeting link, or where to meet. */
  location?: string;
  organizerEmail: string;
  /** Raise this each time the same booking's invite is sent again (a reschedule). */
  sequence?: number;
  cancelled?: boolean;
  now?: number;
}

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const text = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');

/** Lines longer than 75 bytes are continued on the next line, which starts with a space. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > (out.length ? 74 : 75)) {
      out.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n ');
}

export function inviteIcs(invite: Invite): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//The Divine Vine//Booking//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${invite.cancelled ? 'CANCEL' : 'PUBLISH'}`,
    'BEGIN:VEVENT',
    `UID:${invite.uid}@thedivinevine.org`,
    `DTSTAMP:${stamp(invite.now ?? Date.now())}`,
    `DTSTART:${stamp(invite.start)}`,
    `DTEND:${stamp(invite.end)}`,
    `SEQUENCE:${invite.sequence ?? 0}`,
    `STATUS:${invite.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    `SUMMARY:${text(invite.title)}`,
    `DESCRIPTION:${text(invite.description)}`,
    ...(invite.location ? [`LOCATION:${text(invite.location)}`] : []),
    `ORGANIZER;CN=The Divine Vine:mailto:${invite.organizerEmail}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}
