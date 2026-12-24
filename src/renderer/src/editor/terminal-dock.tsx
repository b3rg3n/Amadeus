import { useEffect, useRef, useState } from 'react';
import type { TerminalCommand } from '../../../shared/terminal';
import './terminal-dock.css';

export function TerminalDock({ projectId, visible }: { projectId: string; visible: boolean }) {
  const [expanded, expand] = useState(false);
  const [session, start] = useState('');
  const [status, setStatus] = useState('');
  const [ended, setEnded] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const focus = useRef<() => void>(() => {});
  function launch() {
    setStatus('Подключение…');
    setEnded(false);
    expand(true);
    start(crypto.randomUUID());
  }
  function toggle() {
    if (!session) launch();
    else expand(value => !value);
  }
  useEffect(() => {
    if (!visible) return;
    function hotkey(event: KeyboardEvent) {
      if (event.ctrlKey && event.code === 'Backquote' && !event.altKey && !event.repeat) {
        event.preventDefault();
        toggle();
      }
    }
    window.addEventListener('keydown', hotkey);
    return () => window.removeEventListener('keydown', hotkey);
  }, [visible, session]);
  useEffect(() => { if (expanded) focus.current(); }, [expanded]);
  useEffect(() => {
    const element = host.current;
    if (!session || !element) return;
    const id = session;
    let disposed = false, stopped = false, frame = 0;
    const cleanup: (() => void)[] = [];
    function fail(error: unknown) {
      if (disposed) return;
      stopped = true;
      setEnded(true);
      setStatus(String(error));
      void window.amadeus.terminal({ action: 'close', id }).catch(console.warn);
    }
    function send(cmd: TerminalCommand) {
      if (!disposed && !stopped) void window.amadeus.terminal(cmd).catch(fail);
    }
    async function init() {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import('@xterm/xterm'), import('@xterm/addon-fit'), import('@xterm/xterm/css/xterm.css'),
      ]);
      if (disposed) return;
      const term = new Terminal({ fontFamily: 'Consolas, monospace', fontSize: 14, scrollback: 5000,
        theme: { background: '#101114', foreground: '#e7e8ec', cursor: '#ff526e' } });
      cleanup.push(() => term.dispose());
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(element!);
      function layout() {
        if (element!.clientWidth > 40 && element!.clientHeight > 30) fit.fit();
      }
      layout();
      const observer = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(layout);
      });
      observer.observe(element!);
      cleanup.push(() => observer.disconnect());
      focus.current = () => term.focus();
      term.focus();
      cleanup.push(window.amadeus.onTerminal(event => {
        if (event.id !== id || disposed) return;
        if ('data' in event) {
          term.write(event.data, () => send({ id, action: 'ack', length: event.data.length }));
        } else {
          stopped = true;
          setEnded(true);
          setStatus(`Завершён · код ${event.exitCode}`);
        }
      }));
      term.attachCustomKeyEventHandler(event => {
        if (event.ctrlKey && event.code === 'Backquote') return false;
        return !(event.ctrlKey && event.code === 'KeyC' && term.hasSelection());
      });
      term.onResize(({ cols, rows }) => send({ id, action: 'resize', cols, rows }));
      term.onData(data => {
        for (let i = 0; i < data.length; i += 32768) send({ id, action: 'write', data: data.slice(i, i + 32768) });
      });
      await window.amadeus.terminal({ id, action: 'start', projectId, cols: term.cols, rows: term.rows });
      if (!disposed && !stopped) setStatus('PowerShell');
    }
    void init().catch(fail);
    return () => {
      disposed = true;
      focus.current = () => {};
      cancelAnimationFrame(frame);
      cleanup.reverse().forEach(fn => fn());
      void window.amadeus.terminal({ action: 'close', id }).catch(console.warn);
    };
  }, [projectId, session]);
  return <div className="terminal-dock">
    <div className="terminal-strip">
      <button aria-expanded={expanded} onClick={toggle} title="Терминал (Ctrl + `)">{expanded ? '▾' : '▸'} Терминал</button>
      {session && <><span role="status" title={status}>{status}</span>
        {ended && <button onClick={launch}>Перезапустить</button>}
        <button onClick={() => { start(''); expand(false); }}>{ended ? 'Закрыть' : 'Завершить'}</button></>}
    </div>
    <div hidden={!expanded} ref={host} className="terminal-host" />
  </div>;
}
