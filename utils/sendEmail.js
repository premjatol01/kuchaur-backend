const nodemailer = require('nodemailer');

/**
 * Universal Email Sender (Hybrid: Brevo HTTP REST API + SMTP)
 *
 * Mode selection:
 * 1. If EMAIL_PROVIDER === 'brevo' OR BREVO_API_KEY is present:
 *    Uses Brevo transactional HTTP REST API over standard HTTPS (Port 443).
 *    - Uses native Node fetch directly (zero dependency mismatch, zero port blocks).
 *    - 100% free (300 emails/day).
 *    - No custom domain required.
 * 2. If EMAIL_PROVIDER === 'smtp' OR (SMTP_HOST and SMTP_EMAIL are configured):
 *    Uses standard Nodemailer SMTP (Port 587 / 465).
 */
const sendEmail = async (options) => {
  const provider = (process.env.EMAIL_PROVIDER || '').toLowerCase();
  const hasBrevo = Boolean(process.env.BREVO_API_KEY && process.env.BREVO_API_KEY !== 'xkeysib_your_api_key_here');
  const useBrevo = provider === 'brevo' || (hasBrevo && provider !== 'smtp');

  // --- PATH 1: Brevo HTTP REST API (Recommended for Render/Vercel) ---
  if (useBrevo) {
    if (!process.env.BREVO_API_KEY) {
      throw new Error('[Email] BREVO_API_KEY is required when using Brevo provider.');
    }

    const senderEmail = process.env.BREVO_SENDER_EMAIL || process.env.SMTP_EMAIL || process.env.FROM_EMAIL || 'premjatolofficial@gmail.com';
    const senderName = process.env.FROM_NAME || 'KuchAur Platform';

    const payload = {
      sender: { name: senderName, email: senderEmail },
      to: [{ email: options.email }],
      subject: options.subject,
      htmlContent: options.html || options.message,
    };

    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'api-key': process.env.BREVO_API_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json().catch(() => null);

    if (!response.ok) {
      console.error('[Brevo Error]:', data);
      throw new Error(data?.message || `Brevo API error: ${response.statusText}`);
    }

    console.log('[Brevo] Email sent successfully! MessageId:', data?.messageId);
    return data;
  }

  // --- PATH 2: Standard SMTP (Preserved for live production server / paid Render) ---
  const port = Number(process.env.SMTP_PORT) || 587;
  const isPort465 = port === 465;
  const cleanPassword = process.env.SMTP_PASSWORD ? String(process.env.SMTP_PASSWORD).replace(/\s+/g, '') : '';

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: port,
    secure: isPort465,
    requireTLS: !isPort465,
    auth: {
      user: process.env.SMTP_EMAIL,
      pass: cleanPassword,
    },
    tls: {
      rejectUnauthorized: true,
    },
    connectionTimeout: 7000,
    greetingTimeout: 7000,
    socketTimeout: 7000,
  });

  const message = {
    from: `${process.env.FROM_NAME || 'KuchAur'} <${process.env.FROM_EMAIL || process.env.SMTP_EMAIL}>`,
    to: options.email,
    subject: options.subject,
    html: options.html || options.message,
  };

  const info = await transporter.sendMail(message);
  console.log('[SMTP] Message sent: %s', info.messageId);
  return info;
};

module.exports = sendEmail;
