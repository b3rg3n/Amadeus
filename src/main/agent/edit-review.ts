import { randomUUID } from 'node:crypto';
import { UnsavedConflict } from '../editor/sync';
import type { RunIdentity } from '../../shared/chat';
import type { EditDecision, EditOutcome } from '../../shared/edit-preview';
import { EditConflictError, type ProjectTools, type PreparedEdit } from '../project-tools';
import type { AgentContext } from './types';

export class EditReview {
  private pendingEdit?: { name: 'delete_file' | 'move_file' | 'create_directory' | 'create_file' | 'propose_edit'; ids: RunIdentity; proposalId: string; resolve: (decision: EditDecision['decision']) => void };

  constructor(
    private readonly emit: AgentContext['emit'],
    private readonly activity: AgentContext['activity'],
    private readonly invokeTool: AgentContext['invokeTool'],
  ) {}

  decideEdit(input: EditDecision): void {
    const pending = this.pendingEdit;
    if (!pending || pending.proposalId !== input.proposalId || pending.ids.sessionId !== input.sessionId || pending.ids.runId !== input.runId) {
      throw new Error('Предложение больше не активно');
    }
    this.invokeTool(input, pending.name, () => {
      this.pendingEdit = undefined;
      pending.resolve(input.decision);
    });
  }

  async review(ids: RunIdentity, edit: PreparedEdit, tools: ProjectTools, signal: AbortSignal, autoApprove: boolean) {
    signal.throwIfAborted();
    if ('deletion' in edit) autoApprove = false;
    const proposalId = randomUUID();
    let abort: () => void = () => {};
    try {
      if (autoApprove) this.activity(ids, `Правка одобрена автоматически: ${edit.preview.path.slice(0, 800)}`);
      const decision = autoApprove ? 'approve' : await new Promise<EditDecision['decision']>((resolve, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        this.pendingEdit = { name: 'deletion' in edit ? 'delete_file' : 'source' in edit ? 'move_file' : 'original' in edit ? 'propose_edit' : edit.preview.directories ? 'create_directory' : 'create_file', ids, proposalId, resolve };
        const versions = 'original' in edit ? { before: edit.original.text, after: edit.replacement } : undefined;
        this.emit({ ...ids, type: 'editPreview', preview: { proposalId, ...edit.preview, versions } });
      });
      signal.throwIfAborted();
      let outcome: EditOutcome = 'rejected';
      if (decision === 'approve') {
        try {
          await tools.applyEdit(edit, signal);
          outcome = 'applied';
        } catch (error) {
          signal.throwIfAborted();
          if (error instanceof UnsavedConflict) {
            this.activity(ids, error.message.slice(0, 900));
            this.emit({ ...ids, type: 'editOutcome', path: edit.preview.path, outcome: 'conflict' });
            return { status: 'conflict', path: edit.preview.path, error: error.message,
              ...('deletion' in edit ? { deleted: false } : 'source' in edit ? { moved: false, destination: edit.preview.destination }
                : 'parent' in edit ? { created: false } : { applied: false }) };
          }
          outcome = error instanceof EditConflictError ? 'conflict' : 'failed';
        }
      }
      this.emit({ ...ids, type: 'editOutcome', path: edit.preview.path, outcome });
      if ('deletion' in edit) return { status: outcome, deleted: outcome === 'applied', path: edit.preview.path };
      if ('source' in edit) return { status: outcome, moved: outcome === 'applied', path: edit.preview.path, destination: edit.preview.destination };
      if ('parent' in edit) return { status: outcome, created: outcome === 'applied', path: edit.preview.path };
      return { status: outcome, applied: outcome === 'applied',
        ...(outcome === 'conflict' && { message: 'The file changed after preview. Read it again and propose a new diff.' }) };
    } finally {
      signal.removeEventListener('abort', abort);
      if (this.pendingEdit?.proposalId === proposalId) this.pendingEdit = undefined;
    }
  }
}
