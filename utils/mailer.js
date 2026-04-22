// utils/mailer.js  — Real email sender with fallback dev mode
'use strict';
const nodemailer = require('nodemailer');

let transporter = null;

function buildTransporter() {
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_PASS;

  // If credentials not set, return null (dev mode)
  if (!user || !pass || user.includes('your_gmail') || pass.includes('your_app_password')) {
    return null;
  }

  const service = process.env.EMAIL_SERVICE || 'gmail';
  const host    = process.env.EMAIL_HOST;
  const port    = parseInt(process.env.EMAIL_PORT) || 587;

  const config = host
    ? { host, port, secure: port === 465, auth: { user, pass } }
    : { service, auth: { user, pass } };

  return nodemailer.createTransport(config);
}

async function testConnection() {
  const t = buildTransporter();
  if (!t) return false;
  try {
    await t.verify();
    return true;
  } catch {
    return false;
  }
}

function resetEmailHTML(name, code) {
  return `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:'Segoe UI',Arial,sans-serif">
  <div style="max-width:520px;margin:40px auto;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,0.08)">
    <div style="background:#243324;padding:32px;text-align:center">
      <h1 style="color:#fff;font-size:1.8rem;margin:0;font-family:Georgia,serif;letter-spacing:0.05em">SM<span style="color:#c8a84b">CS</span></h1>
      <p style="color:rgba(255,255,255,0.4);font-size:0.72rem;margin:6px 0 0;text-transform:uppercase;letter-spacing:0.14em">Secure Military Communication System</p>
    </div>
    <div style="padding:36px">
      <p style="color:#1a2e1a;font-size:1rem;margin-bottom:8px">Hello, <strong>${name}</strong></p>
      <p style="color:#5a6a5a;font-size:0.9rem;line-height:1.7;margin-bottom:26px">
        We received a request to reset your SMCS password. Use the 6-digit code below to complete the reset.
        This code expires in <strong>15 minutes</strong>.
      </p>
      <div style="background:#eef6ee;border:2px dashed #7aaa7a;border-radius:12px;padding:28px;text-align:center;margin-bottom:26px">
        <p style="color:#5a6a5a;font-size:0.76rem;text-transform:uppercase;letter-spacing:0.1em;margin:0 0 10px">Your 6-Digit Reset Code</p>
        <div style="font-size:2.8rem;font-weight:700;letter-spacing:0.45em;color:#243324;font-family:monospace">${code}</div>
        <p style="color:#7aaa7a;font-size:0.78rem;margin:10px 0 0">Expires in 15 minutes</p>
      </div>
      <p style="color:#7f8c8d;font-size:0.82rem;line-height:1.7;margin-bottom:20px">
        If you did not request a password reset, please ignore this email — your password will remain unchanged.
      </p>
      <hr style="border:none;border-top:1px solid #e8ece8;margin:20px 0"/>
      <p style="color:#aaa;font-size:0.74rem;text-align:center;margin:0">
        This is an automated message from SMCS. Do not reply to this email.
      </p>
    </div>
  </div>
</body>
</html>`;
}

async function sendResetEmail(toEmail, toName, code) {
  const t = buildTransporter();

  if (!t) {
    // Dev mode — no email configured
    console.log('\n📧 DEV MODE — Email not configured.');
    console.log(`   Reset code for ${toName} (${toEmail}): ${code}`);
    console.log('   To enable real emails, set EMAIL_USER and EMAIL_PASS in .env\n');
    return { sent: false, devMode: true, code };
  }

  const from = process.env.EMAIL_FROM || `SMCS System <${process.env.EMAIL_USER}>`;

  try {
    const info = await t.sendMail({
      from,
      to: toEmail,
      subject: '🔑 Your SMCS Password Reset Code',
      html: resetEmailHTML(toName, code),
      text: `Hello ${toName},\n\nYour SMCS password reset code is: ${code}\n\nThis code expires in 15 minutes.\n\nIf you did not request this, please ignore this email.`,
    });
    console.log(`📧 Reset email sent to ${toEmail} — messageId: ${info.messageId}`);
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    console.error(`📧 Email send failed: ${err.message}`);
    // Fall back to dev mode — show code in response so user isn't stuck
    return { sent: false, devMode: true, code, error: err.message };
  }
}

module.exports = { sendResetEmail, testConnection };
