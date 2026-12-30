import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Runs the web implementation in real headless Chromium against two origins. Set CHROME_BIN to run it locally; on CI a
// missing browser fails the test instead of skipping it.
const chromePath =
  process.env.CHROME_BIN ??
  ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((path) => existsSync(path));
const entrypoint = process.env.UPLOADER_ENTRYPOINT ?? join(import.meta.dir, '../src/web.ts');

// Each scenario sends the same request three times. An upload listener can itself force a preflight, so only the request
// without one shows whether the browser needs a preflight.
const variants = ['without listener', 'with listener', 'plugin'] as const;
type Variant = (typeof variants)[number];

type Scenario = {
  name: string;
  headers?: Record<string, string>;
  // Where the upload goes; a cross-origin URL by default.
  route?: 'cross-origin base' | 'same-origin' | 'sandbox' | 'redirect' | 'redirect-303';
  pluginMethod?: 'startUpload' | 'uploadMultipart';
  reportProgress?: boolean;
  maxRetries?: number;
  // Whether the browser sends a preflight without an upload listener. Servers of simple requests answer OPTIONS with 405.
  preflight: boolean;
  // Force the destination server to answer OPTIONS with 405 even when the request triggers a preflight.
  rejectOptions?: boolean;
  // Whether the plugin emits progress; the same as `preflight` by default.
  progress?: boolean;
  // Whether the plugin upload is expected to emit `failed` instead of `completed`.
  expectFailed?: boolean;
  // Expected number of plugin attempts when `expectFailed` is true; defaults to 1.
  expectedAttempts?: number;
};
type UploadResult = { events: { name: string; payload: { percent?: number; statusCode?: number } }[] };

const headerScenarios = (name: string, values: string[], preflight: boolean): Scenario[] =>
  values.map((value) => ({ name: `${name}: ${value || '(empty)'}`, headers: { [name]: value }, preflight }));

