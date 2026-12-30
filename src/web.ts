import { WebPlugin } from '@capacitor/core';
import { openDB } from 'idb';

import { PathHelper } from './PathHelper';
import { needsPreflight } from './cors';
import type { UploadFileOption, UploadMultipartOptions, UploaderPlugin, uploadOption } from './definitions';

export class UploaderWeb extends WebPlugin implements UploaderPlugin {
  private uploads: Map<string, { controller: AbortController; retries: number }> = new Map();

  async startUpload(options: uploadOption): Promise<{ id: string }> {
    console.log('startUpload', options);

    const id = Math.random().toString(36).substring(2, 15);
    const controller = new AbortController();
    const maxRetries = options.maxRetries ?? 3;
    this.uploads.set(id, { controller, retries: maxRetries });

    this.doUpload(id, options);

    return { id };
  }

  async uploadMultipart(options: UploadMultipartOptions): Promise<{ id: string }> {
    return this.startUpload({
      filePath: options.filePath,
      serverUrl: options.url,
      headers: options.headers ?? {},
      method: 'POST',
      uploadType: 'multipart',
      fileField: options.fieldName,
      parameters: options.fields ?? {},
      reportProgress: options.reportProgress,
    });
  }

  async removeUpload(options: { id: string }): Promise<void> {
    console.log('removeUpload', options);
    const upload = this.uploads.get(options.id);
    if (upload) {
      upload.controller.abort();
      this.uploads.delete(options.id);
      this.notifyListeners('events', {
        name: 'cancelled',
        id: options.id,
        payload: {},
      });
    }
  }

  private async doUpload(id: string, options: uploadOption) {
    const { serverUrl, headers = {}, method = 'POST', parameters = {} } = options;
    const upload = this.uploads.get(id);

    if (!upload) return;

    try {
      const files = this.normalizeFiles(options);
      if (files.length === 0) throw new Error('Missing required parameter: filePath or files');

      const resolvedMethod = method.toUpperCase();
      const uploadType = options.uploadType ?? (resolvedMethod === 'PUT' ? 'binary' : 'multipart');

      let body: XMLHttpRequestBodyInit;
      if (resolvedMethod === 'PUT' || uploadType === 'binary') {
        if (files.length !== 1) throw new Error('Binary uploads only support a single file');
        const file = await this.getFileFromPath(files[0].filePath);
        if (upload.controller.signal.aborted) return;
        if (!file) throw new Error('File not found');
        body = file;
      } else {
        const formData = new FormData();

        for (const fileOption of files) {
          const file = await this.getFileFromPath(fileOption.filePath);
          if (upload.controller.signal.aborted) return;
          if (!file) throw new Error('File not found');
          const fieldName = fileOption.fieldName ?? options.fileField ?? 'file';
          formData.append(fieldName, file);
        }

        for (const [key, value] of Object.entries(parameters)) {
          formData.append(key, value);
        }

        body = formData;
      }

      const status = await this.send(
        id,
        resolvedMethod,
        serverUrl,
        headers,
        body,
        upload.controller.signal,
        options.reportProgress !== false,
      );

      if (upload.controller.signal.aborted) return;

      if (status < 200 || status >= 300) throw new Error(`HTTP error! status: ${status}`);

      this.notifyListeners('events', {
        name: 'completed',
        id,
        payload: { statusCode: status },
      });

      this.uploads.delete(id);
    } catch (error) {
      if (upload.controller.signal.aborted || (error as Error)?.name === 'AbortError') return;

      if (upload.retries > 0) {
        upload.retries--;
        console.log(`Retrying upload (retries left: ${upload.retries})`);
        setTimeout(() => this.doUpload(id, options), 1000);
      } else {
        this.notifyListeners('events', {
          name: 'failed',
          id,
          payload: { error: (error as Error).message },
        });
        this.uploads.delete(id);
      }
    }
  }

