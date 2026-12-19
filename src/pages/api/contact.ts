// POST { name, email, message } → emails the owner, with reply-to set to the sender.
import type { APIRoute } from 'astro';
import { z } from 'astro/zod';
import { emailLayout, esc, sendEmail } from '~/lib/email';
import { getEnv } from '~/lib/env';
import { clientIp, emailField, isBot, TOO_MANY, withinRateLimit } from '~/lib/forms';

export const prerender = false;

const UNAVAILABLE = 'The contact form is temporarily unavailable. Please email us instead.';

const contactRequest = z.object({
  name: z.string().trim().min(1).max(100),
  email: emailField,
  message: z.string().trim().min(1).max(5000),
});

export const POST: APIRoute = async ({ request, locals }) => {
  const env = getEnv(locals);
  if (!env.ownerEmail) return Response.json({ error: UNAVAILABLE }, { status: 503 });

  const body = await request.json().catch(() => null);
  // Tell bots it worked so they don't adapt.
  if (isBot(body)) return Response.json({ ok: true });

  const parsed = contactRequest.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: 'Please fill in your name, a valid email address and a message.' }, { status: 400 });
  }
  if (!(await withinRateLimit(env.db, 'contact', clientIp(request), { limit: 5, windowSeconds: 3600 }))) {
    return Response.json({ error: TOO_MANY }, { status: 429 });
  }

  const { name, email, message } = parsed.data;
  try {
    await sendEmail(env, {
      to: env.ownerEmail,
      replyTo: email,
      subject: `Contact form: ${name.replace(/[\r\n]+/g, ' ')}`,
      text: `From ${name} <${email}>\n\n${message}`,
      html: emailLayout({
        heading: 'New message',
        preheader: `From ${name}`,
        body: `<p><strong>${esc(name)}</strong> &lt;${esc(email)}&gt; wrote:</p>
<p style="white-space:pre-wrap">${esc(message)}</p>
<p style="font-size:13px;color:#5a4a3a">Reply to this email to answer them.</p>`,
      }),
    });
  } catch (err) {
    console.error('[contact] sending failed:', err);
    return Response.json({ error: UNAVAILABLE }, { status: 502 });
  }
  return Response.json({ ok: true });
};
