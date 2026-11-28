import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown, ArrowUp, BookOpen, Check, ChevronDown, FileText, HardDrive,
  Leaf, LoaderCircle, Menu, MessageSquare, Plus, Search, ShieldCheck,
  Sparkles, Square, Trash2, Upload, X,
} from 'lucide-react';
import { LocalAI, type AIBackend } from './ai';
import { MAX_DOCUMENTS, parseDocument } from './documents';
import { retrieve } from './retrieval';
import { clearWorkspace, deleteDocument, loadWorkspace, saveConversation, saveDocuments } from './storage';
import type { Conversation, DocumentRecord, Message, Source } from './types';

const suggestions = [
  { icon: Search, title: 'Find a specific answer', prompt: 'What are the key requirements in these documents?' },
  { icon: BookOpen, title: 'Connect the dots', prompt: 'What common topics appear across these documents?' },
  { icon: FileText, title: 'Make sense of the details', prompt: 'What important dates and deadlines are mentioned?' },
];

function readableSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function SourceCards({ sources }: { sources: Source[] }) {
  return <div className="sources">
    <span className="sources-label"><BookOpen size={13} /> Retrieved evidence</span>
    {sources.map((source, index) => <details key={source.chunkId} className="source-card">
      <summary><span className="source-number">{index + 1}</span><span className="source-name">{source.documentName}<small>{source.location}</small></span><ChevronDown size={14} /></summary>
      <p>{source.text}</p>
    </details>)}
  </div>;
}

