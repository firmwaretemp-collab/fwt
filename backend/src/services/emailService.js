const jwt = require('jsonwebtoken');
const { gmail } = require('@googleapis/gmail');
const { OAuth2Client } = require('google-auth-library');
const crypto = require('crypto');
const { ApiError } = require('../middleware/errorHandler');
const integrationSecretRepository = require('../repositories/integrationTemp');

const SCOPES = (process.env.GMAIL_OAUTH_SCOPES || 'https://www.googleapis.com/auth/gmail.send')
  .split(/\s+/).filter(Boolean);

const isConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
let refreshToken = process.env.GMAIL_REFRESH_TOKEN || null;

const getEncryptionKey = () => {
  const encoded = process.env.GMAIL_TOKEN_ENCRYPTION_KEY || '';
  const key = Buffer.from(encoded, 'base64');
  if (key.length !== 32 || key.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) {
    throw new Error('GMAIL_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key');
  }
  return key;
};

const encryptRefreshToken = (token) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  };
};

const decryptRefreshToken = ({ ciphertext, iv, auth_tag }) => {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(),
    Buffer.from(iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(auth_tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
};

const persistRefreshToken = async (token) => {
  await integrationSecretRepository.ensureTable();
  await integrationSecretRepository.upsert('gmail_refresh_token', encryptRefreshToken(token));
  refreshToken = token;
};

const initialize = async () => {
  await integrationSecretRepository.ensureTable();
  const saved = await integrationSecretRepository.get('gmail_refresh_token');
  if (saved) {
    refreshToken = decryptRefreshToken(saved);
    return;
  }

  // Bootstrap from the legacy environment variable once, then use the encrypted database value.
  if (refreshToken) await persistRefreshToken(refreshToken);
};

const hasRefreshToken = () => Boolean(refreshToken);
const isConnected = () => isConfigured() && hasRefreshToken();

const newAuth = () => new OAuth2Client({
  clientId: process.env.GOOGLE_CLIENT_ID,
  clientSecret: process.env.GOOGLE_CLIENT_SECRET,
  redirectUri: process.env.GOOGLE_REDIRECT_URI,
});

const getAuthUrl = () => {
  if (!isConfigured()) throw new ApiError(503, 'Google OAuth is not configured');
  return newAuth().generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent', // forces refresh token
    scope: SCOPES,
    state: jwt.sign({ purpose: 'gmail-oauth' }, process.env.JWT_SECRET, { expiresIn: '10m' }),
  });
};

const toBase64Url = (str) => Buffer.from(str).toString('base64url');

const wrapBase64 = (value) =>
  Buffer.from(String(value || ''), 'utf8')
    .toString('base64')
    .match(/.{1,76}/g)
    ?.join('\r\n') || '';

const sendMail = async ({ to, subject, text = '', html = '' }) => {
  const gmail = client(); // requires GOOGLE_CLIENT_ID/SECRET + GMAIL_REFRESH_TOKEN
  const boundary = `fc_${crypto.randomBytes(12).toString('hex')}`;
  const safeTo = String(to).replace(/[\r\n]/g, '');
  const safeSubject = `=?UTF-8?B?${Buffer.from(String(subject), 'utf8').toString('base64')}?=`;
  const message = [
    `To: ${safeTo}`,
    `Subject: ${safeSubject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(text),
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(html),
    `--${boundary}--`,
    '',
  ].join('\r\n');

  const { data } = await gmail.users.messages.send({
    userId: 'me',
    requestBody: { raw: toBase64Url(message) },
  });
  return data;
};

const handleCallback = async (code, state) => {
  if (!code) throw new ApiError(400, 'Google OAuth authorization code is missing. Start the Gmail connection again.');
  if (!state) throw new ApiError(400, 'OAuth state is missing. Start Gmail connection from the Email Import page; do not open the callback URL directly.');
  try {
    if (jwt.verify(state, process.env.JWT_SECRET).purpose !== 'gmail-oauth') throw new Error();
  } catch {
    throw new ApiError(400, 'Invalid OAuth state');
  }
  const { tokens } = await newAuth().getToken(code);
  if (tokens.refresh_token) {
    await persistRefreshToken(tokens.refresh_token);
  } else if (!refreshToken) {
    throw new ApiError(400, 'No refresh token returned — remove app access at myaccount.google.com/permissions and retry');
  }
  return { configured: true };
};

const client = () => {
  if (!isConnected()) throw new ApiError(503, 'Gmail is not connected');
  const auth = newAuth();
  auth.setCredentials({ refresh_token: refreshToken });
  return gmail({ version: 'v1', auth });
};

const decode = (data) => Buffer.from(data, 'base64url').toString('utf8');

const collectBody = (part, out = {}) => {
  if (!part) return out;
  if (part.body && part.body.data) {
    const text = decode(part.body.data);
    if (part.mimeType === 'text/plain') out.text = out.text || text;
    if (part.mimeType === 'text/html') out.html = out.html || text;
  }
  (part.parts || []).forEach((p) => collectBody(p, out));
  return out;
};

const headersOf = (message) =>
  Object.fromEntries((message.payload.headers || []).map((h) => [h.name.toLowerCase(), h.value]));

//gate ambil 5 terbaru
const listEmails = async ({ q = '', maxResults = 10 } = {}) => {
  const gmail = client();
  const { data } = await gmail.users.messages.list({
    userId: 'me',
    q,
    maxResults: Math.min(Number(maxResults) || 10, 20),
  });
  const ids = (data.messages || []).map((m) => m.id);
  return Promise.all(ids.map((id) => getEmail(id)));
};

const getEmail = async (id) => {
  const gmail = client();
  const { data } = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
  const h = headersOf(data);
  return {
    id: data.id,
    threadId: data.threadId,
    from: h.from,
    to: h.to,
    subject: h.subject,
    date: h.date,
    snippet: data.snippet,
    body: collectBody(data.payload),
    attachments: attachmentsOf(data.payload)
  };
};
const attachmentsOf = (part, out = []) => {
  if (!part) return out;
  if (part.body && part.body.attachmentId) {
    out.push({ filename: part.filename, mimeType: part.mimeType, size: part.body.size, attachmentId: part.body.attachmentId });
  }
  (part.parts || []).forEach((p) => attachmentsOf(p, out));
  return out;
};


const getAttachment = async (messageId, attachmentId) => {
  const { data } = await client().users.messages.attachments.get({ userId: 'me', messageId, id: attachmentId });
  return Buffer.from(data.data, 'base64url');
};

const ensureLabel = async (name) => {
  const gmail = client();
  const { data } = await gmail.users.labels.list({ userId: 'me' });
  const existing = (data.labels || []).find((label) => label.name === name);

  if (existing) return existing.id;

  const { data: created } = await gmail.users.labels.create({
    userId: 'me',
    requestBody: {
      name,
      labelListVisibility: 'labelShow',
      messageListVisibility: 'show',
    },
  });

  return created.id;
};

const addLabelToMessages = async (messageIds, labelId) => {
  if (!messageIds.length) return;

  await client().users.messages.batchModify({
    userId: 'me',
    requestBody: {
      ids: messageIds,
      addLabelIds: [labelId],
    },
  });
};

module.exports = { getAuthUrl, handleCallback, initialize, hasRefreshToken, isConnected, listEmails, getEmail, isConfigured, attachmentsOf, getAttachment, toBase64Url, sendMail,
  ensureLabel, addLabelToMessages
};
