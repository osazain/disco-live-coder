export const SCENE_ARCHETYPES = [
  "disco_ball",
  "neon_tunnel",
  "liquid_horizon",
  "cosmic_nebula",
  "wireframe_grid",
  "velvet_lounge",
  "custom_live",
] as const;

export type SceneArchetype = (typeof SCENE_ARCHETYPES)[number];
export type HexPalette = [string, string, string];

export interface VisualConfig {
  archetype: SceneArchetype;
  palette: HexPalette;
  intensity: number; // 0..1.5
  bloom: number; // 0..1.5
  cameraSpeed: number; // 0..2
  fogDensity: number; // 0.005..0.08
}

export interface SongSection {
  name: string; // e.g. "INTRO", "VERSE", "BUILD", "DROP", "BRIDGE", "OUTRO"
  bars: number; // e.g. 4, 8, 16
  color?: string; // Optional accent hex for TV arrangement timeline
}

export interface SceneSnapshot extends CompactSessionPayload {
  lyrics?: string[];
  sampleUrls: string[];
}

export interface SceneSlot {
  name: string;
  snapshot?: SceneSnapshot;
}

export interface SessionFrame {
  live: SceneSnapshot;
  scenes: SceneSlot[];
}

export interface SessionState {
  scenes: SceneSlot[];
  queuedScene: SceneSlot | null;
  undoStack: SessionFrame[];
  redoStack: SessionFrame[];
  sessionId: string;
  songTitle: string; // e.g. "Midnight Chrome Disco"
  genre: string; // Completely open-ended: "disco", "liquid dnb", "afrobeats", "bossa nova", etc.
  key: string; // e.g. "D minor"
  bpm: number; // 60..200
  sections: SongSection[]; // Full-song arrangement sections (empty = single loop)
  lyrics?: string[]; // Optional live lyrics rendered as 3D spatial typography inside the morphing world
  sampleUrls: string[]; // Optional extra sample pack URLs loaded into Strudel
  strudelCode: string; // Live-evaluated Strudel code (empty string = blank canvas)
  visualCode: string; // Live-evaluated Three.js 3D world code (empty = built-in archetype)
  visuals: VisualConfig;
  revision: number;
  visualRevision: number;
  lastSummary: string;
}

export interface CompactSessionPayload {
  songTitle: string;
  genre: string;
  key: string;
  bpm: number;
  sections: SongSection[];
  strudelCode: string;
  visualCode: string;
  visuals: VisualConfig;
}

export interface IntentSummary {
  action: string; // e.g. "compose.generate_harmony", "compose.set_genre", "visuals.generate_world"
  genre?: string;
  key?: string;
  bpm?: number;
  detail?: string;
}

export interface StreamEvent {
  t: string; // e.g. "12.40s"
  event: "voice.prompt" | "text.prompt" | "audio.swap" | "visual.swap" | "system.info";
  source: "gemini" | "local" | "system";
  transcript: string;
  intent?: IntentSummary;
  note?: string;
}

export interface GeminiLiveCodeResponse {
  transcript: string;
  intent: IntentSummary;
  songTitle?: string;
  genre?: string;
  key?: string;
  bpm?: number;
  sections?: SongSection[];
  lyrics?: string[];
  sampleUrls?: string[];
  strudelCode: string;
  visualCode?: string;
  visuals?: Partial<VisualConfig>;
}

export interface UsageStats {
  geminiRequests: number;
  localRequests: number;
  inputTokens: number;
  outputTokens: number;
  thoughtsTokens: number;
  estimatedUsd: number;
  lastLatencyMs: number;
  sessionCap: number;
}
