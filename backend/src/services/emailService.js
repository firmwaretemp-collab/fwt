const { ConfidentialClientApplication } = require('@azure/msal-node');
const { ApiError } = require('../middleware/errorHandler');

const GRAPH_ROOT = 'https://graph.microsoft.com/v1.0';

const getScopes = () => ['https://graph.microsoft.com/.default'];

const getCenterMailbox = () =>
  String(process.env.MS_MAILBOX || process.env.MS_CENTER_MAILBOX || '').trim();

const isConfigured = () => Boolean(
  process.env.MS_TENANT_ID &&
  (process.env.MS_CLIENT_ID || process.env.MS_CENTER_CLIENT_ID) &&
  (process.env.MS_CLIENT_SECRET || process.env.MS_CENTER_CLIENT_SECRET) &&
  getCenterMailbox()
);

let graphClient = null;
let initialized = false;

const getClientCredentials = () => ({
  clientId: process.env.MS_CLIENT_ID || process.env.MS_CENTER_CLIENT_ID,
  clientSecret: process.env.MS_CLIENT_SECRET || process.env.MS_CENTER_CLIENT_SECRET,
});

const createMsalClient = () => {
  if (!isConfigured()) {
    throw new ApiError(503, 'Microsoft Graph application credentials are not configured');
  }
  const credentials = getClientCredentials();
  return new ConfidentialClientApplication({
    auth: {
      clientId: credentials.clientId,
      authority: `https://login.microsoftonline.com/${process.env.MS_TENANT_ID}`,
      clientSecret: credentials.clientSecret,
    },
  });
};

const initialize = async () => {
  if (!isConfigured()) {
    initialized = false;
    graphClient = null;
    return;
  }
  graphClient = createMsalClient();
  initialized = true;
};

const hasRefreshToken = () => initialized;
const isConnected = () => isConfigured() && initialized;

const getStatus = async () => ({
  configured: isConfigured(),
  connected: isConfigured() && initialized,
  centerMailbox: getCenterMailbox(),
  readerMailboxes: [],
  readerConfigured: false,
  centerConfigured: isConfigured(),
});

// Legacy delegated OAuth entry points are intentionally disabled for application-only operation.
const getAuthUrl = async () => {
  throw new ApiError(410, 'OAuth user login is disabled. Microsoft Graph uses application permissions.');
};

const handleCallback = async () => {
  throw new ApiError(410, 'OAuth callback is disabled. Microsoft Graph uses application permissions.');
};

const getAccessToken = async () => {
  if (!initialized) await initialize();
  if (!initialized) throw new ApiError(503, 'Microsoft Graph application is not configured');

  const result = await graphClient.acquireTokenByClientCredential({ scopes: getScopes() });
  if (!result?.accessToken) throw new ApiError(503, 'Microsoft Graph access token unavailable');
  return result.accessToken;
};

