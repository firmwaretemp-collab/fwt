const emailService = require('./emailService');

const isConfigured = () => Boolean(
  emailService.isConfigured?.()
  && emailService.hasRefreshToken?.()
);

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const sendAccountCreated = async ({ to, username, roles, initialPassword }) => {
  if (!isConfigured()) {
    return { sent: false, error: 'Email service is not configured or the mailbox is not connected' };
  }

  const loginUrl = process.env.APP_LOGIN_URL || 'http://localhost:5173/login';
  const roleText = Array.isArray(roles) ? roles.join(', ') : String(roles || '');
  const appName = 'Firmware Custom';

  const text = [
    `Hello ${username},`,
    '',
    `An account has been created for you on ${appName}.`,
    '',
    `Username: ${username}`,
    `Email: ${to}`,
    `Role: ${roleText}`,
    `Login: ${loginUrl}`,
    `Initial password: ${initialPassword}`,
    '',
    'Sign in and change your password right away. If you were not expecting this email, contact your administrator.',
  ].join('\n');

  const html = `<p>Hello ${escapeHtml(username)},</p>
<p>An account has been created for you on ${appName}.</p>
<ul>
  <li><strong>Username:</strong> ${escapeHtml(username)}</li>
  <li><strong>Email:</strong> ${escapeHtml(to)}</li>
  <li><strong>Role:</strong> ${escapeHtml(roleText)}</li>
  <li><strong>Login:</strong> <a href="${escapeHtml(loginUrl)}">${escapeHtml(loginUrl)}</a></li>
  <li><strong>Initial password:</strong> ${escapeHtml(initialPassword)}</li>
</ul>
<p>Sign in and change your password right away. If you were not expecting this email, contact your administrator.</p>`;

  try {
    await emailService.sendMail({
      to,
      subject: `Your ${appName} account has been created`,
      text,
      html,
    });
    return { sent: true, error: null };
  } catch (err) {
    console.error(`Account email to ${to} failed: ${err.message}`);
    return { sent: false, error: 'Could not deliver the account email' };
  }
};

const sendPasswordReset = async ({ to, username, resetUrl, expiresMinutes }) => {
  if (!isConfigured()) {
    return { sent: false, error: 'Microsoft Graph is not configured or the mailbox is not connected' };
  }

  const appName = 'Firmware Custom';
  const text = [
    `Hello ${username},`,
    '',
    `A password reset was requested for your ${appName}: ${username} account.`,
    '',
    `Password reset URL: ${resetUrl}`,
    '',
    `This reset link will expire in ${expiresMinutes} minutes and can be used only once.`,
    'If you did not request this action, please ignore this email.',
  ].join('\n');

  const html = `<p>Hello ${escapeHtml(username)},</p>
<p>A password reset was requested for your ${appName}: ${escapeHtml(username)} account.</p>
<p>Password reset URL: <a href="${escapeHtml(resetUrl)}">Reset your password</a></p>
<p>This reset link will expire in ${escapeHtml(expiresMinutes)} minutes and can be used only once. If you did not request this action, please ignore this email.</p>`;

  try {
    await emailService.sendMail({
      to,
      subject: `Password reset for ${appName}`,
      text,
      html,
    });
    return { sent: true, error: null };
  } catch (err) {
    console.error(`Password reset email to ${to} failed: ${err.message}`);
    return { sent: false, error: 'Could not deliver the account email' };
  }
};

module.exports = { sendAccountCreated, isConfigured, sendPasswordReset };
