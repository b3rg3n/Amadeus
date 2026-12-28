import { useEffect, useRef } from 'react';
import type { Session } from '../../shared/workspace';
import type { useCloudIndex } from './use-cloud-index';
import type { useWorkspace } from './use-workspace';
import type { useAttachments } from './use-attachments';
import type { useDictation } from './use-dictation';

interface ChatSyncOptions {
  cloudOwner?: string;
  session?: Session;
  sessionAction: boolean;
  draft: string;
  cloud: ReturnType<typeof useCloudIndex>;
  history: ReturnType<typeof useWorkspace>;
  attachments: ReturnType<typeof useAttachments>;
  dictation: ReturnType<typeof useDictation>;
}

export function useChatSync({ cloudOwner, session, sessionAction, draft, cloud, history, attachments, dictation }: ChatSyncOptions) {
  const attempted = useRef(''), titleAttempt = useRef('');
  const remoteSession = cloud.linked(session);
  useEffect(() => {
    if (!session || !remoteSession || !cloudOwner || sessionAction || history.busy || history.runningId ||
        draft || attachments.files.length || attachments.loading || dictation.phase !== 'idle' || cloud.failed) return;
    const status = cloud.status(session);
    if (cloud.blocked(session)) return;
    const { expectedTitle, revision, id } = remoteSession;
    const baseline = `agreed-title:${cloudOwner}:${session.id}:${id}`;
    const key = `${baseline}:${revision}`;
    if (expectedTitle === session.title) {
      if (localStorage.getItem(baseline) !== expectedTitle) localStorage.setItem(baseline, expectedTitle);
    } else if (localStorage.getItem(baseline) === session.title && titleAttempt.current !== key) {
      titleAttempt.current = key;
      void history.renameSession(session.id, expectedTitle);
      return;
    }
    const head = status?.head ?? (!status?.waiting && !status?.error && remoteSession.lastRunId === session.turns.at(-1)?.runId &&
      (session.appliedFeed?.owner !== cloudOwner || session.appliedFeed.revision !== revision)
      ? { id, revision, syncKey: session.syncKey ?? session.id } : undefined);
    if (head && attempted.current !== key) {
      attempted.current = key;
      void history.pull(cloudOwner, head, session);
    }
  }, [cloudOwner, session, remoteSession?.revision, sessionAction, history.busy, history.runningId,
    draft, attachments.files.length, attachments.loading, dictation.phase, cloud.failed, cloud.checked]);

  return function reloadCloud() {
    attempted.current = '';
    cloud.reload();
  };
}