const scenarios: Scenario[] = [
  { name: 'same-origin URL', route: 'same-origin', preflight: false, progress: true },
  { name: 'relative URL with a cross-origin <base href>', route: 'cross-origin base', preflight: false },
  { name: 'relative URL in a sandboxed document', route: 'sandbox', preflight: false },
  {
    name: 'same-origin 307 to another origin with reportProgress: false',
    route: 'redirect',
    reportProgress: false,
    preflight: false,
  },
  {
    name: 'same-origin 303 to cross-origin GET-only target with reportProgress: false',
    route: 'redirect-303',
    reportProgress: false,
    preflight: false,
  },
  {
    name: 'same-origin 303 to cross-origin GET-only target with default reportProgress and maxRetries: 0',
    route: 'redirect-303',
    maxRetries: 0,
    preflight: false,
    progress: false,
    expectFailed: true,
  },
  {
    name: 'uploadMultipart same-origin 303 to cross-origin GET-only target with reportProgress: false',
    route: 'redirect-303',
    pluginMethod: 'uploadMultipart',
    reportProgress: false,
    preflight: false,
  },
  {
    name: 'uploadMultipart same-origin 303 with custom header and reportProgress: false',
    route: 'redirect-303',
    pluginMethod: 'uploadMultipart',
    headers: { 'X-Upload-ID': '42' },
    reportProgress: false,
    preflight: true,
    rejectOptions: true,
    progress: false,
    expectFailed: true,
    expectedAttempts: 4,
  },
  {
    name: 'startUpload same-origin 303 with custom header, reportProgress: false, and maxRetries: 0',
    route: 'redirect-303',
    headers: { 'X-Upload-ID': '42' },
    reportProgress: false,
    maxRetries: 0,
    preflight: true,
    rejectOptions: true,
    progress: false,
    expectFailed: true,
    expectedAttempts: 1,
  },
  { name: 'no headers', preflight: false },
  { name: 'Content-Length', headers: { 'Content-Length': '5' }, preflight: false },
  { name: 'Origin', headers: { Origin: 'https://example.com' }, preflight: false },
  { name: 'X-HTTP-Method-Override: TRACE', headers: { 'X-HTTP-Method-Override': 'TRACE' }, preflight: false },
  { name: '128-byte Accept', headers: { Accept: 'a'.repeat(128) }, preflight: false },
  { name: '128-character non-ASCII Accept', headers: { Accept: '\u00e9'.repeat(128) }, preflight: false },
  { name: 'single Range', headers: { Range: 'bytes=0-499' }, preflight: false },
  { name: '129-byte Accept', headers: { Accept: 'a'.repeat(129) }, preflight: true },
  { name: 'Accept-Language: en_US', headers: { 'Accept-Language': 'en_US' }, preflight: true },
  {
    name: 'Content-Type with a quoted charset',
    headers: { 'Content-Type': 'text/plain; charset="utf-8"' },
    preflight: true,
  },
  { name: 'multi-range Range', headers: { Range: 'bytes=0-1,3-4' }, preflight: true },
  { name: 'Range after U+00A0', headers: { Range: '\u00a0bytes=0-499' }, preflight: true },

  ...headerScenarios('Access-Control-Request-Headers', ['nonsense'], false),
  ...headerScenarios('Access-Control-Request-Method', ['nonsense'], false),
  ...headerScenarios('Access-Control-Request-Foo', ['nonsense'], true),
  ...headerScenarios('Permissions-Policy', ['nonsense'], true),

  ...headerScenarios('User-Agent', ['test', '(){}"'], false),
  ...headerScenarios('Device-Memory', ['4', '0.5'], false),
  ...headerScenarios('Device-Memory', ['', '.5', 'nonsense'], true),
  ...headerScenarios('Downlink', ['10', '1.5'], false),
  ...headerScenarios('Downlink', ['', '1.', 'nonsense'], true),
  ...headerScenarios('DPR', ['2', '1.5'], false),
  ...headerScenarios('DPR', ['', '1e1', '-1', 'nonsense'], true),
  ...headerScenarios('ECT', ['slow-2g', '2g', '3g', '4g'], false),
  ...headerScenarios('ECT', ['', '4G', 'nonsense'], true),
  ...headerScenarios('RTT', ['100', '007'], false),
  ...headerScenarios('RTT', ['', '1.5', 'nonsense'], true),
  ...headerScenarios('Save-Data', ['on', 'On'], false),
  ...headerScenarios('Save-Data', ['', 'off', 'nonsense'], true),
  ...headerScenarios('Viewport-Width', ['100'], false),
  ...headerScenarios('Viewport-Width', ['', '1.5', 'nonsense'], true),
  ...headerScenarios('Width', ['100'], false),
  ...headerScenarios('Width', ['', '1.5', 'nonsense'], true),

  // Chromium limits Range positions to less than 2^63-1. The standard does not, so the plugin reports no progress.
  ...headerScenarios('Range', ['bytes=0-9223372036854775806'], false),
  ...headerScenarios('Range', ['bytes=0-9223372036854775807', 'bytes=0-922337203685477580812'], true).map(
    (scenario) => ({ ...scenario, progress: false }),
  ),
];

/** Runs every cleanup, last added first, even when one fails, and then reports the failures. */
async function runCleanups(cleanups: (() => unknown)[]): Promise<void> {
  const errors: unknown[] = [];
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      await cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) throw new AggregateError(errors, 'Cleanup failed');
}

it('runs the remaining cleanups when one fails', async () => {
  const calls: string[] = [];
  const failing = () => {
    throw new Error('failed');
  };
  const run = runCleanups([
    () => calls.push('first'),
    failing,
    () => Promise.reject(new Error()),
    () => calls.push('last'),
  ]);

  expect(await run.catch((error: AggregateError) => error.errors.length)).toBe(2);
  expect(calls).toEqual(['last', 'first']);
});

