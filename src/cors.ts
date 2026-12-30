// Predicts whether the browser sends a CORS preflight for a cross-origin request, following the Fetch standard
// (https://fetch.spec.whatwg.org/#cors-safelisted-request-header). When browsers differ, the answer is "no preflight":
// a missed preflight only costs progress events, but a wrong "preflight" would break the upload.
// Known cases where a browser does send a preflight and the answer is still "no preflight":
// - User-Agent and valid client hints: Chromium sends none, browsers without these exceptions send one.
// - Range positions from 2^63-1 on: Chromium sends one, the standard has no such limit.

const SIMPLE_METHODS = ['GET', 'HEAD', 'POST'];
const SIMPLE_CONTENT_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'];

// Headers the browser controls: XMLHttpRequest silently drops them, so they never cause a preflight.
const FORBIDDEN_HEADERS = [
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
];
const FORBIDDEN_HEADER_PREFIXES = ['proxy-', 'sec-'];
const METHOD_OVERRIDE_HEADERS = ['x-http-method', 'x-http-method-override', 'x-method-override'];
const FORBIDDEN_METHODS = ['CONNECT', 'TRACE', 'TRACK'];

// Not in the standard's lists, but Chromium sends these client hints without a preflight when the value is valid. An
// invalid value causes a preflight, as any other header does.
const INTEGER_RE = /^\d+$/;
const DECIMAL_RE = /^\d+(\.\d+)?$/;
const CLIENT_HINT_VALUES = new Map<string, RegExp>([
  ['device-memory', DECIMAL_RE],
  ['downlink', DECIMAL_RE],
  ['dpr', DECIMAL_RE],
  ['ect', /^(slow-2g|2g|3g|4g)$/],
  ['rtt', INTEGER_RE],
  ['save-data', /^on$/i],
  ['viewport-width', INTEGER_RE],
  ['width', INTEGER_RE],
]);

// The standard also caps all safelisted values together at 1024 bytes. The five names it safelists cannot reach that
// cap, because duplicates are combined first and each value is limited to 128 bytes.
const MAX_SAFELISTED_VALUE_LENGTH = 128;
const LANGUAGE_VALUE_RE = /^[0-9A-Za-z *,\-.;=]*$/;
const SIMPLE_RANGE_RE = /^bytes=(\d+)-(\d*)$/;
const UNSAFE_CHARACTERS = '"():<>?@[\\]{}\x7f';

// Only HTTP whitespace: String.trim() also removes characters, such as U+00A0, that are sent as part of the value.
function trimHttpWhitespace(value: string): string {
  return value.replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, '');
}

function hasUnsafeByte(value: string): boolean {
  return Array.from(value).some(
    (char) => (char.charCodeAt(0) < 0x20 && char !== '\t') || UNSAFE_CHARACTERS.includes(char),
  );
}

function isDecimalLte(a: string, b: string): boolean {
  const normA = a.replace(/^0+/, '') || '0';
  const normB = b.replace(/^0+/, '') || '0';
  if (normA.length !== normB.length) return normA.length < normB.length;
  return normA <= normB;
}

function isIgnoredHeader(name: string, value: string): boolean {
  // User-Agent is not forbidden by the standard, but Chromium never sends a preflight for it, whatever the value.
  if (FORBIDDEN_HEADERS.includes(name) || name === 'user-agent') return true;
  if (FORBIDDEN_HEADER_PREFIXES.some((prefix) => name.startsWith(prefix))) return true;
  return (
    METHOD_OVERRIDE_HEADERS.includes(name) &&
    value.split(',').some((method) => FORBIDDEN_METHODS.includes(trimHttpWhitespace(method).toUpperCase()))
  );
}

function isSafelistedHeader(name: string, value: string): boolean {
  // Header values are byte strings, one byte per character, so the string length is the byte length.
  if (value.length > MAX_SAFELISTED_VALUE_LENGTH) return false;

  switch (name) {
    case 'accept':
      return !hasUnsafeByte(value);
    case 'accept-language':
    case 'content-language':
      return LANGUAGE_VALUE_RE.test(value);
    case 'content-type':
      return (
        !hasUnsafeByte(value) && SIMPLE_CONTENT_TYPES.includes(trimHttpWhitespace(value.split(';')[0]).toLowerCase())
      );
    case 'range': {
      const match = SIMPLE_RANGE_RE.exec(value);
      return match !== null && (match[2] === '' || isDecimalLte(match[1], match[2]));
    }
    default:
      return CLIENT_HINT_VALUES.get(name)?.test(value) ?? false;
  }
}

/** `bodyType` is the type of a `Blob` body, which the browser sends as `Content-Type` when the caller sets none. */
export function needsPreflight(method: string, headers: Record<string, string>, bodyType: string): boolean {
  if (!SIMPLE_METHODS.includes(method.toUpperCase())) return true;

  const sentHeaders = new Map<string, string>();
  for (const [key, rawValue] of Object.entries(headers)) {
    const name = key.toLowerCase();
    const value = trimHttpWhitespace(String(rawValue));
    if (isIgnoredHeader(name, value)) continue;
    const previous = sentHeaders.get(name);
    sentHeaders.set(name, previous === undefined ? value : `${previous}, ${value}`);
  }
  if (bodyType !== '' && !sentHeaders.has('content-type')) sentHeaders.set('content-type', bodyType);

  return Array.from(sentHeaders).some(([name, value]) => !isSafelistedHeader(name, value));
}
