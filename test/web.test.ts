import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

import type { UploadEvent } from '../src/definitions';
import { UploaderWeb } from '../src/web';

type ProgressEventLike = {
  lengthComputable: boolean;
  loaded: number;
  total: number;
};

class MockXMLHttpRequest {
  static readonly UNSENT = 0;
  static readonly OPENED = 1;
  static readonly HEADERS_RECEIVED = 2;
  static readonly LOADING = 3;
  static readonly DONE = 4;
  static instances: MockXMLHttpRequest[] = [];

  readyState = MockXMLHttpRequest.UNSENT;
  status = 0;
  method = '';
  url = '';
  headers: Record<string, string> = {};
  body: unknown = undefined;
  aborted = false;
  callOrder: string[] = [];

  onreadystatechange: (() => void) | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  onloadend: (() => void) | null = null;

  private uploadProgressHandler: ((event: ProgressEventLike) => void) | null = null;
  upload: { onprogress: ((event: ProgressEventLike) => void) | null };

  static onSetRequestHeader: ((xhr: MockXMLHttpRequest, key: string, value: string) => void) | null = null;

  constructor() {
    const self = this;
    this.upload = {
      get onprogress() {
        return self.uploadProgressHandler;
      },
      set onprogress(handler: ((event: ProgressEventLike) => void) | null) {
        self.callOrder.push('upload.onprogress');
        self.uploadProgressHandler = handler;
      },
    };
    MockXMLHttpRequest.instances.push(this);
  }

  get hasProgressListener(): boolean {
    return this.uploadProgressHandler !== null;
  }

  open(method: string, url: string): void {
    this.callOrder.push('open');
    this.method = method;
    this.url = url;
    this.readyState = MockXMLHttpRequest.OPENED;
  }

  setRequestHeader(key: string, value: string): void {
    this.callOrder.push(`setRequestHeader:${key}`);
    if (MockXMLHttpRequest.onSetRequestHeader) {
      MockXMLHttpRequest.onSetRequestHeader(this, key, value);
    }
    this.headers[key] = value;
  }

  send(body: unknown): void {
    this.callOrder.push('send');
    this.body = body;
  }

  abort(): void {
    this.aborted = true;
    this.readyState = MockXMLHttpRequest.DONE;
    this.onabort?.();
    this.onloadend?.();
  }

  emitProgress(event: ProgressEventLike): void {
    this.uploadProgressHandler?.(event);
  }

  emitHeadersReceived(status: number): void {
    this.status = status;
    this.readyState = MockXMLHttpRequest.HEADERS_RECEIVED;
    this.onreadystatechange?.();
  }

  emitLoad(status: number): void {
    this.status = status;
    this.readyState = MockXMLHttpRequest.DONE;
    this.onload?.();
    this.onloadend?.();
  }

  emitError(): void {
    this.readyState = MockXMLHttpRequest.DONE;
    this.onerror?.();
    this.onloadend?.();
  }
}

async function flushMicrotasks(turns = 15): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

async function waitFor(condition: () => boolean, maxTurns = 50): Promise<void> {
  for (let i = 0; i < maxTurns; i++) {
    if (condition()) return;
    await Promise.resolve();
  }
  throw new Error('Timed out waiting for condition');
}

const BROWSER_GLOBALS = ['XMLHttpRequest', 'location', 'document', 'origin'] as const;

function browserGlobalDescriptors(): (PropertyDescriptor | undefined)[] {
  return BROWSER_GLOBALS.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
}

function browserGlobalPresence(): boolean[] {
  return BROWSER_GLOBALS.map((name) => name in globalThis);
}

/** Restores the saved descriptors and deletes the globals that did not exist, so `in` checks see no leftovers. */
function restoreBrowserGlobals(descriptors: (PropertyDescriptor | undefined)[]): void {
  BROWSER_GLOBALS.forEach((name, index) => {
    const descriptor = descriptors[index];
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  });
}

const descriptorsBeforeSuite = browserGlobalDescriptors();
const presenceBeforeSuite = browserGlobalPresence();

