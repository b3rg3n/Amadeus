import { ArtifactView } from './artifact-view';
import type { Session } from '../../shared/workspace';
import { Library } from './artifact-library';
import { useEffect, useRef, useState } from 'react';
import { type Book, type Bundle } from '../../shared/artifacts';

export function useArtifacts(session: Session | undefined, open: (chat:Session)=>Promise<boolean>, collapse:()=>void, owner: string | undefined, running?: string | null) {
  const sessionId = session?.id;
  const [view, display] = useState<{scope:string; value:Bundle; version?:number}>();
  const scope = `${owner}:${sessionId}`;
  const active = useRef(scope);
  active.current = scope;
  const [cache, update] = useState<{ scope: string; rows: Book[] }>();
  const rows = cache?.scope === scope ? cache.rows : [];
  const [target, show] = useState<{ scope: string; error?: string }>();
  const [error, fail] = useState(false);
  useEffect(() => {
    let live = true;
    fail(false);
    display(prev => prev?.scope === scope ? prev : undefined);
    show(prev => prev?.scope === scope ? prev : undefined);
    if (sessionId) void window.amadeus.artifact({ sessionId, owner, op: 'list' }).then(({ books }) => {
      if (live && books) update({ scope, rows: books });
    }).catch(() => { if (live) fail(true); });
    return () => { live = false; };
  }, [sessionId, owner, running, scope]);
  async function launch(id:string, op:'focus'|'import'='focus', version?:number) {
    if (!sessionId || running) return;
    try {
      const {chat,books} = await window.amadeus.artifact({sessionId,owner,op,id});
      if (!chat || !books?.length || active.current !== scope) return;
      const b = books[0];
      const result = version !== undefined ? b.versions.find(v=>v.date === version) : b.draft ?? b.versions[0];
      if (!result) throw Error();
      if (chat.id !== sessionId && !await open(chat)) return;
      const next = `${owner}:${chat.id}`;
      update({scope:next,rows:books});
      show(undefined); collapse(); display({scope:next,value:result.value,version});
    } catch { show({scope,error:'Не удалось открыть чат артефакта.'}); }
  }
  const last = session?.turns.at(-1);
  const previousRun = useRef(running);
  useEffect(() => {
    const ended = previousRun.current === sessionId && !running;
    previousRun.current = running;
    if (!ended || !sessionId || last?.status !== 'done') return;
    void window.amadeus.artifact({op:'list',sessionId,owner}).then(({books})=>{
      const made = books?.filter(b=>b.draft?.runId === last.runId);
      if (!made?.length || active.current !== scope) return;
      if (session?.artifactChat) {
        display(prev => prev?.scope === scope ? {scope,value:made[0].draft!.value} : prev);
      } else if (made.length === 1) {
        void window.amadeus.artifact({sessionId,owner,op:'focus',id:made[0].id}).then(({chat})=>{
          if (chat && active.current === scope) void open(chat);
        }).catch(()=>fail(true));
      }
    }).catch(()=>fail(true));
  }, [running,scope]);
  const library = () => {display(undefined); show({scope});};
  return {
    button: <button type="button" disabled={!sessionId} onClick={library}>◇ Артефакты · {error ? 'ошибка' : rows.length}</button>,
    shortcut: session?.artifactChat && !view && rows[0] && <button disabled={!!running} onClick={()=>void launch(rows[0].id)}>◇ Открыть</button>,
    cards: (runId:string) => rows.map(b=> {
      const result = b.draft?.runId === runId ? b.draft : b.versions.find(v=>v.runId === runId);
      if (!result) return null;
      return <button disabled={!!running} type="button" key={b.id} className="artifact-card" title="Открыть чат и результат"
        onClick={() => void launch(b.id)}>◇ {result.value.name} · Открыть ↗</button>;
    }),
    panel: sessionId && view?.scope === scope ? <ArtifactView sessionId={sessionId} owner={owner} value={view.value} close={()=>display(undefined)} library={library}/> : sessionId && target?.scope === scope && <Library dedicated={!!session?.artifactChat} launch={launch} running={running} key={scope} sessionId={sessionId} owner={owner} rows={rows}
      error={target.error || (error ? 'Не удалось загрузить список.' : '')}
      update={books => update({ scope, rows: books })} close={() => show(undefined)} />,
  };
}
