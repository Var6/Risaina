import { type Logger, type LoggerOptions, pino } from 'pino';

/**
 * Pino logger with redaction. Request bodies are never logged by Fastify; the redaction list is
 * defence in depth for anything that flows through `log.info({...})`.
 */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'headers.authorization',
  'authorization',
  'password',
  '*.password',
  'newPassword',
  '*.newPassword',
  'token',
  '*.token',
  'refreshToken',
  '*.refreshToken',
  'accessToken',
  '*.accessToken',
  'tokens',
  '*.tokens',
  'email',
  '*.email',
  'text',
  '*.text',
  'message.text',
  'ping.message',
  '*.ping.message',
  'code',
  '*.code',
  'deviceToken',
  '*.deviceToken',
  'resetUrl',
  '*.resetUrl',
  // shared lists: titles, bodies and item text are private content
  'title',
  '*.title',
  'body',
  '*.body',
  'items',
  '*.items',
  'list',
  '*.list',
  'lists',
  '*.lists',
  'birthday',
  '*.birthday',
  // widget board: notes and moods are private content
  'note',
  '*.note',
  'mood',
  '*.mood',
  'board',
  '*.board',
  // SOS messages and weather city are private
  'sos',
  '*.sos',
  'sos.message',
  '*.sos.message',
  'city',
  '*.city',
  // calendar entries and wake-together alarms: notes and labels are private content (titles are
  // covered above)
  'notes',
  '*.notes',
  'entry',
  '*.entry',
  'label',
  '*.label',
  // celebrations (wedding websites): stories, descriptions, venues, names and schedules are private
  // until published and hold guest-facing personal details (titles are covered above)
  'story',
  '*.story',
  'description',
  '*.description',
  'venue',
  '*.venue',
  'partnerNames',
  '*.partnerNames',
  'presence',
  '*.presence',
  'schedule',
  '*.schedule',
  'dressCode',
  '*.dressCode',
  'templateSettings',
  '*.templateSettings',
  'celebration',
  '*.celebration',
  // guests (stage 3): contact details and households are personal data (DPDP); names via 'guest'
  'guest',
  '*.guest',
  'guests',
  '*.guests',
  'phone',
  '*.phone',
  'household',
  '*.household',
  // live location: coordinates must never reach logs
  'fix',
  '*.fix',
  'location',
  '*.location',
  'lat',
  '*.lat',
  'lng',
  '*.lng',
];

export function loggerOptions(level: string, pretty: boolean): LoggerOptions {
  const opts: LoggerOptions = {
    level,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    serializers: {
      req(req: { method?: string; url?: string; id?: unknown; ip?: string }) {
        // Strip query strings: signed URLs and invitation codes must never reach logs.
        // Personal invitation links carry their token in the path: keep it out too.
        const url =
          typeof req.url === 'string'
            ? req.url.split('?')[0]?.replace(/\/public\/i\/[^/]+/, '/public/i/[redacted]')
            : undefined;
        return { method: req.method, url, id: req.id, ip: req.ip };
      },
      res(res: { statusCode?: number }) {
        return { statusCode: res.statusCode };
      },
    },
  };
  if (pretty) {
    opts.transport = { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:standard' } };
  }
  return opts;
}

export function createLogger(level: string, pretty: boolean): Logger {
  return pino(loggerOptions(level, pretty));
}

export type { Logger };
