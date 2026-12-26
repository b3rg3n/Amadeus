import { useState } from 'react';

export function Diagnostics() {
  const [report, setReport] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(copy: boolean) {
    setBusy(true);
    setStatus('');
    try {
      if (copy) {
        await window.amadeus.copyText(report);
        setStatus('Диагностика скопирована.');
      } else setReport(await window.amadeus.diagnostics());
    } catch {
      setStatus(copy ? 'Не удалось скопировать. Выдели текст вручную.' : 'Не удалось собрать диагностику.');
    } finally { setBusy(false); }
  }
  return <fieldset>
    <legend>Диагностика</legend>
    <p>Без переписки, ключей и данных аккаунта. Отчёт никуда не отправляется.</p>
    <button type="button" disabled={busy} onClick={() => void run(false)}>{report ? 'Обновить отчёт' : 'Показать диагностику'}</button>
    {report && <>
      <pre style={{ whiteSpace: 'pre-wrap', userSelect: 'text' }}>{report}</pre>
      <button type="button" disabled={busy} onClick={() => void run(true)}>Скопировать диагностику</button>
    </>}
    <p role="status">{status}</p>
  </fieldset>;
}
