import { useLayoutEffect, useRef, useState } from 'react';
import type { Bundle } from '../../shared/artifacts';

export function ArtifactView({sessionId, owner, value, close, library}: {
  sessionId:string; owner?:string; value:Bundle; close:()=>void; library:()=>void;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const [refresh, restart] = useState(0);
  const [full, expand] = useState(false);
  const [message, status] = useState('');
  useLayoutEffect(() => {
    const el = slot.current!;
    const token = crypto.randomUUID();
    const scope = {sessionId, owner, token};
    let live = true, previous = '';
    status('Открываем…');
    const failed = () => { if (live) status('Не удалось открыть. Нажми ↻ для повтора.'); };
    void window.amadeus.artifact({...scope, op:'preview', value}).then(() => { if (live) status(''); }).catch(failed);
    function sync() {
      const {x,y,width,height} = el.getBoundingClientRect();
      const blocked = (window.innerWidth <= 900 && document.querySelector('.sidebar:not([inert])')) || document.querySelector('dialog[open], :popover-open, [data-native-dialog-open], .dialog-layer:not(:empty)');
      const rect = blocked ? null : {x,y,width,height};
      const key = JSON.stringify(rect);
      if (previous === key) return;
      previous = key;
      void window.amadeus.artifact({...scope, op:'bounds', rect}).catch(failed);
    }
    const resize = new ResizeObserver(sync);
    resize.observe(el);
    const changes = new MutationObserver(sync);
    changes.observe(document.body, {subtree:true, childList:true, attributes:true, attributeFilter:['open','data-native-dialog-open','class','inert']});
    document.addEventListener('toggle', sync, true);
    window.addEventListener('resize', sync);
    sync();
    return () => {
      live = false;
      resize.disconnect(); changes.disconnect();
      document.removeEventListener('toggle', sync, true);
      window.removeEventListener('resize', sync);
      void window.amadeus.artifact({...scope, op:'close'}).catch(() => {});
    };
  }, [sessionId,owner,value,refresh]);
  return <aside className={'art-view' + (full ? ' art-wide' : '')}>
    <header><strong title={value.name}>◇　{value.name}</strong>
      <button title="Артефакты и версии" onClick={library}>⋯</button>
      <button title="Перезапустить" onClick={() => restart(n=>n+1)}>↻</button>
      <button title={full ? 'Показать чат' : 'Развернуть'} onClick={() => expand(!full)}>{full ? '◧' : '⛶'}</button>
      <button aria-label="Закрыть предпросмотр" onClick={close}>×</button>
    </header>
    <div ref={slot} role="status">{message}</div>
  </aside>;
}