  // XMLHttpRequest, not fetch: fetch has no upload progress, so 'uploading' events could not be emitted.
  private send(
    id: string,
    method: string,
    url: string,
    headers: Record<string, string>,
    body: XMLHttpRequestBodyInit,
    signal: AbortSignal,
    reportProgress: boolean,
  ): Promise<number> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException('The upload was aborted', 'AbortError'));
        return;
      }

      const xhr = new XMLHttpRequest();
      const abort = () => xhr.abort();
      let settled = false;
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        signal.removeEventListener('abort', abort);
      };
      const finish = (status: number) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(status);
      };
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };

      if (reportProgress && this.canReportProgress(method, url, headers, body)) {
        xhr.upload.onprogress = (event) => {
          if (settled || !event.lengthComputable || event.total === 0) return;
          this.notifyListeners('events', {
            name: 'uploading',
            id,
            payload: { percent: (event.loaded / event.total) * 100 },
          });
        };
      }
      xhr.onreadystatechange = () => {
        if (xhr.readyState === XMLHttpRequest.HEADERS_RECEIVED && xhr.status !== 0) {
          finish(xhr.status);
        }
      };
      xhr.onload = () => finish(xhr.status);
      xhr.onerror = () => fail(new TypeError('Network request failed'));
      xhr.onabort = () => fail(new DOMException('The upload was aborted', 'AbortError'));
      xhr.onloadend = cleanup;

      try {
        signal.addEventListener('abort', abort, { once: true });
        xhr.open(method, url);
        for (const [key, value] of Object.entries(headers ?? {})) {
          xhr.setRequestHeader(key, value);
        }
        xhr.send(body);
      } catch (error) {
        fail(error);
      }
    });
  }

  // Listening for upload progress makes a cross-origin request send a CORS preflight. Listen only when the request is
  // same-origin or needs a preflight anyway, so endpoints that accepted the plain request without answering OPTIONS
  // keep working; those uploads report no progress, as before. A redirect to another origin cannot be predicted here:
  // callers turn progress off with `reportProgress: false`.
  private canReportProgress(
    method: string,
    url: string,
    headers: Record<string, string>,
    body: XMLHttpRequestBodyInit,
  ): boolean {
    // In a sandboxed document the security origin is opaque ('null') although location.origin is not.
    const pageOrigin =
      typeof globalThis.origin === 'string'
        ? globalThis.origin
        : typeof location !== 'undefined'
          ? location.origin
          : undefined;
    if (pageOrigin !== undefined && pageOrigin !== 'null') {
      try {
        // XMLHttpRequest resolves relative URLs against the document base, which <base href> can move to another origin.
        const baseUrl = typeof document !== 'undefined' ? document.baseURI : location.href;
        if (new URL(url, baseUrl).origin === pageOrigin) return true;
      } catch {
        return false;
      }
    }
    return needsPreflight(method, headers ?? {}, body instanceof Blob ? body.type : '');
  }

  private normalizeFiles(options: uploadOption): UploadFileOption[] {
    if (options.files && options.files.length > 0) return options.files;
    if (options.filePath) {
      return [
        {
          filePath: options.filePath,
          fieldName: options.fileField,
          mimeType: options.mimeType,
        },
      ];
    }
    return [];
  }

  private async getFileFromPath(filePath: string): Promise<File | null> {
    // Check if the path is an IndexedDB path
    if (PathHelper.isIndexedDBPath(filePath)) {
      return this.getFileFromIndexedDB(filePath);
    }

    // Otherwise, treat it as a file path from the system
    return this.getFileFromSystem(filePath);
  }

  // Retrieve the file from IndexedDB
  private async getFileFromIndexedDB(filePath: string): Promise<File | null> {
    // Parse the path to get the database, store name, and key
    const { database, storeName, key } = PathHelper.parseIndexedDBPath(filePath);

    try {
      // Open the IndexedDB database and access the object store
      const db = await openDB(database, 1, {
        upgrade(db) {
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName);
          }
        },
      });

      // Get the blob from the store
      const blob = await db.get(storeName, key);
      if (!blob) {
        console.error(`File with key "${key}" not found in store "${storeName}" in database "${database}"`);
        return null;
      }

      // Convert the Blob to a File object
      return new File([blob], key, { type: blob.type });
    } catch (error) {
      console.error('Error retrieving file from IndexedDB:', error);
      return null;
    }
  }

  // Retrieve the file from the system (local file)
  private async getFileFromSystem(filePath: string): Promise<File | null> {
    try {
      // This is a simplified version. In a real-world scenario,
      // you might need to handle different types of paths or use a file system API.
      const response = await fetch(filePath);
      const blob = await response.blob();
      return new File([blob], filePath.split('/').pop() || 'file', {
        type: blob.type,
      });
    } catch (error) {
      console.error('Error getting file from system:', error);
      return null;
    }
  }

  async acknowledgeEvent(_options: { eventId: string }): Promise<void> {
    // Web uploads run in-process; events are not persisted for replay.
  }

  async getPluginVersion(): Promise<{ version: string }> {
    return { version: 'web' };
  }
}
