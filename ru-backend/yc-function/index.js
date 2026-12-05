const crypto = require('crypto');
const {
  Driver,
  TokenAuthService,
  getCredentialsFromEnv,
  TableDescription,
  Column,
  Types,
  TypedValues,
  AUTO_TX,
} = require('ydb-sdk');

const DEFAULT_YDB_ENDPOINT = 'grpcs://ydb.serverless.yandexcloud.net:2135';
const DEFAULT_YDB_DATABASE = '/ru-central1/b1g33f9adqr5op32bij8/etnurktoul3sj099ooga';

const ALLOWED_ORIGINS = new Set([
  'https://xn--80aifj4ajhigd.xn--p1ai',
  'https://www.xn--80aifj4ajhigd.xn--p1ai',
  'https://js1nelow.github.io',
]);

let driverPromise = null;
let latestIamToken = '';
let tableReady = false;

function buildCorsHeaders(origin) {
  const allowed = ALLOWED_ORIGINS.has(origin)
    ? origin
    : 'https://xn--80aifj4ajhigd.xn--p1ai';

  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Vary': 'Origin',
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
  };
}

function respond(statusCode, payload, origin = '') {
  return {
    statusCode,
    headers: buildCorsHeaders(origin),
    body: JSON.stringify(payload),
  };
}

function sanitizeText(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim()
    .slice(0, maxLen);
}

async function getYdbDriver(context) {
  const token = context && context.token && context.token.access_token;
  if (token) {
    latestIamToken = token;
  }

  if (!driverPromise) {
    const authService = latestIamToken
      ? {
          getAuthMetadata: () => new TokenAuthService(latestIamToken).getAuthMetadata(),
        }
      : getCredentialsFromEnv();

    const rawCs = process.env.YDB_CONNECTION_STRING;
    let endpoint = process.env.YDB_ENDPOINT || DEFAULT_YDB_ENDPOINT;
    let database = process.env.YDB_DATABASE || DEFAULT_YDB_DATABASE;

    if (rawCs) {
      const parsed = new URL(rawCs);
      endpoint = `${parsed.protocol}//${parsed.host}`;
      database = (parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '') || parsed.searchParams.get('database') || DEFAULT_YDB_DATABASE;
    }

    const driver = new Driver({
      connectionString: `${endpoint}?database=${encodeURIComponent(database)}`,
      authService,
    });

    driverPromise = driver.ready(8000).then((ready) => {
      if (!ready) {
        driverPromise = null;
        throw new Error('YDB driver connection timeout');
      }
      return driver;
    });
  }

  return driverPromise;
}

async function ensureLeadsTable(session) {
  if (tableReady) return;
  try {
    await session.describeTable('leads');
    tableReady = true;
  } catch (err) {
    const desc = new TableDescription()
      .withColumns(
        new Column('id', Types.optional(Types.UTF8)),
        new Column('name', Types.optional(Types.UTF8)),
        new Column('phone', Types.optional(Types.UTF8)),
        new Column('comment', Types.optional(Types.UTF8)),
        new Column('source', Types.optional(Types.UTF8)),
        new Column('details', Types.optional(Types.UTF8)),
        new Column('ip_address', Types.optional(Types.UTF8)),
        new Column('created_at', Types.optional(Types.TIMESTAMP))
      )
      .withPrimaryKey('id');

    await session.createTable('leads', desc);
    tableReady = true;
  }
}

