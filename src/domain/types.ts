export type NodeKind = 'text' | 'card' | 'image' | 'video' | 'pdf';
export type DocumentKind = 'map' | 'network';
export type CardBodyVariant = 'brief' | 'full';
export type NetworkNodeColor = 'green' | 'orange' | 'red' | 'purple';
export type QuestionDifficulty = 'basic' | 'medium' | 'deep';
export type QuestionMastery = 'todo' | 'learning' | 'mastered';
export type SrsCardPhase = 'new' | 'learning' | 'review' | 'relearning';
export type SrsRating = 'again' | 'hard' | 'good' | 'easy';
export interface SrsCardState {
  state: SrsCardPhase;
  stability: number;
  difficulty: number;
  dueAt: number;
  lastReviewedAt?: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  step: number;
  introducedOn?: string;
}
export type Side = 'left' | 'right';
export interface RichNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: RichNode[];
}
export interface NetworkEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
}
export interface MindNode {
  id: string;
  kind: NodeKind;
  parentId: string | null;
  extraParentIds?: string[];
  childIds: string[];
  title: string;
  body: RichNode;
  briefBody?: RichNode;
  difficulty?: QuestionDifficulty;
  mastery?: QuestionMastery;
  createdAt?: number;
  srs?: SrsCardState;
  contentCollapsed: boolean;
  childrenCollapsed: boolean;
  side: Side;
  position: { x: number; y: number };
  preferredWidth?: number;
  assetId?: string;
  altText?: string;
  color: string;
}
export interface MindDocument {
  id: string;
  schemaVersion: number;
  docKind?: DocumentKind;
  title: string;
  rootId: string;
  revision: number;
  layoutMode: 'auto' | 'free';
  viewport: { x: number; y: number; zoom: number };
  nodes: Record<string, MindNode>;
  networkEdges?: NetworkEdge[];
  updatedAt: number;
}
export interface Asset {
  id: string;
  mime: string;
  byteSize: number;
  sha256: string;
  width: number;
  height: number;
  relativePath: string;
  thumbnailPath?: string;
  duration?: number;
  pageCount?: number;
  name: string;
}
export interface LibraryInfo {
  workspace?: LibraryWorkspace;
  defaultNodeKind?: NodeKind | null;
  startupError?: string;
  initialized: boolean;
  storagePath: string | null;
  configPath: string;
  documents: { id: string; title: string; updatedAt: number; nodeCount: number; docKind?: DocumentKind }[];
  assets: Asset[];
  recentId: string | null;
}
export const blankBody = (): RichNode => ({ type: 'doc', content: [{ type: 'paragraph' }] });
export interface LibraryWorkspace {
  folders: {id:string;name:string}[];
  documentFolders: Record<string,string>;
  openIds: string[];
}
export const uid = () => crypto.randomUUID();
