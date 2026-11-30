export const MAX_PROBLEM_IMAGE_BYTES = 5 * 1024 * 1024

export interface ExtractProblemRequest { imageDataUrl: string; hint?: string; domain?: 'polyhedron' | 'surface' }
export type ExtractProblemReply = { supported: true; statement: string; diagramNotes: string; warnings: string[] }
  | { supported: false; message: string; reason?: 'invalid-input' | 'daily-budget-exceeded' }