export default function App() {
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [input, setInput] = useState('');
  const [ready, setReady] = useState(false);
  const [working, setWorking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState('');
  const [error, setError] = useState('');
  const [modelState, setModelState] = useState<'idle' | 'loading' | 'ready'>('idle');
  const [modelProgress, setModelProgress] = useState('');
  const [backend, setBackend] = useState<AIBackend>('cpu');
  const [mode, setMode] = useState<'sources' | 'ai'>('sources');
  const [streaming, setStreaming] = useState<Message | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 760px)').matches);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [persistentStorage, setPersistentStorage] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const modal = useRef<HTMLElement>(null);
  const ai = useRef(new LocalAI());
  const operationLock = useRef(false);
  const cancelled = useRef(false);
  const activeConversation = conversations.find(conversation => conversation.id === activeId);
  const messages = activeConversation?.messages ?? [];
  const busy = working || uploading || !ready;
  const indexedChunks = documents.reduce((sum, document) => sum + document.chunks.length, 0);

  useEffect(() => {
    let mounted = true;
    loadWorkspace().then(workspace => {
      if (!mounted) return;
      setDocuments(workspace.documents);
      setSelected(new Set(workspace.documents.map(document => document.id)));
      setConversations(workspace.conversations);
      setActiveId(workspace.conversations[0]?.id ?? null);
      setReady(true);
    }).catch(reason => {
      if (mounted) setError(`Could not open browser storage: ${errorText(reason)}. Allow site storage and reload to continue.`);
    });
    if (navigator.storage?.persisted) {
      navigator.storage.persisted().then(value => { if (mounted) setPersistentStorage(value); })
        .catch(reason => { if (mounted) setError(`Could not check persistent storage: ${errorText(reason)}`); });
    }
    const engine = ai.current;
    return () => { mounted = false; engine.dispose(); };
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 760px)');
    const update = () => setIsMobile(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: streaming ? 'instant' : 'smooth' });
  }, [messages.length, streaming]);

  useEffect(() => {
    if (!settingsOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => Array.from(modal.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)') ?? []);
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSettingsOpen(false);
      if (event.key !== 'Tab') return;
      const elements = focusable();
      const first = elements[0];
      const last = elements.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previousFocus?.focus(); };
  }, [settingsOpen]);

  async function persistChat(conversation: Conversation) {
    await saveConversation(conversation);
    setConversations(previous => [conversation, ...previous.filter(item => item.id !== conversation.id)]);
    setActiveId(conversation.id);
  }

  async function upload(files: FileList | File[]) {
    if (operationLock.current || !ready) return;
    operationLock.current = true;
    setUploading(true);
    setError('');
    const imported: DocumentRecord[] = [];
    const failures: string[] = [];
    try {
      for (const file of Array.from(files)) {
        if (documents.length + imported.length >= MAX_DOCUMENTS) {
          failures.push(`Workspace limit: ${MAX_DOCUMENTS} documents. Remove a document before adding more.`);
          break;
        }
        setUploadProgress(`Indexing ${file.name}...`);
        try {
          const document = await parseDocument(file);
          if ([...documents, ...imported].some(item => item.fingerprint === document.fingerprint)) {
            failures.push(`${file.name}: this content is already indexed.`);
            continue;
          }
          await saveDocuments([document]);
          imported.push(document);
        } catch (reason) {
          failures.push(errorText(reason));
        }
      }
      setDocuments(previous => [...previous, ...imported]);
      setSelected(previous => new Set([...previous, ...imported.map(document => document.id)]));
      if (failures.length) setError(failures.join('\n'));
    } finally {
      operationLock.current = false;
      setUploading(false);
      setUploadProgress('');
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function removeDocument(document: DocumentRecord) {
    if (operationLock.current) return;
    operationLock.current = true;
    setUploading(true);
    try {
      await deleteDocument(document.id);
      setDocuments(previous => previous.filter(item => item.id !== document.id));
      setSelected(previous => { const next = new Set(previous); next.delete(document.id); return next; });
    } catch (reason) {
      setError(`Could not remove document: ${errorText(reason)}`);
    } finally {
      operationLock.current = false;
      setUploading(false);
    }
  }

  async function send(question = input.trim()) {
    if (!question || operationLock.current || !ready) return;
    if (question.length > 2000) { setError('Please keep questions under 2,000 characters.'); return; }
    const scope = documents.filter(document => selected.has(document.id));
    if (!scope.length) { setError('Upload and select at least one document first.'); return; }
    if (mode === 'ai' && modelState !== 'ready') { setSettingsOpen(true); return; }
    operationLock.current = true;
    cancelled.current = false;
    setWorking(true);
    setError('');
    const userMessage: Message = { id: crypto.randomUUID(), role: 'user', content: question };
    const conversation: Conversation = {
      id: activeConversation?.id ?? crypto.randomUUID(),
      title: activeConversation?.title ?? question.slice(0, 54),
      updatedAt: Date.now(),
      messages: [...messages, userMessage],
    };
    try {
      await persistChat(conversation);
      setInput('');
      const sources = retrieve(question, scope);
      const response: Message = { id: crypto.randomUUID(), role: 'assistant', content: '', sources, mode };
      if (!sources.length) {
        response.content = 'I could not find matching passages in the selected documents. Try using specific names, terms, or phrases from your files, or select more documents.';
      } else if (mode === 'sources') {
        response.content = 'Here are the passages most relevant to your question. Open the evidence cards below to read them.\n\nSources only mode retrieves exact document text; it does not generate an AI answer. Enable Local AI to turn these passages into a cited answer.';
      } else {
        response.content = await ai.current.answer(question, sources, content => {
          setStreaming({ ...response, content });
        });
        if (cancelled.current) response.content += '\n\n[Generation stopped by you.]';
      }
      await persistChat({ ...conversation, updatedAt: Date.now(), messages: [...conversation.messages, response] });
    } catch (reason) {
      setError(`Could not complete the answer: ${errorText(reason)}. Your saved messages remain available.`);
    } finally {
      operationLock.current = false;
      setStreaming(null);
      setWorking(false);
    }
  }

  async function loadModel() {
    if (modelState !== 'idle') return;
    setModelState('loading');
    setError('');
    setModelProgress('Preparing local model...');
    try {
      await ai.current.load(setModelProgress, backend);
      setModelState('ready');
      setMode('ai');
    } catch (reason) {
      setModelState('idle');
      setError(`Local AI could not start: ${errorText(reason)}`);
    }
  }

  async function requestPersistence() {
    try {
      if (!navigator.storage?.persist) throw new Error('This browser does not support persistent storage requests.');
      const granted = await navigator.storage.persist();
      setPersistentStorage(granted);
      if (!granted) setError('The browser did not grant persistent storage. Your data is still saved, but may be evicted when storage is low.');
    } catch (reason) { setError(errorText(reason)); }
  }

  async function eraseWorkspace() {
    if (operationLock.current) return;
    operationLock.current = true;
    setUploading(true);
    try {
      await clearWorkspace();
      setDocuments([]);
      setSelected(new Set());
      setConversations([]);
      setActiveId(null);
      setConfirmClear(false);
      setSettingsOpen(false);
      setError('');
    } catch (reason) { setError(`Could not clear workspace: ${errorText(reason)}`); }
    finally { operationLock.current = false; setUploading(false); }
  }

  function newChat() {
    setActiveId(null);
    setInput('');
    setError('');
    setSidebarOpen(false);
  }

  return <div className="app">
    {sidebarOpen && <button className="sidebar-backdrop" aria-label="Close sidebar" onClick={() => setSidebarOpen(false)} />}
    <aside className={`sidebar ${sidebarOpen ? 'is-open' : ''}`} inert={isMobile && !sidebarOpen}>
      <button className="icon-button mobile-sidebar-close" aria-label="Close sidebar panel" onClick={() => setSidebarOpen(false)}><X size={20} /></button>
      <a className="brand" href="#" onClick={event => { event.preventDefault(); if (!busy) newChat(); }}>
        <span className="brand-icon"><BookOpen size={21} strokeWidth={1.8} /></span>
        <span>papertrail<span className="brand-dot">.</span></span>
      </a>
      <button className="new-chat" disabled={busy} onClick={newChat}><Plus size={17} /> New conversation <span>+</span></button>
      <div className="library-heading"><span>YOUR LIBRARY</span><span className="count">{documents.length}</span></div>
      <button className={`upload-zone ${dragging ? 'dragging' : ''}`} disabled={busy}
        onClick={() => fileInput.current?.click()}
        onDragOver={event => { event.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => { event.preventDefault(); setDragging(false); void upload(event.dataTransfer.files); }}>
        {uploading ? <LoaderCircle className="spin" size={22} /> : <Upload size={22} />}
        <strong>{uploading ? 'Adding to your library' : 'Drop your documents here'}</strong>
        <span>{uploading ? uploadProgress : 'or click to browse files'}</span>
        <small>PDF, DOCX, TXT, MD, XLSX, CSV · 15 MB/file</small>
      </button>
      <input ref={fileInput} type="file" accept=".pdf,.docx,.txt,.md,.xlsx,.csv" multiple hidden
        aria-label="Upload documents" onChange={event => { if (event.target.files) void upload(event.target.files); }} />
      <div className="document-list">
        {documents.length ? <>
          <div className="selection-note">Checked documents are used for answers</div>
          {documents.map(document => <div key={document.id} className={`document-row ${selected.has(document.id) ? 'selected' : ''}`}>
            <label>
              <input type="checkbox" aria-label={`Use ${document.name}`} checked={selected.has(document.id)} disabled={busy}
                onChange={() => setSelected(previous => {
                  const next = new Set(previous);
                  if (next.has(document.id)) next.delete(document.id); else next.add(document.id);
                  return next;
                })} />
              <FileText size={19} className="document-icon" />
              <span className="document-info"><strong title={document.name}>{document.name}</strong><small>{readableSize(document.size)} · {document.chunks.length} chunks <span className="indexed-dot" /> Indexed</small></span>
            </label>
            <button className="icon-button remove-doc" title={`Remove ${document.name} from index (chat history remains)`} aria-label={`Remove ${document.name}`} disabled={busy} onClick={() => void removeDocument(document)}><X size={14} /></button>
          </div>)}
        </> : <div className="library-empty"><FileText size={26} /><p>A little knowledge goes a long way.</p><span>Add your first document to get started.</span></div>}
      </div>
      {conversations.length > 0 && <div className="history">
        <div className="library-heading"><span>RECENT CONVERSATIONS</span></div>
        {conversations.slice(0, 8).map(conversation => <button key={conversation.id} disabled={busy}
          className={`history-item ${activeId === conversation.id ? 'active' : ''}`}
          onClick={() => { setActiveId(conversation.id); setSidebarOpen(false); setInput(''); }}>
          <MessageSquare size={14} /><span>{conversation.title}</span>
        </button>)}
      </div>}
      <div className="sidebar-bottom">
        <div className="storage-line"><HardDrive size={15} /><span>Saved in this browser</span><span>{indexedChunks} chunks</span></div>
        <button className="privacy-card" onClick={() => setSettingsOpen(true)}><ShieldCheck size={21} /><span><strong>Your files stay yours</strong><small>Local processing. No document uploads.</small></span><ChevronDown size={14} /></button>
      </div>
    </aside>

    <main className="main">
      <header className="topbar">
        <div className="workspace-title"><button className="icon-button mobile-menu" aria-label="Open sidebar" onClick={() => setSidebarOpen(true)}><Menu size={20} /></button><span>Personal workspace</span><span className="header-divider">/</span><strong>{activeConversation ? 'Document chat' : 'New conversation'}</strong></div>
        <button className="model-button" onClick={() => setSettingsOpen(true)}>
          <span className={`status-dot ${modelState === 'ready' ? 'online' : ''}`} />
          {mode === 'ai' && modelState === 'ready' ? (backend === 'cpu' ? 'CPU AI ready' : 'GPU AI ready') : 'Sources only'}
          <ChevronDown size={14} />
        </button>
      </header>
      {error && <div className="error-banner" role="alert"><span>{error}</span><button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={16} /></button></div>}
      <div className={`chat-scroll ${messages.length ? 'has-messages' : ''}`}>
        {!messages.length ? <section className="welcome">
          <div className="welcome-badge"><Leaf size={14} /> A quieter way to find answers</div>
          <div className="hero-icon"><BookOpen size={38} strokeWidth={1.4} /><span><Sparkles size={16} /></span></div>
          <h1>Your documents.<br /><em>A world of answers.</em></h1>
          <p>Bring your notes, reports, and big ideas.<br />Ask a question. Find clarity. Keep it all on your device.</p>
          <div className="steps"><span><span className="step-number">1</span> Add documents</span><span className="step-line" /><span><span className="step-number">2</span> Ask anything</span><span className="step-line" /><span><span className="step-number">3</span> Follow the sources</span></div>
          <div className="suggestions">{suggestions.map(suggestion => <button key={suggestion.title} disabled={busy}
            onClick={() => { setInput(suggestion.prompt); document.getElementById('question')?.focus(); }}>
            <suggestion.icon size={20} strokeWidth={1.6} /><strong>{suggestion.title}</strong><span>{suggestion.prompt}</span><ArrowUp size={15} className="suggestion-arrow" />
          </button>)}</div>
          <div className="welcome-footnote"><ShieldCheck size={14} /> No account. No cloud. Just you and your knowledge.</div>
        </section> : <div className="messages">
          {messages.map(message => <article className={`message ${message.role}`} key={message.id}>
            {message.role === 'assistant' && <div className="assistant-avatar"><BookOpen size={18} /></div>}
            <div className="message-body">{message.role === 'assistant' && <div className="assistant-heading">Papertrail <span>{message.mode === 'ai' ? 'LOCAL AI' : 'SOURCES ONLY'}</span></div>}
              <div className="message-content">{message.content}</div>
              {message.sources && message.sources.length > 0 && <SourceCards sources={message.sources} />}
            </div>
          </article>)}
          {streaming && <article className="message assistant"><div className="assistant-avatar"><BookOpen size={18} /></div><div className="message-body"><div className="assistant-heading">Papertrail <span>LOCAL AI</span></div><div className="message-content">{streaming.content}<span className="cursor" /></div></div></article>}
          {working && !streaming && <div className="thinking"><LoaderCircle className="spin" size={16} /> {mode === 'ai' ? 'Reading your documents...' : 'Finding relevant passages...'}</div>}
        </div>}
        <div ref={bottom} />
      </div>
      <div className="composer-area">
        <div className="composer-context"><span className="status-dot online" />{selected.size ? `Searching ${selected.size} selected document${selected.size === 1 ? '' : 's'}` : 'Add a document to start your conversation'}<span className="context-right"><HardDrive size={12} /> Browser-local</span></div>
        <form className="composer" onSubmit={event => { event.preventDefault(); void send(); }}>
          <textarea id="question" aria-label="Ask your documents" placeholder="What would you like to know about your documents?" value={input} maxLength={2000} rows={2} disabled={!ready || working}
            onChange={event => setInput(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
            }} />
          <div className="composer-toolbar"><button type="button" className="attach-button" title="Add documents" disabled={busy} onClick={() => fileInput.current?.click()}><Plus size={19} /><span>Add documents</span></button>
            <div className="send-controls"><span>Shift + Enter for a new line</span>{working
              ? <button type="button" className="send-button" aria-label="Stop generation" onClick={() => { cancelled.current = true; ai.current.stop(); }}><Square size={16} /></button>
              : <button type="submit" className="send-button" aria-label="Send question" disabled={busy || !input.trim() || !selected.size}><ArrowUp size={20} /></button>}
            </div>
          </div>
        </form>
        <div className="composer-disclaimer">{mode === 'ai' ? 'AI can make mistakes. Always check the document sources.' : 'Sources only uses keyword retrieval. Enable Local AI for generated answers.'}<button onClick={() => setSettingsOpen(true)}>Local AI settings <ArrowDown size={11} /></button></div>
      </div>
    </main>

    {settingsOpen && <div className="modal-backdrop" onClick={() => { if (modelState !== 'loading') setSettingsOpen(false); }}>
      <section ref={modal} className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={event => event.stopPropagation()}>
        <div className="modal-heading"><span className="hero-icon small"><Sparkles size={24} /></span><button className="icon-button" aria-label="Close settings" onClick={() => setSettingsOpen(false)}><X size={20} /></button></div>
        <h2 id="settings-title">Your own little AI.</h2>
        <p>Generate answers entirely on this device. Choose CPU inference if your browser cannot access a GPU. Documents and questions never leave your browser.</p>
        <label className="mode-option"><input type="radio" name="backend" checked={backend === 'cpu'} disabled={working || modelState !== 'idle'} onChange={() => { setBackend('cpu'); setError(''); }} /><span><strong>CPU / WASM (no GPU required)</strong><small>SmolLM2 360M. Smaller model, slower answers; compatible with many VMs and embedded browsers.</small></span></label>
        <label className="mode-option"><input type="radio" name="backend" checked={backend === 'webgpu'} disabled={working || modelState !== 'idle'} onChange={() => { setBackend('webgpu'); setError(''); }} /><span><strong>GPU / WebGPU</strong><small>Llama 3.2 1B. Faster on a compatible GPU with shader-f16 support.</small></span></label>
        <div className="model-notice"><HardDrive size={18} /><span>{backend === 'cpu'
          ? 'The first CPU load downloads about 390 MB of model weights, plus tokenizer and WASM runtime files. No GPU or separate server is needed. Initialization and answers can take time; sufficient system memory is still required.'
          : 'The first GPU load downloads roughly 0.9 GB of model weights plus runtime files. Use standalone Chrome or Edge with hardware acceleration and a compatible GPU. The WebGPU API alone does not guarantee GPU access.'} Later loads reuse the browser cache.</span></div>
        {modelState === 'ready' && <button className="secondary-button" disabled={working} onClick={() => {
          ai.current.dispose(); setModelState('idle'); setMode('sources'); setModelProgress(''); setError('');
        }}>Unload model / change processor</button>}
        <label className="mode-option"><input type="radio" name="mode" checked={mode === 'sources'} onChange={() => setMode('sources')} disabled={working} /><span><strong>Sources only</strong><small>Instant keyword search with exact source excerpts. No AI download.</small></span></label>
        <label className="mode-option"><input type="radio" name="mode" checked={mode === 'ai'} onChange={() => setMode('ai')} disabled={working || modelState !== 'ready'} /><span><strong>Local AI answers</strong><small>Generate a cited answer from retrieved excerpts.</small></span>{modelState === 'ready' && <Check size={18} />}</label>
        {modelState !== 'ready' && <button className="primary-button" disabled={modelState === 'loading'} onClick={() => void loadModel()}>{modelState === 'loading' ? <LoaderCircle className="spin" size={17} /> : <ArrowDown size={17} />}{modelState === 'loading' ? 'Loading local AI...' : 'Download & enable local AI'}</button>}
        {modelState === 'loading' && <p className="model-progress" role="status">{modelProgress}</p>}
        {error.startsWith('Local AI') && <p className="model-error">{error}</p>}
        <div className="settings-section"><h3>Browser storage</h3><p>Documents, extracted text, and conversations are saved in IndexedDB for this browser and site. Removing a document from the index does not erase existing chat excerpts. Clearing site data removes everything, including cached models. Private browsing is temporary.</p>
          <button className="secondary-button" disabled={persistentStorage} onClick={() => void requestPersistence()}><ShieldCheck size={15} />{persistentStorage ? 'Persistent storage enabled' : 'Request persistent storage'}</button>
        </div>
        {confirmClear ? <div className="clear-confirm"><p>Delete all indexed documents and chat history? This cannot be undone. Downloaded model caches will remain.</p><button className="danger-button" disabled={busy} onClick={() => void eraseWorkspace()}>Yes, delete workspace data</button><button className="secondary-button" onClick={() => setConfirmClear(false)}>Cancel</button></div>
          : <button className="clear-button" disabled={busy} onClick={() => setConfirmClear(true)}><Trash2 size={14} /> Clear documents & conversations</button>}
      </section>
    </div>}
  </div>;
}
