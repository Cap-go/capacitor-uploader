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

type Scenario = {
  name: string;
  headers?: Record<string, string>;
  crossOriginBase?: boolean;
  // Whether the browser sends a preflight. Servers of simple requests answer OPTIONS with 405.
  preflight: boolean;
};
type UploadResult = { events: { name: string; payload: { percent?: number; statusCode?: number } }[] };

const scenarios: Scenario[] = [
  { name: 'relative URL with a cross-origin <base href>', crossOriginBase: true, preflight: false },
  { name: 'no headers', preflight: false },
  { name: 'Content-Length', headers: { 'Content-Length': '5' }, preflight: false },
  { name: 'Origin', headers: { Origin: 'https://example.com' }, preflight: false },
  { name: 'User-Agent', headers: { 'User-Agent': 'test' }, preflight: false },
  { name: 'DPR', headers: { DPR: '2' }, preflight: false },
  { name: 'X-HTTP-Method-Override: TRACE', headers: { 'X-HTTP-Method-Override': 'TRACE' }, preflight: false },
  { name: '128-byte Accept', headers: { Accept: 'a'.repeat(128) }, preflight: false },
  { name: '128-character non-ASCII Accept', headers: { Accept: '\u00e9'.repeat(128) }, preflight: false },
  { name: 'single Range', headers: { Range: 'bytes=0-499' }, preflight: false },
  { name: '129-byte Accept', headers: { Accept: 'a'.repeat(129) }, preflight: true },
  { name: 'Accept-Language: en_US', headers: { 'Accept-Language': 'en_US' }, preflight: true },
  { name: 'quoted charset', headers: { 'Content-Type': 'text/plain; charset="utf-8"' }, preflight: true },
  { name: 'multiple ranges', headers: { Range: 'bytes=0-10, 20-30' }, preflight: true },
  { name: 'Range after a no-break space', headers: { Range: '\u00a0bytes=0-499' }, preflight: true },
];

describe.skipIf(!chromePath && !process.env.CI)('CORS behaviour in headless Chromium', () => {
  const requests: string[][] = scenarios.map(() => []);
  const results: UploadResult[] = [];
  const cleanups: (() => unknown)[] = [];

  beforeAll(async () => {
    if (!chromePath) throw new Error('Chromium not found: set CHROME_BIN');

    const build = await Bun.build({ entrypoints: [entrypoint], target: 'browser', format: 'esm' });
    const bundle = await build.outputs[0].text();

    const api = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        const index = Number(new URL(request.url).pathname.slice(1));
        requests[index]?.push(request.method);
        const headers = {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': request.headers.get('Access-Control-Request-Headers') ?? '',
        };
        if (request.method === 'OPTIONS') {
          return new Response(null, { status: scenarios[index]?.preflight ? 204 : 405, headers });
        }
        await request.arrayBuffer();
        return new Response('ok', { headers });
      },
    });
    cleanups.push(() => api.stop(true));

    let finishRun: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => (finishRun = resolve));
    const page = (index: number) => `<!doctype html><meta charset="utf-8">
      ${scenarios[index].crossOriginBase ? `<base href="${api.url}">` : ''}
      <script type="module">
        import { UploaderWeb } from '${app.url}bundle.js';
        const uploader = new UploaderWeb();
        const events = [];
        await uploader.addListener('events', async (event) => {
          events.push(event);
          if (event.name === 'uploading') return;
          await fetch('${app.url}result', { method: 'POST', body: JSON.stringify({ events }) });
          location.href = '${app.url}${index + 1}';
        });
        await uploader.startUpload({
          filePath: '${app.url}file.bin',
          serverUrl: '${scenarios[index].crossOriginBase ? '/' : api.url}${index}',
          method: 'POST',
          uploadType: 'multipart',
          maxRetries: 1,
          headers: ${JSON.stringify(scenarios[index].headers ?? {})},
        });
      </script>`;
    const app = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname.slice(1);
        if (path === 'bundle.js') return new Response(bundle, { headers: { 'Content-Type': 'text/javascript' } });
        if (path === 'file.bin') return new Response(new Uint8Array(65536));
        if (path === 'result') {
          results.push((await request.json()) as UploadResult);
          if (results.length === scenarios.length) finishRun();
          return new Response('ok');
        }
        if (!/^\d+$/.test(path) || !scenarios[Number(path)]) return new Response(null, { status: 404 });
        return new Response(page(Number(path)), { headers: { 'Content-Type': 'text/html' } });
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
      chrome.kill();
      await chrome.exited;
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

  afterAll(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
  });

  scenarios.forEach(({ name, preflight }, index) => {
    it(`${name}: ${preflight ? 'preflight and progress' : 'no preflight, no progress'}`, () => {
      const { events } = results[index];
      const progress = events.filter((event) => event.name === 'uploading');

      expect(requests[index]).toEqual(preflight ? ['OPTIONS', 'POST'] : ['POST']);
      expect(events[events.length - 1]).toMatchObject({ name: 'completed', payload: { statusCode: 200 } });
      if (preflight) expect(progress[progress.length - 1]?.payload.percent).toBe(100);
      else expect(progress).toEqual([]);
    });
  });
});
