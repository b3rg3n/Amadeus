export type TerminalCommand = { id: string } & (
  | { action: 'start'; projectId: string; cols: number; rows: number }
  | { action: 'resize'; cols: number; rows: number }
  | { action: 'write'; data: string }
  | { action: 'ack'; length: number }
  | { action: 'close' }
);
export type TerminalEvent = { id: string } & ({ data: string } | { exitCode: number });
