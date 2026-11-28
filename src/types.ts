export interface Chunk {
  id: string;
  text: string;
  location: string;
}

export interface DocumentRecord {
  id: string;
  name: string;
  size: number;
  type: string;
  fingerprint: string;
  addedAt: number;
  chunks: Chunk[];
}

export interface Source {
  documentId: string;
  documentName: string;
  chunkId: string;
  location: string;
  text: string;
  score: number;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: Source[];
  mode?: 'sources' | 'ai';
}

export interface Conversation {
  id: string;
  title: string;
  updatedAt: number;
  messages: Message[];
}