describe.skipIf(!chromePath && !process.env.CI)('CORS behaviour in headless Chromium', () => {
  // Methods that reached the upload endpoint. For a redirect, that is the destination.
  const requests = scenarios.map(
    (): Record<Variant, string[]> => ({
      'without listener': [],
      'with listener': [],
      plugin: [],
    }),
  );
  // Methods that reached the same-origin redirect endpoint before redirecting.
  const sourceRequests = scenarios.map(
    (): Record<Variant, string[]> => ({
      'without listener': [],
      'with listener': [],
      plugin: [],
    }),
  );
  const results: UploadResult[] = [];
  const cleanups: (() => unknown)[] = [];

  beforeAll(async () => {
    if (!chromePath) throw new Error('Chromium not found: set CHROME_BIN');

    const build = await Bun.build({ entrypoints: [entrypoint], target: 'browser', format: 'esm' });
    const bundle = await build.outputs[0].text();
    const allowOrigin = { 'Access-Control-Allow-Origin': '*' };

    // Handles /upload/<scenario>/<variant>.
    const upload = async (request: Request): Promise<Response> => {
      const [, , index, variant] = new URL(request.url).pathname.split('/');
      const scenario = scenarios[Number(index)];
      requests[Number(index)][variants[Number(variant)]].push(request.method);
      const headers = {
        ...allowOrigin,
        'Access-Control-Allow-Headers': request.headers.get('Access-Control-Request-Headers') ?? '',
      };
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: scenario.preflight && !scenario.rejectOptions ? 204 : 405, headers });
      }
      if (scenario.route === 'redirect-303' && request.method !== 'GET') {
        return new Response(null, { status: 405, headers });
      }
      await request.arrayBuffer();
      return new Response('ok', { headers });
    };

    const api = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: upload });
    cleanups.push(() => api.stop(true));

    let finishRun: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => (finishRun = resolve));
    const page = (index: number) => {
      const { route, pluginMethod = 'startUpload', headers = {}, reportProgress, maxRetries = 1 } = scenarios[index];
      const urlPrefix = {
        'cross-origin': `${api.url}upload/`,
        'cross-origin base': '/upload/',
        'same-origin': '/upload/',
        sandbox: '/upload/',
        redirect: '/redirect/',
        'redirect-303': '/redirect-303/',
      }[route ?? 'cross-origin'];
      const uploadCall =
        pluginMethod === 'uploadMultipart'
          ? `uploader.uploadMultipart({
              url: url + 2,
              filePath: '${app.url}file.bin',
              fieldName: 'file',
              headers,
              reportProgress: ${reportProgress},
            })`
          : `uploader.startUpload({
              filePath: '${app.url}file.bin',
              serverUrl: url + 2,
              method: 'POST',
              uploadType: 'multipart',
              maxRetries: ${maxRetries},
              headers,
              reportProgress: ${reportProgress},
            })`;
      return `<!doctype html><meta charset="utf-8">
      ${route === 'cross-origin base' ? `<base href="${api.url}">` : ''}
      <script type="module">
        import { UploaderWeb } from '${app.url}bundle.js';
        const url = '${urlPrefix}${index}/';
        const headers = ${JSON.stringify(headers)};
        const send = (variant, listen) => new Promise((resolve) => {
          const xhr = new XMLHttpRequest();
          if (listen) xhr.upload.onprogress = () => {};
          xhr.onloadend = resolve;
          xhr.open('POST', url + variant);
          for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
          const body = new FormData();
          body.append('file', new Blob(['test']));
          xhr.send(body);
        });
        await Promise.all([send(0, false), send(1, true)]);

        const uploader = new UploaderWeb();
        const events = [];
        await uploader.addListener('events', async (event) => {
          events.push(event);
          if (event.name === 'uploading') return;
          await fetch('${app.url}result', { method: 'POST', body: JSON.stringify({ events }) });
          location.href = '${app.url}${index + 1}';
        });
        await ${uploadCall};
      </script>`;
    };
    const app = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname.slice(1);
        // The sandboxed page has an opaque origin, so it needs CORS headers even here.
        if (path === 'bundle.js') {
          return new Response(bundle, { headers: { ...allowOrigin, 'Content-Type': 'text/javascript' } });
        }
        if (path === 'file.bin') return new Response(new Uint8Array(65536), { headers: allowOrigin });
        if (path === 'result') {
          results.push((await request.json()) as UploadResult);
          if (results.length === scenarios.length) finishRun();
          return new Response('ok', { headers: allowOrigin });
        }
        if (path.startsWith('upload/')) return upload(request);
        if (path.startsWith('redirect/') || path.startsWith('redirect-303/')) {
          const [prefix, index, variant] = path.split('/');
          sourceRequests[Number(index)][variants[Number(variant)]].push(request.method);
          await request.arrayBuffer();
          const status = prefix === 'redirect-303' ? 303 : 307;
          return Response.redirect(`${api.url}upload/${index}/${variant}`, status);
        }
        const scenario = /^\d+$/.test(path) ? scenarios[Number(path)] : undefined;
        if (!scenario) return new Response(null, { status: 404 });
        return new Response(page(Number(path)), {
          headers: {
            'Content-Type': 'text/html',
            ...(scenario.route === 'sandbox' ? { 'Content-Security-Policy': 'sandbox allow-scripts' } : {}),
          },
        });
      },
    });
    cleanups.push(() => app.stop(true));

    const profile = mkdtempSync(join(tmpdir(), 'uploader-chromium-'));
    cleanups.push(() => rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
    const chrome = Bun.spawn(
      [
        chromePath,
        '--headless',
        '--no-sandbox',
        '--no-first-run',
        '--remote-debugging-port=0',
        `--user-data-dir=${profile}`,
        `${app.url}0`,
      ],
      { stdout: 'ignore', stderr: 'ignore' },
    );
    cleanups.push(async () => {
      const forceKill = setTimeout(() => chrome.kill('SIGKILL'), 5_000);
      try {
        chrome.kill();
        await chrome.exited;
      } finally {
        clearTimeout(forceKill);
      }
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Chromium finished ${results.length}/${scenarios.length} scenarios`)),
        60_000,
      );
    });
    await Promise.race([finished, timeout]).finally(() => clearTimeout(timer));
  }, 70_000);

  afterAll(() => runCleanups(cleanups), 20_000);

  scenarios.forEach(
    (
      {
        name,
        route,
        reportProgress,
        preflight,
        rejectOptions = false,
        progress = preflight,
        expectFailed = false,
        expectedAttempts = 1,
      },
      index,
    ) => {
      const label = expectFailed
        ? `${name}: fails after ${expectedAttempts} ${expectedAttempts === 1 ? 'attempt' : 'attempts'}`
        : `${name}: ${preflight ? 'preflight' : 'no preflight'}, ${progress ? 'progress' : 'no progress'}`;
      it(label, () => {
        const { events } = results[index];
        const uploading = events.filter((event) => event.name === 'uploading');
        const finalMethod = route === 'redirect-303' ? 'GET' : 'POST';
        const expected = preflight ? (rejectOptions ? ['OPTIONS'] : ['OPTIONS', finalMethod]) : [finalMethod];

        if (expectFailed) {
          expect(requests[index]).toEqual({
            'without listener': expected,
            'with listener': ['OPTIONS'],
            plugin: Array(expectedAttempts).fill('OPTIONS'),
          });
          expect(sourceRequests[index].plugin).toEqual(Array(expectedAttempts).fill('POST'));
          expect(events[events.length - 1]).toMatchObject({ name: 'failed' });
          if (reportProgress === false) expect(uploading).toEqual([]);
          return;
        }

        expect(requests[index]).toEqual({
          'without listener': expected,
          // The listener forces a preflight on any cross-origin request; a 405 answer then blocks the request.
          'with listener': preflight || route === 'same-origin' ? expected : ['OPTIONS'],
          plugin: expected,
        });
        if (route === 'redirect' || route === 'redirect-303') {
          expect(sourceRequests[index].plugin).toEqual(['POST']);
        }
        expect(events[events.length - 1]).toMatchObject({ name: 'completed', payload: { statusCode: 200 } });
        if (progress) expect(uploading[uploading.length - 1]?.payload.percent).toBe(100);
        else expect(uploading).toEqual([]);
      });
    },
  );
});
