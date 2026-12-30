# @capgo/capacitor-uploader

Upload files from your Capacitor app with native background uploads that keep going when the app is closed, with progress events and retries.

<a href="https://capgo.app/?ref=plugin_uploader"><img src="https://capgo.app/readme-banner.svg?repo=Cap-go/capacitor-uploader" alt="Capgo - Build Capacitor apps with AI, ship updates instantly" /></a>

<div align="center">
  <p><b>Capgo</b>: push fixes to your Capacitor users in minutes, build signed iOS and Android apps without a Mac, and roll back in one click.</p>
  <h2><a href="https://capgo.app/register/?ref=plugin_uploader">➡️ Get started for free</a></h2>
  <p>14-day unlimited free trial. No credit card required</p>
</div>

> 🤖 **Building with an AI coding agent?** Install [Capgo skills](https://capgo.app/skills/?ref=plugin_uploader) so Claude Code, Codex, Cursor, Copilot, or Gemini CLI know how to install and use `@capgo/capacitor-uploader` in your Capacitor app: `npx skills add Cap-go/capgo-skills`. Then ask your agent: *"Add @capgo/capacitor-uploader to my Capacitor app and wire it up."* [Agent setup guides](https://capgo.app/agents/?ref=plugin_uploader) · [Hosted MCP](https://capgo.app/docs/ai/mcp/?ref=plugin_uploader)

<p align="center">
  <img src="https://raw.githubusercontent.com/Cap-go/capacitor-uploader/main/assets/github-social-preview.png" alt="@capgo/capacitor-uploader for Capacitor apps" width="300" />
</p>

## Built and maintained with AI

We build, improve and fix our plugins with heavy use of AI, so issues usually get fixed in under a day and pull requests get feedback the same day. A human still reviews, tests and merges 50+ pull requests daily.

- Most plugin issues get a fix pull request the same day, often within a couple of hours, and are usually resolved in one to two days.
- Every pull request goes through our AI review system, usually within minutes.
- Our AI pre-checks tests, code review, conventions and security, then a human reviews, tests and merges.
- A human, Martin, reviews, tests and merges 50+ pull requests every day.
- In the last 90 days, 95% of plugin issues were resolved.

[Learn more about how we build with AI](https://capgo.app/docs/plugins/ai-engineering/)

## Key features

- **Uploads**: `startUpload()` sends a file with `PUT` or `POST`, custom headers and parameters.
- **Multipart**: `uploadMultipart()` sends a file as `multipart/form-data`.
- **Progress events**: the `events` listener reports progress, completion and errors.
- **Control**: `removeUpload()` cancels an upload, `maxRetries` retries failures.
- **Background**: a background `URLSession` on iOS and an upload service with a notification on Android.
- **Platforms**: iOS, Android and Web. Web uploads with `XMLHttpRequest` while the page is open, without native background uploads.

## Uploader Plugin

This plugin provides a flexible way to upload natively files to various servers, including S3 with presigned URLs.

Can be used in combination with the [Capacitor Camera preview](https://github.com/Cap-go/camera-preview) To upload file in reliable manner instead of reading them in buffer of webview and then upload in JS.

On the web, file paths support IndexedDB (IDB) semantic paths using the following format:  
`idb://[database-name]/[collection-name]/[key]`  
This allows seamless integration with IndexedDB for storing and retrieving files.

### Upload progress on the web

The web implementation emits `uploading` events with `payload.percent` for same-origin uploads and for cross-origin uploads that need a CORS preflight, such as a `PUT` or a request with an `Authorization` header.

A simple cross-origin upload, such as a multipart `POST` without custom headers, emits no `uploading` events, only `completed` or `failed`. Listening for progress would make the browser send an `OPTIONS` preflight, which would break servers that accept the `POST` but do not answer `OPTIONS`. Headers that the browser sets itself, such as `Content-Length` and `Origin`, do not change this.

Browsers differ for a few headers. The plugin then assumes that there is no preflight, so the upload works but may emit no `uploading` events:

- `User-Agent`, and the client hints `Device-Memory`, `Downlink`, `DPR`, `ECT`, `RTT`, `Save-Data`, `Viewport-Width` and `Width` with a valid value. Chromium sends these without a preflight. An invalid value, such as `DPR: nonsense`, needs a preflight and reports progress.
- A single `Range` with a position of 9223372036854775807 (2^63-1) or more, which needs a preflight in Chromium but not according to the Fetch standard.

If a same-origin upload URL redirects (`301`, `302`, `303`, `307`, or `308`) to another origin, listening for progress makes the browser send an `OPTIONS` preflight to that origin. The plugin cannot detect the redirect in advance. Setting `reportProgress: false` removes only this upload-progress-listener-induced preflight; the redirected request must otherwise be CORS-safelisted (for example, no custom non-safelisted request headers) for the opt-out to avoid preflight. On the web, `startUpload()` defaults `maxRetries` to `3` when omitted (`maxRetries: 0` disables retries), so if the target origin rejects `OPTIONS`, retries can repeat the initial same-origin `POST`. Turn progress off with `reportProgress: false` when the redirected request is otherwise CORS-safelisted, and use `startUpload({ ..., maxRetries: 0 })` whenever the plugin must not retry a non-idempotent `POST`:

```typescript
await Uploader.startUpload({
  filePath,
  serverUrl: '/upload', // redirects to https://storage.example.com
  method: 'POST',
  headers: {},
  reportProgress: false,
  maxRetries: 0,
});
```

`uploadMultipart()` accepts `reportProgress` as well (web only), which avoids the listener-induced preflight only when the redirected request is otherwise CORS-safelisted. Because `uploadMultipart()` does not expose `maxRetries` and always uses the web default of `3` retries (up to 4 total attempts), a non-safelisted header (such as a custom header) on a same-origin redirect (`301`, `302`, `303`, `307`, or `308`) whose target rejects `OPTIONS` will still trigger preflight failures and retry the initial same-origin `POST`; use `startUpload({ ..., maxRetries: 0 })` whenever the plugin must not retry a non-idempotent `POST`.

## Documentation

The most complete doc is available here: https://capgo.app/docs/plugins/uploader/

## Compatibility

| Plugin version | Capacitor compatibility | Maintained |
| -------------- | ----------------------- | ---------- |
| v8.\*.\*       | v8.\*.\*                | ✅          |
| v7.\*.\*       | v7.\*.\*                | On demand   |
| v6.\*.\*       | v6.\*.\*                | ❌          |
| v5.\*.\*       | v5.\*.\*                | ❌          |

> **Note:** The major version of this plugin follows the major version of Capacitor. Use the version that matches your Capacitor installation (e.g., plugin v8 for Capacitor 8). Only the latest major version is actively maintained.

## Install

You can use our AI-Assisted Setup to install the plugin. Add the Capgo skills to your AI tool using the following command:

```bash
npx skills add https://github.com/cap-go/capacitor-skills --skill capacitor-plugins
```

Then use the following prompt:

```text
Use the `capacitor-plugins` skill from `cap-go/capacitor-skills` to install the `@capgo/capacitor-uploader` plugin in my project.
```

If you prefer Manual Setup, install the plugin by running the following commands and follow the platform-specific instructions below:

```bash
npm install @capgo/capacitor-uploader
npx cap sync
```

## Android

Add the following to your `AndroidManifest.xml` file:

```xml
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
```



## iOS

On iOS the plugin uploads through a background `URLSession` using the identifier `CapacitorUploaderBackgroundSession`.

Uploads often work without extra `Info.plist` keys. To allow the system to wake your app when background transfers finish, add the `fetch` background mode:

```xml
<key>UIBackgroundModes</key>
<array>
  <string>fetch</string>
</array>
```

Do **not** add the `processing` background mode for this plugin alone. App Store Connect requires `BGTaskSchedulerPermittedIdentifiers` whenever `processing` is declared, and this plugin does not register `BGTaskScheduler` tasks. If your app already includes `processing` (for example from older documentation) and validation fails, add:

```xml
<key>BGTaskSchedulerPermittedIdentifiers</key>
<array>
  <string>CapacitorUploaderBackgroundSession</string>
</array>
```

See [issue #115](https://github.com/Cap-go/capacitor-uploader/issues/115) for context.

## Example S3 upload

```typescript
import { Uploader } from '@capgo/capacitor-uploader';

async function uploadToS3(filePath: string, presignedUrl: string, fields: Record<string, string>) {
  try {
    const { id } = await Uploader.startUpload({
      filePath: filePath,
      serverUrl: presignedUrl,
      method: 'PUT',
      parameters: fields,
      notificationTitle: 'Uploading to S3'
    });

    console.log('Upload started with ID:', id);

    // Listen for upload events
    Uploader.addListener('events', (event: UploadEvent) => {
      if (event.name === 'uploading') {
        console.log(`Upload progress: ${event.payload.percent}%`);
      } else if (event.name === 'completed') {
        console.log('Upload completed successfully');
      } else if (event.name === 'failed') {
        console.error('Upload failed:', event.payload.error);
      }
    });

  } catch (error) {
    console.error('Failed to start upload:', error);
  }
}

```

### Example upload to a custom server

```typescript
import { Uploader } from '@capgo/capacitor-uploader';

async function uploadToCustomServer(filePath: string, serverUrl: string) {
  try {
    // Start the upload
    const { id } = await Uploader.startUpload({
      filePath: filePath,
      serverUrl: serverUrl,
      method: 'POST',
      headers: {
        'Authorization': 'Bearer your-auth-token-here'
      },
      parameters: {
        'user_id': '12345',
        'file_type': 'image'
      },
      notificationTitle: 'Uploading to Custom Server',
      maxRetries: 3
    });

    console.log('Upload started with ID:', id);

    // Listen for upload events
    Uploader.addListener('events', (event) => {
      switch (event.name) {
        case 'uploading':
          console.log(`Upload progress: ${event.payload.percent}%`);
          break;
        case 'completed':
          console.log('Upload completed successfully');
          console.log('Server response status code:', event.payload.statusCode);
          break;
        case 'failed':
          console.error('Upload failed:', event.payload.error);
          break;
      }
    });

    // Optional: Remove the upload if needed
    // await Uploader.removeUpload({ id: id });

  } catch (error) {
    console.error('Failed to start upload:', error);
  }
}

// Usage
const filePath = 'file:///path/to/your/file.jpg';
const serverUrl = 'https://your-custom-server.com/upload';
uploadToCustomServer(filePath, serverUrl);

```

### Example multi-file multipart upload

```typescript
import { Uploader } from '@capgo/capacitor-uploader';

const { id } = await Uploader.startUpload({
  serverUrl: 'https://api.example.com/upload',
  method: 'POST',
  uploadType: 'multipart',
  files: [
    { filePath: 'file:///...photo1.jpg', fieldName: 'images[]', mimeType: 'image/jpeg' },
    { filePath: 'file:///...photo2.jpg', fieldName: 'images[]', mimeType: 'image/jpeg' },
  ],
  parameters: { albumId: '7' },
  headers: { Authorization: 'Bearer token' },
});
console.log('Upload started with ID:', id);
```

### Example with Capacitor Camera preview

Documentation for the [Capacitor Camera preview](https://github.com/Cap-go/camera-preview)

```typescript
  import { CameraPreview } from '@capgo/camera-preview'
  import { Uploader } from '@capgo/capacitor-uploader';


  async function record() {
    await CameraPreview.startRecordVideo({ storeToFile: true })
    await new Promise(resolve => setTimeout(resolve, 5000))
    const fileUrl = await CameraPreview.stopRecordVideo()
    console.log(fileUrl.videoFilePath)
    await uploadVideo(fileUrl.videoFilePath)
  }

  async function uploadVideo(filePath: string) {
    Uploader.addListener('events', (event) => {
      switch (event.name) {
        case 'uploading':
          console.log(`Upload progress: ${event.payload.percent}%`);
          break;
        case 'completed':
          console.log('Upload completed successfully');
          console.log('Server response status code:', event.payload.statusCode);
          break;
        case 'failed':
          console.error('Upload failed:', event.payload.error);
          break;
      }
    });
    try {
      const result = await Uploader.startUpload({
        filePath,
        serverUrl: 'S#_PRESIGNED_URL',
        method: 'PUT',
        headers: {
          'Content-Type': 'video/mp4',
        },
        mimeType: 'video/mp4',
      });
      console.log('Video uploaded successfully:', result.id);
    } catch (error) {
      console.error('Error uploading video:', error);
      throw error;
    }
  }
```

## API

<docgen-index>

* [`startUpload(...)`](#startupload)
* [`uploadMultipart(...)`](#uploadmultipart)
* [`removeUpload(...)`](#removeupload)
* [`addListener('events', ...)`](#addlistenerevents-)
* [`acknowledgeEvent(...)`](#acknowledgeevent)
* [`getPluginVersion()`](#getpluginversion)
* [Interfaces](#interfaces)

</docgen-index>

<docgen-api>
<!--Update the source file JSDoc comments and rerun docgen to update the docs below-->

Capacitor Uploader Plugin for uploading files with background support and progress tracking.

### iOS setup

On iOS the native layer uses a background `URLSession` with the identifier
`CapacitorUploaderBackgroundSession`. Many apps can upload without adding
`UIBackgroundModes`; add `fetch` when you need uploads to continue after the app
is suspended.

App Store Connect rejects builds that declare `UIBackgroundModes` → `processing`
without `BGTaskSchedulerPermittedIdentifiers`. This plugin does not schedule
`BGTaskScheduler` work, so avoid `processing` unless another feature needs it.
If `processing` is present (for example from older setup guides), include
`CapacitorUploaderBackgroundSession` in `BGTaskSchedulerPermittedIdentifiers`
in your app's `Info.plist`.

### startUpload(...)

```typescript
startUpload(options: uploadOption) => Promise<{ id: string; }>
```

Start uploading a file to a server.

The upload will continue in the background even if the app is closed or backgrounded.
Listen to upload events to track progress, completion, or failure.

| Param         | Type                                                  | Description                    |
| ------------- | ----------------------------------------------------- | ------------------------------ |
| **`options`** | <code><a href="#uploadoption">uploadOption</a></code> | - Configuration for the upload |

**Returns:** <code>Promise&lt;{ id: string; }&gt;</code>

**Since:** 0.0.1

--------------------


### uploadMultipart(...)

```typescript
uploadMultipart(options: UploadMultipartOptions) => Promise<{ id: string; }>
```

Start uploading a single file as multipart/form-data.

This is a convenience API for backends that expect a named file field and
additional form fields. Existing `startUpload` binary uploads are unchanged.

| Param         | Type                                                                      | Description                              |
| ------------- | ------------------------------------------------------------------------- | ---------------------------------------- |
| **`options`** | <code><a href="#uploadmultipartoptions">UploadMultipartOptions</a></code> | - Configuration for the multipart upload |

**Returns:** <code>Promise&lt;{ id: string; }&gt;</code>

**Since:** 8.3.2

--------------------


### removeUpload(...)

```typescript
removeUpload(options: { id: string; }) => Promise<void>
```

Cancel and remove an ongoing upload.

This will stop the upload if it's in progress and clean up resources.

| Param         | Type                         | Description                                 |
| ------------- | ---------------------------- | ------------------------------------------- |
| **`options`** | <code>{ id: string; }</code> | - Object containing the upload ID to remove |

**Since:** 0.0.1

--------------------


### addListener('events', ...)

```typescript
addListener(eventName: 'events', listenerFunc: (state: UploadEvent) => void) => Promise<PluginListenerHandle>
```

Listen for upload progress and status events.

Events are fired for:
- Upload progress updates (with percent)
- Upload completion (with statusCode)
- Upload failure (with error and statusCode)

| Param              | Type                                                                    | Description                                 |
| ------------------ | ----------------------------------------------------------------------- | ------------------------------------------- |
| **`eventName`**    | <code>'events'</code>                                                   | - Must be 'events'                          |
| **`listenerFunc`** | <code>(state: <a href="#uploadevent">UploadEvent</a>) =&gt; void</code> | - Callback function to handle upload events |

**Returns:** <code>Promise&lt;<a href="#pluginlistenerhandle">PluginListenerHandle</a>&gt;</code>

**Since:** 0.0.1

--------------------


### acknowledgeEvent(...)

```typescript
acknowledgeEvent(options: { eventId: string; }) => Promise<void>
```

Acknowledge receipt of an upload event and remove it from the plugin cache.

Completed and failed events are stored in the plugin's persistent cache so they can be
re-delivered if the app is closed or backgrounded before the event is processed.
Call this method after successfully handling a 'completed' or 'failed' event to prevent
it from being re-broadcast the next time the plugin initialises.

Progress ('uploading') events do not have an eventId and do not need to be acknowledged.

| Param         | Type                              | Description                                    |
| ------------- | --------------------------------- | ---------------------------------------------- |
| **`options`** | <code>{ eventId: string; }</code> | - Object containing the eventId to acknowledge |

**Since:** 0.0.2

--------------------


### getPluginVersion()

```typescript
getPluginVersion() => Promise<{ version: string; }>
```

Get the native Capacitor plugin version.

**Returns:** <code>Promise&lt;{ version: string; }&gt;</code>

**Since:** 0.0.1

--------------------


### Interfaces


#### uploadOption

| Prop                    | Type                                    | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Default                                                                 | Since  |
| ----------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------ |
| **`filePath`**          | <code>string</code>                     | The local file path of the file to upload. Can be a file:// URL or an absolute path. If you need to upload multiple files in a single multipart request, use `files`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |                                                                         | 0.0.1  |
| **`files`**             | <code>UploadFileOption[]</code>         | Multiple files to upload in a single request. When provided, uploads are sent as `multipart/form-data` with one part per file. Use `fieldName` to control each part name (e.g. `images[]`). Note: `PUT` uploads (e.g. presigned S3 URLs) only support a single file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |                                                                         | 0.0.3  |
| **`serverUrl`**         | <code>string</code>                     | The server URL endpoint where the file should be uploaded.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |                                                                         | 0.0.1  |
| **`notificationTitle`** | <code>string</code>                     | The title of the upload notification shown to the user. Android only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | <code>'Uploading'</code>                                                | 0.0.1  |
| **`headers`**           | <code>{ [key: string]: string; }</code> | HTTP headers to send with the upload request. Useful for authentication tokens, content types, etc.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |                                                                         | 0.0.1  |
| **`method`**            | <code>'PUT' \| 'POST'</code>            | The HTTP method to use for the upload request.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | <code>'POST'</code>                                                     | 0.0.1  |
| **`mimeType`**          | <code>string</code>                     | The MIME type of the file being uploaded. If not specified, the plugin will attempt to determine it automatically.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |                                                                         | 0.0.1  |
| **`parameters`**        | <code>{ [key: string]: string; }</code> | Additional form parameters to send with the upload request. These will be included as form data in multipart uploads.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |                                                                         | 0.0.1  |
| **`maxRetries`**        | <code>number</code>                     | The maximum number of times to retry the upload if it fails.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | <code>3 on web and iOS, 2 on Android</code>                             | 0.0.1  |
| **`uploadType`**        | <code>'binary' \| 'multipart'</code>    | The type of upload to perform. - 'binary': Uploads the file as raw binary data in the request body - 'multipart': Uploads the file as multipart/form-data                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | <code>'binary' when `method` is `'PUT'`, otherwise `'multipart'`</code> | 0.0.2  |
| **`fileField`**         | <code>string</code>                     | The form field name for the file when using multipart upload type. Only used when uploadType is 'multipart'. For multi-file uploads via `files`, this is used as the default field name when a file entry does not specify `fieldName`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | <code>'file'</code>                                                     | 0.0.2  |
| **`reportProgress`**    | <code>boolean</code>                    | Whether to emit `uploading` events with the upload progress. Web only; ignored on iOS and Android. Set it to `false` when a same-origin URL redirects (`301`, `302`, `303`, `307`, or `308`) to another origin that does not answer `OPTIONS` requests. Listening for progress makes the browser send a CORS preflight to that origin. Disabling progress removes only that listener-induced preflight; the redirected request must otherwise be CORS-safelisted (for example, no custom non-safelisted request headers) to avoid a preflight. On the web `maxRetries` defaults to `3` when omitted, so if the target rejects `OPTIONS`, retries can repeat the initial same-origin `POST`; pass `maxRetries: 0` in `startUpload({ ..., maxRetries: 0 })` whenever the plugin must not retry a non-idempotent `POST`. | <code>true</code>                                                       | 8.3.35 |


#### UploadFileOption

Configuration options for uploading a file.

| Prop            | Type                | Description                                                                                                                                                         | Since |
| --------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| **`filePath`**  | <code>string</code> | The local file path of the file to upload. Can be a file:// URL or an absolute path.                                                                                | 0.0.3 |
| **`fieldName`** | <code>string</code> | The form field name for the file part when using multipart upload. If omitted, <a href="#uploadoption">`uploadOption.fileField`</a> is used (defaults to `'file'`). | 0.0.3 |
| **`mimeType`**  | <code>string</code> | The MIME type of this file. If not specified, the plugin will attempt to determine it automatically.                                                                | 0.0.3 |


#### UploadMultipartOptions

Options for starting a single-file multipart upload.

| Prop                 | Type                                    | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Default           | Since  |
| -------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------ |
| **`url`**            | <code>string</code>                     | The server URL endpoint where the multipart request should be sent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |                   | 8.3.2  |
| **`filePath`**       | <code>string</code>                     | The local file path of the file to upload. Can be a file:// URL or an absolute path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |                   | 8.3.2  |
| **`fieldName`**      | <code>string</code>                     | The form field name for the uploaded file part.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |                   | 8.3.2  |
| **`fields`**         | <code>{ [key: string]: string; }</code> | Additional form fields to include in the multipart request.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |                   | 8.3.2  |
| **`headers`**        | <code>{ [key: string]: string; }</code> | HTTP headers to send with the upload request.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |                   | 8.3.2  |
| **`reportProgress`** | <code>boolean</code>                    | Whether to emit `uploading` events with the upload progress. Web only; ignored on iOS and Android. Set it to `false` when a same-origin URL redirects (`301`, `302`, `303`, `307`, or `308`) to another origin that does not answer `OPTIONS` requests. Listening for progress makes the browser send a CORS preflight to that origin. Disabling progress removes only that listener-induced preflight; the redirected request must otherwise be CORS-safelisted (for example, no custom non-safelisted request headers) to avoid a preflight. `uploadMultipart` does not expose `maxRetries` and always uses the web default of `3` retries (up to 4 total attempts), so if the redirected request still triggers an `OPTIONS` preflight (or whenever the plugin must not retry a non-idempotent `POST`), use `startUpload({ ..., maxRetries: 0 })` instead. | <code>true</code> | 8.3.35 |


#### PluginListenerHandle

| Prop         | Type                                      |
| ------------ | ----------------------------------------- |
| **`remove`** | <code>() =&gt; Promise&lt;void&gt;</code> |


#### UploadEvent

Event emitted during the upload lifecycle.

| Prop          | Type                                                                    | Description                                                                                                                                                                                                                                                                  | Since |
| ------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| **`name`**    | <code>'uploading' \| 'completed' \| 'failed'</code>                     | The current status of the upload. - 'uploading': Upload is in progress - 'completed': Upload finished successfully - 'failed': Upload encountered an error                                                                                                                   | 0.0.1 |
| **`payload`** | <code>{ percent?: number; error?: string; statusCode?: number; }</code> | Additional data about the upload event.                                                                                                                                                                                                                                      | 0.0.1 |
| **`id`**      | <code>string</code>                                                     | Unique identifier for this upload task.                                                                                                                                                                                                                                      | 0.0.1 |
| **`eventId`** | <code>string</code>                                                     | Unique identifier for this specific event instance. Only present on 'completed' and 'failed' events. Used with acknowledgeEvent() to confirm receipt and remove the event from the plugin cache. Progress ('uploading') events do not have an eventId and are not persisted. | 0.0.2 |

</docgen-api>

### Credits:

For the inspiration and the code on ios: https://github.com/Vydia/react-native-background-upload/tree/master
For the API definition: https://www.npmjs.com/package/cordova-plugin-background-upload-put-s3