const graphRequest = async (kind, path, { method = 'GET', body, headers = {} } = {}) => {
  const accessToken = await getAccessToken(kind);
  const response = await fetch(`${GRAPH_ROOT}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...headers,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  if (!response.ok) {
    let detail = null;
    try { detail = await response.json(); } catch {}
    const message = detail?.error?.message || `Microsoft Graph returned ${response.status}`;
    const error = new Error(message);
    error.status = response.status;
    error.graphCode = detail?.error?.code;
    throw error;
  }

  if (response.status === 204 || response.status === 202) return null;
  const contentType = response.headers.get('content-type') || '';
  return contentType.includes('application/json') ? response.json() : response.arrayBuffer();
};

const sendMail = async ({ to, subject, text = '', html = '' }) => {
  const safeTo = String(to).replace(/[\r\n]/g, '').trim();
  const centerMailbox = getCenterMailbox();
  if (!safeTo) throw new ApiError(400, 'Email recipient is required');
  if (!centerMailbox) throw new ApiError(503, 'Microsoft Graph center mailbox is not configured');

  await graphRequest('center', `/users/${encodeURIComponent(centerMailbox)}/sendMail`, {
    method: 'POST',
    body: {
      message: {
        subject: String(subject),
        body: {
          contentType: html ? 'HTML' : 'Text',
          content: html || text,
        },
        toRecipients: [{ emailAddress: { address: safeTo } }],
      },
      saveToSentItems: true,
    },
  });
  return { id: null, provider: 'microsoft-graph', mailbox: centerMailbox };
};

const collectMessageBody = (message) => {
  const body = message.body || {};
  if (String(body.contentType || '').toLowerCase() === 'html') {
    return { text: '', html: body.content || '' };
  }
  return { text: body.content || '', html: '' };
};

const attachmentsOf = (message) => (message.attachments || [])
  .filter((attachment) =>
    attachment['@odata.type'] === '#microsoft.graph.fileAttachment' || attachment.name
  )
  .map((attachment) => ({
    filename: attachment.name,
    mimeType: attachment.contentType,
    size: attachment.size,
    attachmentId: attachment.id,
  }));

const getEmailShape = (message, mailbox) => ({
  id: message.id,
  mailbox,
  threadId: message.conversationId,
  from: message.from?.emailAddress
    ? `${message.from.emailAddress.name ? `${message.from.emailAddress.name} <` : ''}${message.from.emailAddress.address}${message.from.emailAddress.name ? '>' : ''}`
    : null,
  to: (message.toRecipients || []).map((recipient) => recipient.emailAddress?.address).filter(Boolean).join(', '),
  subject: message.subject,
  date: message.receivedDateTime,
  snippet: message.bodyPreview,
  body: collectMessageBody(message),
  attachments: attachmentsOf(message).map((attachment) => ({ ...attachment, mailbox })),
  categories: message.categories || [],
});

const listEmails = async ({ q = '', maxResults = 10, todayStart = '' } = {}) => {
  const top = Math.min(Math.max(Number(maxResults) || 1, 1), 20);
  const mailbox = getCenterMailbox();
  if (!mailbox) throw new ApiError(503, 'MS_MAILBOX is not configured');

  const filterParts = ['hasAttachments eq true'];
  const parsedTodayStart = new Date(todayStart);
  if (todayStart && Number.isFinite(parsedTodayStart.getTime())) {
    filterParts.push(`receivedDateTime ge ${parsedTodayStart.toISOString()}`);
  }

  const graphFilter = filterParts.join(' and ');
  const path = `/users/${encodeURIComponent(mailbox)}/messages` +
    `?$filter=${encodeURIComponent(graphFilter)}` +
    `&$orderby=receivedDateTime%20desc&$top=${top}` +
    '&$select=id,conversationId,from,toRecipients,subject,receivedDateTime,bodyPreview,body,categories,hasAttachments&' +
    '$expand=attachments($select=id,name,contentType,size,isInline)';

  const data = await graphRequest('center', path);
  return (data.value || [])
    .filter((message) => !(message.categories || []).includes('WO_IMPORTED'))
    .map((message) => getEmailShape(message, mailbox))
    .slice(0, top);
};

const getEmail = async (mailboxOrId, optionalId) => {
  const mailbox = getCenterMailbox();
  const id = optionalId || mailboxOrId;
  if (!mailbox || !id) throw new ApiError(400, 'Mailbox and message ID are required');

  const path = `/users/${encodeURIComponent(mailbox)}/messages/${encodeURIComponent(id)}?` +
    '$select=id,conversationId,from,toRecipients,subject,receivedDateTime,bodyPreview,body,categories,hasAttachments&' +
    '$expand=attachments($select=id,name,contentType,size,isInline)';
  return getEmailShape(await graphRequest('center', path), mailbox);
};

const getAttachment = async (messageId, attachmentId) => {
  const mailbox = getCenterMailbox();
  if (!mailbox) throw new ApiError(503, 'Microsoft Graph center mailbox is not configured');

  const value = await graphRequest(
    'center',
    `/users/${encodeURIComponent(mailbox)}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}/$value`
  );
  return Buffer.from(value);
};

// Categories are stored on messages in the central mailbox.
const ensureLabel = async (name) => name;

const addLabelToMessages = async (messageIds, categoryName) => {
  if (!messageIds.length) return;
  const centerMailbox = getCenterMailbox();
  if (!centerMailbox) throw new ApiError(503, 'Microsoft Graph center mailbox is not configured');

  for (const entry of messageIds) {
    const messageId = entry && typeof entry === 'object' ? entry.id : entry;
    if (!messageId) continue;

    const escapedId = encodeURIComponent(messageId);
    const message = await graphRequest(
      'center',
      `/users/${encodeURIComponent(centerMailbox)}/messages/${escapedId}?$select=categories`
    );
    const categories = Array.from(new Set([...(message.categories || []), categoryName])).filter(Boolean);
    await graphRequest(
      'center',
      `/users/${encodeURIComponent(centerMailbox)}/messages/${escapedId}`,
      { method: 'PATCH', body: { categories } }
    );
  }
};

module.exports = {
  getAuthUrl,
  handleCallback,
  initialize,
  hasRefreshToken,
  isConnected,
  listEmails,
  getEmail,
  isConfigured,
  attachmentsOf,
  getAttachment,
  sendMail,
  ensureLabel,
  addLabelToMessages,
  getStatus,
  getCenterMailbox,
};
