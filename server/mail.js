import nodemailer from 'nodemailer';

export function invitationMailer(env = process.env) {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, MAIL_FROM, PUBLIC_APP_URL } = env;
  if (!SMTP_HOST && !MAIL_FROM && !PUBLIC_APP_URL) return undefined;
  if (!SMTP_HOST || !MAIL_FROM || !PUBLIC_APP_URL || Boolean(SMTP_USER) !== Boolean(SMTP_PASSWORD)) {
    throw new Error('Set SMTP_HOST, MAIL_FROM, PUBLIC_APP_URL, and either both or neither of SMTP_USER and SMTP_PASSWORD.');
  }
  const base = new URL(PUBLIC_APP_URL);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if ((base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback))
    || base.username || base.password || base.search || base.hash) {
    throw new Error('Set PUBLIC_APP_URL to the workspace HTTPS address (HTTP is allowed on localhost).');
  }
  const secure = env.SMTP_SECURE === '1' || (env.SMTP_SECURE !== '0' && SMTP_PORT === '465');
  const port = SMTP_PORT === undefined ? (secure ? 465 : 587) : Number(SMTP_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Set SMTP_PORT to a valid port.');
  const transport = nodemailer.createTransport({
    host: SMTP_HOST, port, secure, requireTLS: !secure && env.SMTP_REQUIRE_TLS !== '0',
    auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASSWORD } : undefined,
    connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 20_000,
    disableFileAccess: true, disableUrlAccess: true,
  });
  return async ({ email, role, token }) => {
    const url = new URL(base);
    url.hash = `/invite?${new URLSearchParams({ token })}`;
    const result = await transport.sendMail({
      from: MAIL_FROM, to: { address: email, name: '' },
      subject: 'Your invitation to Daily Link Tracker',
      text: `You were invited to join Daily Link Tracker as ${role === 'admin' ? 'an admin' : `a ${role}`}.\n\n`
        + `Accept your invitation and set your password:\n${url.href}\n\n`
        + 'This link expires in seven days and can only be used once. If you weren’t expecting this invitation, you can ignore this email.',
    });
    if (!result.accepted?.length) throw new Error('The mail server did not accept the recipient.');
  };
}