describe('UploaderWeb', () => {
  const originalFetch = globalThis.fetch;
  const originalSetTimeout = globalThis.setTimeout;
  const originalAddEventListener = AbortSignal.prototype.addEventListener;
  const originalRemoveEventListener = AbortSignal.prototype.removeEventListener;

  let activeAbortListeners = new Set<EventListenerOrEventListenerObject>();
  let mockFileType = 'application/octet-stream';
  let scheduledTimers: (() => void)[] = [];

  beforeEach(() => {
    MockXMLHttpRequest.instances = [];
    MockXMLHttpRequest.onSetRequestHeader = null;
    activeAbortListeners = new Set();
    mockFileType = 'application/octet-stream';
    scheduledTimers = [];

    Object.defineProperty(globalThis, 'XMLHttpRequest', {
      configurable: true,
      writable: true,
      value: MockXMLHttpRequest,
    });
    globalThis.fetch = (async () => ({
      blob: async () => new Blob([new Uint8Array(16)], { type: mockFileType }),
    })) as unknown as typeof fetch;
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      writable: true,
      value: {
        href: 'https://app.example.com/page',
        origin: 'https://app.example.com',
      },
    });
    globalThis.setTimeout = ((fn: () => void) => {
      scheduledTimers.push(fn);
      return 0 as unknown as ReturnType<typeof setTimeout>;
    }) as unknown as typeof setTimeout;

    AbortSignal.prototype.addEventListener = function (type, listener, options) {
      if (type === 'abort' && listener) activeAbortListeners.add(listener);
      return originalAddEventListener.call(this, type, listener, options);
    };
    AbortSignal.prototype.removeEventListener = function (type, listener, options) {
      if (type === 'abort' && listener) activeAbortListeners.delete(listener);
      return originalRemoveEventListener.call(this, type, listener, options);
    };
  });

  afterEach(() => {
    restoreBrowserGlobals(descriptorsBeforeSuite);
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
    AbortSignal.prototype.addEventListener = originalAddEventListener;
    AbortSignal.prototype.removeEventListener = originalRemoveEventListener;
  });

  it('registers upload.onprogress before open() and emits valid progress events', async () => {
    const uploader = new UploaderWeb();
    const events: UploadEvent[] = [];
    await uploader.addListener('events', (event) => events.push(event));

    const { id } = await uploader.startUpload({
      filePath: 'https://app.example.com/file.bin',
      serverUrl: 'https://app.example.com/upload',
      headers: {},
      method: 'PUT',
    });

    await waitFor(() => MockXMLHttpRequest.instances.length === 1);
    const xhr = MockXMLHttpRequest.instances[0];

    expect(xhr.hasProgressListener).toBe(true);
    expect(xhr.callOrder.indexOf('upload.onprogress')).toBeGreaterThanOrEqual(0);
    expect(xhr.callOrder.indexOf('upload.onprogress')).toBeLessThan(xhr.callOrder.indexOf('open'));

    xhr.emitProgress({ lengthComputable: false, loaded: 50, total: 100 });
    xhr.emitProgress({ lengthComputable: true, loaded: 0, total: 0 });
    xhr.emitProgress({ lengthComputable: true, loaded: 25, total: 100 });
    xhr.emitProgress({ lengthComputable: true, loaded: 75, total: 100 });
    xhr.emitProgress({ lengthComputable: true, loaded: 100, total: 100 });
    xhr.emitLoad(200);
    await flushMicrotasks();

    expect(events).toEqual([
      { name: 'uploading', id, payload: { percent: 25 } },
      { name: 'uploading', id, payload: { percent: 75 } },
      { name: 'uploading', id, payload: { percent: 100 } },
      { name: 'completed', id, payload: { statusCode: 200 } },
    ]);
    expect(activeAbortListeners.size).toBe(0);
  });

  it('resolves at HEADERS_RECEIVED and does not retry when body fails later', async () => {
    const uploader = new UploaderWeb();
    const events: UploadEvent[] = [];
    await uploader.addListener('events', (event) => events.push(event));

    const { id } = await uploader.startUpload({
      filePath: 'https://app.example.com/file.bin',
      serverUrl: 'https://app.example.com/upload',
      headers: {},
      method: 'POST',
      maxRetries: 2,
    });

    await waitFor(() => MockXMLHttpRequest.instances.length === 1);
    const xhr = MockXMLHttpRequest.instances[0];

    xhr.emitHeadersReceived(0);
    await flushMicrotasks();
    expect(events).toEqual([]);

    xhr.emitHeadersReceived(201);
    xhr.emitProgress({ lengthComputable: true, loaded: 100, total: 100 });
    xhr.emitError();
    await flushMicrotasks();

    expect(MockXMLHttpRequest.instances.length).toBe(1);
    expect(scheduledTimers.length).toBe(0);
    expect(events).toEqual([{ name: 'completed', id, payload: { statusCode: 201 } }]);
    expect(activeAbortListeners.size).toBe(0);
  });

  it('falls back to onload when HEADERS_RECEIVED is not emitted', async () => {
    const uploader = new UploaderWeb();
    const events: UploadEvent[] = [];
    await uploader.addListener('events', (event) => events.push(event));

    for (const status of [200, 201, 204, 299]) {
      MockXMLHttpRequest.instances = [];
      events.length = 0;

      const { id } = await uploader.startUpload({
        filePath: 'https://app.example.com/file.bin',
        serverUrl: 'https://app.example.com/upload',
        headers: {},
        method: 'POST',
      });

      await waitFor(() => MockXMLHttpRequest.instances.length === 1);
      MockXMLHttpRequest.instances[0].emitLoad(status);
      await flushMicrotasks();

      expect(events).toEqual([{ name: 'completed', id, payload: { statusCode: status } }]);
    }
  });

  it('aborts active upload, emits cancelled, and cleans up listeners', async () => {
    const uploader = new UploaderWeb();
    const events: { name: string; id: string; payload: Record<string, unknown> }[] = [];
    await uploader.addListener('events', (event) =>
      events.push(event as { name: string; id: string; payload: Record<string, unknown> }),
    );

    const { id } = await uploader.startUpload({
      filePath: 'https://app.example.com/file.bin',
      serverUrl: 'https://app.example.com/upload',
      headers: {},
      method: 'PUT',
      maxRetries: 3,
    });

    await waitFor(() => MockXMLHttpRequest.instances.length === 1);
    const xhr = MockXMLHttpRequest.instances[0];
    expect(activeAbortListeners.size).toBe(1);

    await uploader.removeUpload({ id });
    await flushMicrotasks();

    expect(xhr.aborted).toBe(true);
    expect(scheduledTimers.length).toBe(0);
    expect(activeAbortListeners.size).toBe(0);
    expect(events).toEqual([{ name: 'cancelled', id, payload: {} }]);
  });

  it('rejects immediately without opening XHR when signal is already aborted', async () => {
    const uploader = new UploaderWeb();
    const controller = new AbortController();
    controller.abort();

    const send = (
      uploader as unknown as {
        send: (
          id: string,
          method: string,
          url: string,
          headers: Record<string, string>,
          body: XMLHttpRequestBodyInit,
          signal: AbortSignal,
        ) => Promise<number>;
      }
    ).send.bind(uploader);

    let thrown: unknown;
    try {
      await send('id-1', 'POST', 'https://app.example.com/upload', {}, new Blob(['x']), controller.signal);
    } catch (error) {
      thrown = error;
    }

    expect((thrown as Error).name).toBe('AbortError');
    expect(MockXMLHttpRequest.instances.length).toBe(0);
    expect(activeAbortListeners.size).toBe(0);
  });

  it('cleans up abort listener if setRequestHeader throws synchronously', async () => {
    const uploader = new UploaderWeb();
    const events: UploadEvent[] = [];
    await uploader.addListener('events', (event) => events.push(event));

    MockXMLHttpRequest.onSetRequestHeader = () => {
      throw new TypeError('Invalid header value');
    };

    const { id } = await uploader.startUpload({
      filePath: 'https://app.example.com/file.bin',
      serverUrl: 'https://app.example.com/upload',
      headers: { 'X-Bad': 'bad\nvalue' },
      method: 'PUT',
      maxRetries: 1,
    });

    await waitFor(() => MockXMLHttpRequest.instances.length === 1);
    await flushMicrotasks();
    expect(activeAbortListeners.size).toBe(0);
    expect(scheduledTimers.length).toBe(1);

    scheduledTimers.shift()?.();
    await waitFor(() => MockXMLHttpRequest.instances.length === 2);
    await flushMicrotasks();
    expect(activeAbortListeners.size).toBe(0);
    expect(events).toEqual([{ name: 'failed', id, payload: { error: 'Invalid header value' } }]);
  });

  it('retries on network error and removes abort listener after each attempt', async () => {
    const uploader = new UploaderWeb();
    const events: UploadEvent[] = [];
    await uploader.addListener('events', (event) => events.push(event));

    const { id } = await uploader.startUpload({
      filePath: 'https://app.example.com/file.bin',
      serverUrl: 'https://app.example.com/upload',
      headers: {},
      method: 'PUT',
      maxRetries: 2,
    });

    for (let attempt = 1; attempt <= 3; attempt++) {
      await waitFor(() => MockXMLHttpRequest.instances.length === attempt);
      expect(activeAbortListeners.size).toBe(1);
      MockXMLHttpRequest.instances[attempt - 1].emitError();
      await flushMicrotasks();
      expect(activeAbortListeners.size).toBe(0);
      if (attempt < 3) {
        expect(scheduledTimers.length).toBe(1);
        scheduledTimers.shift()?.();
      }
    }

    expect(events).toEqual([{ name: 'failed', id, payload: { error: 'Network request failed' } }]);
  });

  it('retries and fails on non-2xx HTTP statuses', async () => {
    for (const status of [199, 300, 400, 500]) {
      MockXMLHttpRequest.instances = [];
      scheduledTimers = [];

      const uploader = new UploaderWeb();
      const events: UploadEvent[] = [];
      await uploader.addListener('events', (event) => events.push(event));

      const { id } = await uploader.startUpload({
        filePath: 'https://app.example.com/file.bin',
        serverUrl: 'https://app.example.com/upload',
        headers: {},
        method: 'POST',
        maxRetries: 1,
      });

      await waitFor(() => MockXMLHttpRequest.instances.length === 1);
      MockXMLHttpRequest.instances[0].emitLoad(status);
      await flushMicrotasks();
      expect(activeAbortListeners.size).toBe(0);

      scheduledTimers.shift()?.();
      await waitFor(() => MockXMLHttpRequest.instances.length === 2);
      MockXMLHttpRequest.instances[1].emitLoad(status);
      await flushMicrotasks();
      expect(activeAbortListeners.size).toBe(0);

      expect(events).toEqual([{ name: 'failed', id, payload: { error: `HTTP error! status: ${status}` } }]);
    }
  });

  it('performs 1 attempt with no retries when maxRetries is 0', async () => {
    const uploader = new UploaderWeb();
    const events: UploadEvent[] = [];
    await uploader.addListener('events', (event) => events.push(event));

    const { id } = await uploader.startUpload({
      filePath: 'https://app.example.com/file.bin',
      serverUrl: 'https://app.example.com/upload',
      headers: {},
      method: 'POST',
      maxRetries: 0,
    });

    await waitFor(() => MockXMLHttpRequest.instances.length === 1);
    expect(activeAbortListeners.size).toBe(1);
    MockXMLHttpRequest.instances[0].emitError();
    await flushMicrotasks();

    expect(MockXMLHttpRequest.instances.length).toBe(1);
    expect(scheduledTimers.length).toBe(0);
    expect(activeAbortListeners.size).toBe(0);
    expect(events).toEqual([{ name: 'failed', id, payload: { error: 'Network request failed' } }]);
  });

  it('defaults to 3 retries (4 total attempts) when maxRetries is undefined', async () => {
    const uploader = new UploaderWeb();
    const events: UploadEvent[] = [];
    await uploader.addListener('events', (event) => events.push(event));

    const { id } = await uploader.startUpload({
      filePath: 'https://app.example.com/file.bin',
      serverUrl: 'https://app.example.com/upload',
      headers: {},
      method: 'POST',
      maxRetries: undefined,
    });

    for (let attempt = 1; attempt <= 4; attempt++) {
      await waitFor(() => MockXMLHttpRequest.instances.length === attempt);
      expect(activeAbortListeners.size).toBe(1);
      MockXMLHttpRequest.instances[attempt - 1].emitError();
      await flushMicrotasks();
      expect(activeAbortListeners.size).toBe(0);
      if (attempt < 4) {
        expect(events).toEqual([]);
        expect(scheduledTimers.length).toBe(1);
        scheduledTimers.shift()?.();
      } else {
        expect(scheduledTimers.length).toBe(0);
      }
    }

    expect(MockXMLHttpRequest.instances.length).toBe(4);
    expect(events).toEqual([{ name: 'failed', id, payload: { error: 'Network request failed' } }]);
  });

  it.each([
    { label: 'multipart POST with maxRetries: 0', method: 'POST' as const, maxRetries: 0 },
    { label: 'multipart POST with default retries', method: 'POST' as const, maxRetries: undefined },
    { label: 'binary PUT with maxRetries: 0', method: 'PUT' as const, maxRetries: 0 },
    { label: 'binary PUT with default retries', method: 'PUT' as const, maxRetries: undefined },
  ])('emits only cancelled when file decoding fails after removeUpload ($label)', async ({ method, maxRetries }) => {
    let rejectBlob: ((error: unknown) => void) | undefined;
    let blobRequested = false;
    globalThis.fetch = (async () => ({
      blob: () => {
        blobRequested = true;
        return new Promise<Blob>((_resolve, reject) => {
          rejectBlob = reject;
        });
      },
    })) as unknown as typeof fetch;

    const uploader = new UploaderWeb();
    const events: { name: string; id: string; payload: Record<string, unknown> }[] = [];
    await uploader.addListener('events', (event) =>
      events.push(event as { name: string; id: string; payload: Record<string, unknown> }),
    );

    const { id } = await uploader.startUpload({
      filePath: 'https://app.example.com/file.bin',
      serverUrl: 'https://app.example.com/upload',
      headers: {},
      method,
      maxRetries,
    });

    await waitFor(() => blobRequested);
    await uploader.removeUpload({ id });
    rejectBlob?.(new Error('Decode failed'));
    await flushMicrotasks();

    expect(MockXMLHttpRequest.instances.length).toBe(0);
    expect(scheduledTimers.length).toBe(0);
    expect(activeAbortListeners.size).toBe(0);
    expect(events).toEqual([{ name: 'cancelled', id, payload: {} }]);
  });

  it.each([
    { label: 'maxRetries: 0', maxRetries: 0 },
    { label: 'default retries', maxRetries: undefined },
  ])('emits only cancelled when getFileFromPath rejects after removeUpload ($label)', async ({ maxRetries }) => {
    let rejectRead: ((error: unknown) => void) | undefined;
    let readRequested = false;
    const uploader = new UploaderWeb();
    (uploader as unknown as { getFileFromPath: () => Promise<File | null> }).getFileFromPath = () => {
      readRequested = true;
      return new Promise<File | null>((_resolve, reject) => {
        rejectRead = reject;
      });
    };

    const events: { name: string; id: string; payload: Record<string, unknown> }[] = [];
    await uploader.addListener('events', (event) =>
      events.push(event as { name: string; id: string; payload: Record<string, unknown> }),
    );

    const { id } = await uploader.startUpload({
      filePath: 'https://app.example.com/file.bin',
      serverUrl: 'https://app.example.com/upload',
      headers: {},
      method: 'POST',
      maxRetries,
    });

    await waitFor(() => readRequested);
    await uploader.removeUpload({ id });
    rejectRead?.(new Error('Read failed'));
    await flushMicrotasks();

    expect(MockXMLHttpRequest.instances.length).toBe(0);
    expect(scheduledTimers.length).toBe(0);
    expect(activeAbortListeners.size).toBe(0);
    expect(events).toEqual([{ name: 'cancelled', id, payload: {} }]);
  });

  it('does not start upload when file read resolves after removeUpload', async () => {
    let resolveBlob: ((blob: Blob) => void) | undefined;
    let blobRequested = false;
    globalThis.fetch = (async () => ({
      blob: () => {
        blobRequested = true;
        return new Promise<Blob>((resolve) => {
          resolveBlob = resolve;
        });
      },
    })) as unknown as typeof fetch;

    const uploader = new UploaderWeb();
    const events: { name: string; id: string; payload: Record<string, unknown> }[] = [];
    await uploader.addListener('events', (event) =>
      events.push(event as { name: string; id: string; payload: Record<string, unknown> }),
    );

    const { id } = await uploader.startUpload({
      filePath: 'https://app.example.com/file.bin',
      serverUrl: 'https://app.example.com/upload',
      headers: {},
      method: 'POST',
    });

    await waitFor(() => blobRequested);
    await uploader.removeUpload({ id });
    resolveBlob?.(new Blob([new Uint8Array(16)], { type: mockFileType }));
    await flushMicrotasks();

    expect(MockXMLHttpRequest.instances.length).toBe(0);
    expect(scheduledTimers.length).toBe(0);
    expect(events).toEqual([{ name: 'cancelled', id, payload: {} }]);
  });

  describe('CORS preflight preservation (canReportProgress)', () => {
    const startAndGetXHR = async (options: {
      serverUrl: string;
      method?: 'POST' | 'PUT';
      uploadType?: 'binary' | 'multipart';
      headers?: Record<string, string>;
      fileType?: string;
    }): Promise<MockXMLHttpRequest> => {
      MockXMLHttpRequest.instances = [];
      mockFileType = options.fileType ?? 'application/octet-stream';
      const uploader = new UploaderWeb();
      await uploader.startUpload({
        filePath: 'https://app.example.com/file.bin',
        serverUrl: options.serverUrl,
        method: options.method ?? 'POST',
        uploadType: options.uploadType,
        headers: options.headers ?? {},
      });
      await waitFor(() => MockXMLHttpRequest.instances.length === 1);
      const xhr = MockXMLHttpRequest.instances[0];
      xhr.emitLoad(200);
      await flushMicrotasks();
      return xhr;
    };

    it('attaches progress listener for same-origin relative and absolute URLs', async () => {
      expect((await startAndGetXHR({ serverUrl: '/upload' })).hasProgressListener).toBe(true);
      expect((await startAndGetXHR({ serverUrl: 'https://app.example.com/upload' })).hasProgressListener).toBe(true);
    });

    it('attaches progress listener for cross-origin PUT', async () => {
      expect(
        (await startAndGetXHR({ serverUrl: 'https://cdn.example.net/upload', method: 'PUT' })).hasProgressListener,
      ).toBe(true);
    });

    it('omits progress listener for cross-origin simple multipart POST', async () => {
      expect((await startAndGetXHR({ serverUrl: 'https://cdn.example.net/upload' })).hasProgressListener).toBe(false);
    });

    it('omits progress listener for cross-origin POST with safelisted headers and content types', async () => {
      const xhr = await startAndGetXHR({
        serverUrl: 'https://cdn.example.net/upload',
        headers: {
          Accept: '*/*',
          'Accept-Language': 'en-US',
          'Content-Language': 'en',
          'Content-Type': 'text/plain; charset=utf-8',
        },
      });
      expect(xhr.hasProgressListener).toBe(false);
    });

    it('omits progress listener for cross-origin binary POST with text/plain Blob', async () => {
      const xhr = await startAndGetXHR({
        serverUrl: 'https://cdn.example.net/upload',
        method: 'POST',
        uploadType: 'binary',
        fileType: 'text/plain',
      });
      expect(xhr.hasProgressListener).toBe(false);
    });

    it('omits progress listener for cross-origin multipart POST with CORS-safelisted Range values', async () => {
      for (const range of ['bytes=0-499', 'bytes=0-', ' bytes=0-499 ']) {
        const xhr = await startAndGetXHR({
          serverUrl: 'https://cdn.example.net/upload',
          headers: { Range: range },
        });
        expect(xhr.hasProgressListener).toBe(false);
      }
    });

    it('attaches progress listener for cross-origin POST with non-safelisted Range values', async () => {
      const nonSafelistedRanges: Record<string, string>[] = [
        { Range: 'bytes=-500' },
        { Range: 'bytes=500-100' },
        { Range: 'bytes=0-10, 20-30' },
        { Range: 'items=0-10' },
        { Range: `bytes=0-${'9'.repeat(125)}` },
        { Range: 'bytes=0-10', range: 'bytes=20-30' },
      ];
      for (const headers of nonSafelistedRanges) {
        const xhr = await startAndGetXHR({
          serverUrl: 'https://cdn.example.net/upload',
          headers,
        });
        expect(xhr.hasProgressListener).toBe(true);
      }
    });

    it('attaches progress listener for cross-origin POST with non-safelisted headers or content types', async () => {
      expect(
        (
          await startAndGetXHR({
            serverUrl: 'https://cdn.example.net/upload',
            headers: { Authorization: 'Bearer token' },
          })
        ).hasProgressListener,
      ).toBe(true);

      expect(
        (
          await startAndGetXHR({
            serverUrl: 'https://cdn.example.net/upload',
            headers: { 'Content-Type': 'application/json' },
          })
        ).hasProgressListener,
      ).toBe(true);

      expect(
        (
          await startAndGetXHR({
            serverUrl: 'https://cdn.example.net/upload',
            headers: { 'Content-Type': 'text/plain', 'content-type': 'text/plain' },
          })
        ).hasProgressListener,
      ).toBe(true);

      expect(
        (
          await startAndGetXHR({
            serverUrl: 'https://cdn.example.net/upload',
            method: 'POST',
            uploadType: 'binary',
            fileType: 'application/pdf',
          })
        ).hasProgressListener,
      ).toBe(true);
    });

    it('resolves relative URLs against document.baseURI instead of location.href', async () => {
      const setBaseURI = (baseURI: string) =>
        Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: { baseURI } });

      setBaseURI('https://cdn.example.net/');
      expect((await startAndGetXHR({ serverUrl: '/upload' })).hasProgressListener).toBe(false);
      expect((await startAndGetXHR({ serverUrl: 'https://app.example.com/upload' })).hasProgressListener).toBe(true);

      setBaseURI('https://app.example.com/nested/');
      expect((await startAndGetXHR({ serverUrl: 'upload' })).hasProgressListener).toBe(true);
    });

    const expectProgressListener = async (headers: Record<string, string>, expected: boolean) => {
      const xhr = await startAndGetXHR({ serverUrl: 'https://cdn.example.net/upload', headers });
      expect({ headers, listener: xhr.hasProgressListener }).toEqual({ headers, listener: expected });
    };

    it('ignores headers that the browser controls or sends without a preflight', async () => {
      const names =
        'Accept-Charset Accept-Encoding Access-Control-Request-Headers Access-Control-Request-Method Connection ' +
        'Content-Length Cookie Cookie2 Date DNT Expect Host Keep-Alive Origin Referer Set-Cookie TE ' +
        'Trailer Transfer-Encoding Upgrade Via Proxy-Authorization Sec-Fetch-Mode User-Agent';
      for (const name of names.split(' ')) {
        await expectProgressListener({ [name]: '1' }, false);
        await expectProgressListener({ [name]: '1', Authorization: 'Bearer token' }, true);
      }
    });

    it('does not ignore headers that only resemble forbidden ones', async () => {
      for (const name of ['Access-Control-Request-Foo', 'Access-Control-Request-', 'Permissions-Policy', 'Proxy'])
        await expectProgressListener({ [name]: 'nonsense' }, true);
    });

    it('ignores client hints only when the value is valid', async () => {
      const hints: Record<string, { valid: string[]; invalid: string[] }> = {
        'Device-Memory': { valid: ['4', '0.5'], invalid: ['', '.5', '4.', '1e1', '-4', 'nonsense'] },
        Downlink: { valid: ['10', '1.5'], invalid: ['', '1.', '1e1', 'nonsense'] },
        DPR: { valid: ['2', '1.5', '1'.repeat(128)], invalid: ['', '1.', '-1', 'nonsense', '1'.repeat(129)] },
        ECT: { valid: ['slow-2g', '2g', '3g', '4g'], invalid: ['', '4G', '5g', 'nonsense'] },
        RTT: { valid: ['100', '007'], invalid: ['', '1.5', '-1', 'nonsense'] },
        'Save-Data': { valid: ['on', 'On'], invalid: ['', 'off', '1', 'nonsense'] },
        'Viewport-Width': { valid: ['100'], invalid: ['', '1.5', '-1', 'nonsense'] },
        Width: { valid: ['100'], invalid: ['', '1.5', '-1', 'nonsense'] },
      };
      for (const [name, { valid, invalid }] of Object.entries(hints)) {
        for (const value of valid) await expectProgressListener({ [name]: value }, false);
        for (const value of invalid) await expectProgressListener({ [name]: value }, true);
      }
      await expectProgressListener({ DPR: '2', dpr: '2' }, true);
    });

    it('treats Range positions beyond 2^63-1 conservatively as safelisted', async () => {
      await expectProgressListener({ Range: 'bytes=0-922337203685477580812' }, false);
      await expectProgressListener({ Range: 'bytes=9223372036854775807-' }, false);
    });

    it('ignores method override headers only for forbidden methods', async () => {
      for (const name of ['X-HTTP-Method', 'X-HTTP-Method-Override', 'X-Method-Override']) {
        for (const value of ['TRACE', 'connect', 'GET, track']) await expectProgressListener({ [name]: value }, false);
        await expectProgressListener({ [name]: 'PUT' }, true);
      }
    });

    it('accepts non-string header values from untyped callers', async () => {
      await expectProgressListener({ 'Content-Length': 5 as unknown as string }, false);
      await expectProgressListener({ 'X-Part': 5 as unknown as string }, true);
    });

    it('limits safelisted header values to 128 bytes', async () => {
      await expectProgressListener({ Accept: 'a'.repeat(128) }, false);
      await expectProgressListener({ Accept: ` ${'a'.repeat(128)}\t` }, false);
      await expectProgressListener({ Accept: 'a'.repeat(129) }, true);
      await expectProgressListener({ Accept: 'a'.repeat(64), accept: 'a'.repeat(63) }, true);
      // One byte per character on the wire, although UTF-8 would need two.
      await expectProgressListener({ Accept: '\u00e9'.repeat(128) }, false);
      await expectProgressListener({ Accept: '\u00e9'.repeat(129) }, true);
      await expectProgressListener({ 'Accept-Language': 'a'.repeat(129) }, true);
      await expectProgressListener({ 'Content-Language': 'a'.repeat(129) }, true);
      await expectProgressListener({ 'Content-Type': `text/plain;${'a'.repeat(117)}` }, false);
      await expectProgressListener({ 'Content-Type': `text/plain;${'a'.repeat(118)}` }, true);
    });

    it('rejects CORS-unsafe bytes in Accept and Content-Type', async () => {
      for (const char of ['\x01', '\x08', '\x0b', '\x1f', ...'"():<>?@[\\]{}', '\x7f']) {
        await expectProgressListener({ Accept: `a${char}b` }, true);
        await expectProgressListener({ 'Content-Type': `text/plain; a=${char}b` }, true);
      }
      await expectProgressListener({ Accept: 'a\tb' }, false);
      await expectProgressListener({ 'Content-Type': 'text/plain; charset="utf-8"' }, true);
    });

    it('restricts the characters of Accept-Language and Content-Language', async () => {
      for (const name of ['Accept-Language', 'Content-Language']) {
        await expectProgressListener({ [name]: 'en-US,en;q=0.9, *' }, false);
        for (const value of ['en_US', 'en/US', 'en\tUS', '\u00e9'])
          await expectProgressListener({ [name]: value }, true);
      }
    });

    it('compares the MIME essence of Content-Type', async () => {
      for (const value of [
        'TEXT/PLAIN',
        'text/plain;',
        'text/plain ; charset=utf-8',
        'multipart/form-data; boundary=x',
      ])
        await expectProgressListener({ 'Content-Type': value }, false);
      for (const value of ['', 'text', 'text/plainer', 'text/plain\u00a0'])
        await expectProgressListener({ 'Content-Type': value }, true);
    });

    it('trims only HTTP whitespace around Range', async () => {
      await expectProgressListener({ Range: '\t bytes=0-499\r\n' }, false);
      await expectProgressListener({ Range: '\u00a0bytes=0-499' }, true);
    });

    it('treats opaque origin "null" conservatively as cross-origin', async () => {
      Object.defineProperty(globalThis, 'location', {
        configurable: true,
        writable: true,
        value: { href: 'null', origin: 'null' },
      });
      const xhr = await startAndGetXHR({ serverUrl: 'https://cdn.example.net/upload' });
      expect(xhr.hasProgressListener).toBe(false);
    });

    it('compares against the security origin, which is opaque in a sandboxed document', async () => {
      const setOrigin = (origin: string) =>
        Object.defineProperty(globalThis, 'origin', { configurable: true, writable: true, value: origin });

      setOrigin('null');
      expect((await startAndGetXHR({ serverUrl: '/upload' })).hasProgressListener).toBe(false);
      expect(
        (await startAndGetXHR({ serverUrl: '/upload', headers: { Authorization: 'Bearer token' } }))
          .hasProgressListener,
      ).toBe(true);

      setOrigin('https://app.example.com');
      expect((await startAndGetXHR({ serverUrl: '/upload' })).hasProgressListener).toBe(true);
    });

    it('attaches no progress listener when reportProgress is false', async () => {
      const uploader = new UploaderWeb();
      const filePath = 'https://app.example.com/file.bin';
      for (const reportProgress of [false, true, undefined]) {
        for (const start of [
          () => uploader.startUpload({ filePath, serverUrl: '/upload', headers: {}, reportProgress }),
          () => uploader.uploadMultipart({ filePath, url: '/upload', fieldName: 'file', reportProgress }),
        ]) {
          MockXMLHttpRequest.instances = [];
          await start();
          await waitFor(() => MockXMLHttpRequest.instances.length === 1);
          const xhr = MockXMLHttpRequest.instances[0];
          expect(xhr.hasProgressListener).toBe(reportProgress !== false);
          xhr.emitLoad(200);
          await flushMicrotasks();
        }
      }
    });

    it('routes uploadMultipart() through multipart POST with fieldName, fields, and headers', async () => {
      const uploader = new UploaderWeb();
      await uploader.uploadMultipart({
        url: 'https://cdn.example.net/upload',
        filePath: 'https://app.example.com/file.bin',
        fieldName: 'photo',
        fields: { albumId: '7' },
        headers: { Authorization: 'Bearer tok' },
      });
      await waitFor(() => MockXMLHttpRequest.instances.length === 1);
      const xhr = MockXMLHttpRequest.instances[0];
      expect(xhr.method).toBe('POST');
      expect(xhr.url).toBe('https://cdn.example.net/upload');
      expect(xhr.headers).toEqual({ Authorization: 'Bearer tok' });
      expect(xhr.hasProgressListener).toBe(true);
      expect(xhr.body).toBeInstanceOf(FormData);
      const formData = xhr.body as FormData;
      expect(formData.get('albumId')).toBe('7');
      expect(formData.get('photo')).toBeInstanceOf(File);
      xhr.emitLoad(200);
      await flushMicrotasks();
    });
  });
});

// Runs after the suite above, so it sees what its teardown left behind.
describe('UploaderWeb test teardown', () => {
  afterEach(() => restoreBrowserGlobals(descriptorsBeforeSuite));

  it('leaves the browser globals as they were before the suite', () => {
    expect(browserGlobalPresence()).toEqual(presenceBeforeSuite);
    expect(browserGlobalDescriptors()).toEqual(descriptorsBeforeSuite);
  });

  it.each([true, false])('restores browser globals when originally present: %p', (present) => {
    for (const name of BROWSER_GLOBALS) {
      if (present) Object.defineProperty(globalThis, name, { configurable: true, get: () => name });
      else Reflect.deleteProperty(globalThis, name);
    }
    const saved = browserGlobalDescriptors();

    for (const name of BROWSER_GLOBALS) {
      Object.defineProperty(globalThis, name, { configurable: true, writable: true, value: 'mock' });
    }
    restoreBrowserGlobals(saved);

    expect(browserGlobalPresence()).toEqual(BROWSER_GLOBALS.map(() => present));
    expect(browserGlobalDescriptors()).toEqual(saved);
  });
});
