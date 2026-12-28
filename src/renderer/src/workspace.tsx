import { useState, type ReactNode, type RefObject } from 'react';
import type { useAttachments } from './use-attachments';

interface WorkspaceProps {
  workspaceRef: RefObject<HTMLElement | null>;
  messageInput: RefObject<HTMLTextAreaElement | null>;
  attachments: ReturnType<typeof useAttachments>;
  session: boolean;
  empty: boolean;
  children: ReactNode;
}

export function Workspace({ workspaceRef, messageInput, attachments, session, empty, children }: WorkspaceProps) {
  const [draggingFiles, setDraggingFiles] = useState(false);

  return (
    <main ref={workspaceRef} className="workspace" aria-labelledby="session-title" data-empty={empty || undefined} data-file-drag={draggingFiles || undefined}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files') || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        const canAttach = Boolean(session && !attachments.loading);
        event.dataTransfer.dropEffect = canAttach ? 'copy' : 'none';
        setDraggingFiles(canAttach);
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDraggingFiles(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files') || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        setDraggingFiles(false);
        if (!session || attachments.loading) return;
        void attachments.add(Array.from(event.dataTransfer.files));
        messageInput.current?.focus();
      }}
      onPaste={(event) => {
        if (!session || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        const files = Array.from(event.clipboardData.files);
        if (files.length) {
          event.preventDefault();
          void attachments.add(files);
          messageInput.current?.focus();
        } else if (!event.clipboardData.types.includes('text/plain') || event.clipboardData.types.includes('Files')) {
          void attachments.add();
        }
      }}
    >
      {children}
    </main>
  );
}
