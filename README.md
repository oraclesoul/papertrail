# Papertrail

A private document-chat workspace that runs entirely in the browser. React, TypeScript, Vite, IndexedDB, BM25 retrieval, Transformers.js (CPU), and WebLLM (GPU). No API key, account, document-upload endpoint, or application backend.

**Live app:** [papertrail-oraclesoul.pages.dev](https://papertrail-oraclesoul.pages.dev)

## Run locally

Requires Node.js 22.12+ (or a recent supported Node version) and npm.

```powershell
npm install
npm run dev
```

Open the localhost address printed by Vite. For a production build with offline app caching:

```powershell
npm run build
npm run preview
```

Use the same browser profile, hostname, and port to access your existing data. Development and preview URLs have separate storage.

## Deploy to Cloudflare Pages

This is a static site: Cloudflare serves the app assets, but documents and AI inference remain in the visitor's browser. A hosted URL has separate browser storage from localhost.

```powershell
npx wrangler login
npx wrangler pages project create papertrail-oraclesoul --production-branch main
npm run deploy
```

Create the Pages project once per Cloudflare account. Deployment builds the production app and uploads only the contents of `dist`. Cloudflare credentials and local Wrangler state are excluded from Git.
This project uses direct uploads; GitHub pushes do not automatically deploy. Run `npm run deploy` to publish updates.

## Use

1. Drag files into the sidebar or choose **Add documents**. Supported formats: text-based PDF, TXT, Markdown, DOCX, XLSX, and CSV.
2. Checked documents participate in retrieval. Uncheck documents to narrow the scope.
3. Ask a question. The default **Sources only** mode shows exact matching passages without downloading an AI model.
4. Open **Local AI settings**, choose a processor, then explicitly choose **Download & enable local AI**:
   - **CPU / WASM** (default): SmolLM2 360M Instruct, q4, with about 390 MB of model weights plus tokenizer and WASM runtime files. No GPU or separate local server is needed. Initialization and answers are slower, and the smaller model is less capable than the GPU model. Sufficient system memory is required.
   - **GPU / WebGPU**: Llama 3.2 1B quantized weights (roughly 0.9 GB) plus runtime files. Use standalone Chrome/Edge with hardware acceleration and a compatible GPU supporting `shader-f16`. The app checks for a real adapter before starting the GPU model. Merely having `navigator.gpu` does not establish compatibility.
   - Models are only downloaded after your explicit click. Internet is required for the first load. Failures are shown explicitly; Sources only remains available.
   - Use **Unload model / change processor** to switch between CPU and GPU. Reloading the page unloads the model but retains downloaded files and your workspace.
5. Expand evidence cards to inspect the document, page/sheet/row, and original passage. Start a new conversation or reopen a saved one from the sidebar.

## How it works

- Extraction runs locally: PDF.js for PDF, Mammoth for DOCX, ExcelJS for XLSX, and PapaParse for CSV. Fonts, PDF support assets, and parser code ship with the application.
- Text is split into overlapping chunks (1,100 characters with 180-character overlap); PDF pages and spreadsheet rows retain location metadata.
- BM25 ranks chunks using words in the question. The four highest-scoring matching chunks become evidence. This is lexical retrieval, **not semantic vector search**: synonyms and vague questions may not match. Use terms appearing in your documents.
- Both processors run in Web Workers: WebLLM uses WebGPU; Transformers.js uses ONNX Runtime WASM on the CPU. The CPU worker uses a single WASM thread, so it does not require cross-origin isolation or a GPU. CPU prompts are limited to 4,096 tokens and answers to 256 new tokens; overly long prompts produce an explicit error. Stop generation interrupts decoding between tokens (the current inference step may take time).
- Only retrieved excerpts and the current question enter the model prompt. Saved chat history is displayed but is not model conversational memory; each question should be self-contained.
- Prompts ask the model to answer only from evidence and cite `[1]`, `[2]`, etc. Small local models can still hallucinate or mis-cite. Evidence cards show retrieved passages, not independently verified claims.
- Documents (extracted text, chunks, metadata, content fingerprint) and conversations (including evidence snapshots) are stored in IndexedDB. Original file bytes are not retained. No documents or prompts are sent to model hosts.
- The production service worker caches the app, parsers, fonts, and PDF assets. CPU WASM support files are served locally and cached on first model load. CPU model files are saved as blobs in a separate IndexedDB database (`papertrail-cpu-models`); WebLLM uses its own GPU-model cache. After a successful initial app/model load, it can work offline while the site remains accessible or its service worker serves it. Development mode is not offline-enabled. Browser storage eviction can require downloading assets/models again.

## GPU compatibility troubleshooting

If you see **No usable WebGPU adapter**, select **CPU / WASM**. VS Code/Electron's embedded browser, remote desktops, and VMs may expose the WebGPU API without providing a usable GPU adapter. A Hyper-V/Remote Display adapter is not by itself a compute GPU suitable for WebLLM. For GPU mode, try the same URL in standalone Chrome/Edge on a GPU-capable computer, enable hardware acceleration, and update its graphics driver. Browser/site storage is profile-specific; moving to another browser does not automatically transfer documents.

## Limits and privacy

- 30 documents per workspace; 15 MB per file; 2 million extracted characters per document; 2,000 characters per question.
- Scanned PDFs require OCR before upload. Password-protected, malformed, or unreadable files produce an error. Legacy `.doc`/`.xls`, macros, OCR, and spreadsheet formula recalculation are not supported. Stored spreadsheet formula results are used where available.
- Files are deduplicated by a local SHA-256 content fingerprint.
- First-time model loading contacts public Hugging Face and WebLLM runtime hosts; those hosts see normal download metadata such as your IP, **not your documents/questions**. Installation downloads npm packages. There is no analytics or remote font loading.
- Data is local, **not encrypted**. Anyone with access to your browser profile or this site's storage can read it. Do not use a shared browser profile for sensitive documents.
- Request persistent storage from settings to reduce eviction risk. Browsers can deny the request. Clearing browser site data or using private browsing can remove your workspace.
- Removing a document removes it from future retrieval but keeps historical answers and evidence. **Clear documents & conversations** deletes all workspace data with confirmation; model caches remain. To remove model caches too, clear site data in browser settings.
- ExcelJS's UUID dependency is overridden to a compatible patched version; ExcelJS uses its unchanged `v4` API. Workbox's build-time glob dependency is also overridden to a patched release. Dependency updates should run XLSX and offline browser tests.
- Transformers.js's Node-only image-processing dependency, Sharp, is overridden to a patched version. Sharp is not included in the browser inference worker.

## Validation

```powershell
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

The browser suite uses the production preview and checks imports, retrieval, persistence, selection, removal, unsupported files, mobile layout, offline operation, and GPU preflight failure. Unit tests cover GPU/CPU progress, streaming, cancellation requests, worker failures, and retries.

To additionally run the real CPU inference/offline-cache integration test (downloads about 390 MB; may take several minutes):

```powershell
$env:RUN_CPU_AI = '1'
npm run test:e2e -- cpu-inference
```

Actual GPU inference requires a compatible device and the explicit model download.