module.exports.handler = async function (event, context) {
  const headers = event.headers || {};
  const origin = headers.Origin || headers.origin || '';
  const method = (
    event.httpMethod ||
    (event.requestContext && event.requestContext.http && event.requestContext.http.method) ||
    'POST'
  ).toUpperCase();

  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return respond(403, { status: 'error', error: 'Доступ запрещён CORS.' }, origin);
  }

  if (method === 'OPTIONS') {
    return { statusCode: 204, headers: buildCorsHeaders(origin), body: '' };
  }

  if (method !== 'POST') {
    return respond(405, { status: 'error', error: 'Используйте метод POST.' }, origin);
  }

  let input;
  try {
    const rawBody = event.isBase64Encoded
      ? Buffer.from(event.body || '', 'base64').toString('utf8')
      : event.body || '';
    input = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
  } catch {
    return respond(400, { status: 'error', error: 'Некорректный JSON.' }, origin);
  }

  if (!input || typeof input !== 'object') {
    return respond(400, { status: 'error', error: 'Пустое тело запроса.' }, origin);
  }

  if (input.user_website_check) {
    return respond(200, { status: 'ok' }, origin);
  }

  const name = sanitizeText(input.name, 100);
  const phone = sanitizeText(input.phone, 32);
  const comment = sanitizeText(input.comment, 1000);
  const source = sanitizeText(input.source, 120);
  const details = sanitizeText(input.details, 500);

  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) {
    return respond(400, { status: 'error', error: 'Укажите корректный номер телефона.' }, origin);
  }

  const clientIp = String(
    headers['X-Real-IP'] ||
      headers['x-real-ip'] ||
      (event.requestContext && event.requestContext.identity && event.requestContext.identity.sourceIp) ||
      ''
  ).slice(0, 45);

  const leadId = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  // 1. Первичная запись в YDB Serverless в РФ (152-ФЗ)
  try {
    const driver = await getYdbDriver(context);
    await driver.tableClient.withSession(async (session) => {
      await ensureLeadsTable(session);

      const query = `
        DECLARE $id AS Utf8;
        DECLARE $name AS Utf8;
        DECLARE $phone AS Utf8;
        DECLARE $comment AS Utf8;
        DECLARE $source AS Utf8;
        DECLARE $details AS Utf8;
        DECLARE $ip_address AS Utf8;
        DECLARE $created_at AS Timestamp;

        UPSERT INTO leads (id, name, phone, comment, source, details, ip_address, created_at)
        VALUES ($id, $name, $phone, $comment, $source, $details, $ip_address, $created_at);
      `;

      await session.executeQuery(
        query,
        {
          $id: TypedValues.utf8(leadId),
          $name: TypedValues.utf8(name),
          $phone: TypedValues.utf8(phone),
          $comment: TypedValues.utf8(comment),
          $source: TypedValues.utf8(source),
          $details: TypedValues.utf8(details),
          $ip_address: TypedValues.utf8(clientIp),
          $created_at: TypedValues.timestamp(new Date()),
        },
        AUTO_TX
      );
    });
  } catch (err) {
    console.error('YDB error:', err);
    return respond(500, { status: 'error', error: 'Ошибка сохранения заявки.' }, origin);
  }

  // 2. Уведомление в мессенджер MAX
  const lines = [`🔥 Новая заявка с сайта!`];
  if (source) lines.push(`Форма: ${source}`);
  if (name) lines.push(`Имя: ${name}`);
  lines.push(`Телефон: ${phone}`);
  if (details) lines.push(`Детали: ${details}`);
  if (comment) lines.push(`Комментарий: ${comment}`);
  lines.push(`ID в базе: ${leadId}`);
  const messageText = lines.join('\n');

  const botToken = process.env.MAX_BOT_TOKEN || '';
  const recipientsRaw = [process.env.MAX_USER_ID || '', process.env.MAX_USER_ID_2 || '']
    .join(',')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  let maxNotified = false;
  if (botToken && recipientsRaw.length > 0) {
    const results = await Promise.allSettled(
      recipientsRaw.map(async (uid) => {
        const res = await fetch(
          `https://platform-api.max.ru/messages?user_id=${encodeURIComponent(uid)}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': botToken,
            },
            body: JSON.stringify({ text: messageText }),
          }
        );
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          throw new Error(`MAX API [${uid}] HTTP ${res.status}: ${errText}`);
        }
      })
    );

    maxNotified = results.some((r) => r.status === 'fulfilled');
    results
      .filter((r) => r.status === 'rejected')
      .forEach((r) => console.error(r.reason && r.reason.message));
  }

  return respond(200, { status: 'ok', lead_id: leadId, max_notified: maxNotified }, origin);
};
