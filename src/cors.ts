// Predicts whether the browser sends a CORS preflight for a cross-origin request, following the Fetch standard
// (https://fetch.spec.whatwg.org/#cors-safelisted-request-header). When in doubt, the answer is "no preflight".

const SIMPLE_METHODS = ['GET', 'HEAD', 'POST'];
const SIMPLE_CONTENT_TYPES = ['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'];

// Headers the browser controls: XMLHttpRequest silently drops them, so they never cause a preflight.
const FORBIDDEN_HEADERS = [
  'accept-charset',
  'accept-encoding',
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
  'permissions-policy',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'via',
];
const FORBIDDEN_HEADER_PREFIXES = ['access-control-request-', 'proxy-', 'sec-'];
const METHOD_OVERRIDE_HEADERS = ['x-http-method', 'x-http-method-override', 'x-method-override'];
const FORBIDDEN_METHODS = ['CONNECT', 'TRACE', 'TRACK'];

// Not in the standard's lists, but Chromium drops User-Agent and sends the client hints without a preflight.
const BROWSER_DEPENDENT_HEADERS = [
  'device-memory',
  'downlink',
  'dpr',
  'ect',
  'rtt',
  'save-data',
  'user-agent',
  'viewport-width',
  'width',
];

// The standard also caps all safelisted values together at 1024 bytes. That cap cannot be reached here: duplicates are
// combined first, so there are at most five values of 128 bytes.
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
  if (FORBIDDEN_HEADERS.includes(name) || BROWSER_DEPENDENT_HEADERS.includes(name)) return true;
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
      return false;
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
