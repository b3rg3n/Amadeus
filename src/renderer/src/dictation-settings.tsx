import { useEffect, useRef, useState } from 'react';
import { BASE_MODEL, modelIdSchema, whisperModels, type DictationHardware, type DictationResult,
  type DictationSettings, type ModelDownload, type WhisperModelId, type WhisperModelStatus, type WhisperRuntimeStatus } from '../../shared/dictation';
import { RecordingControls } from './recording-controls';
import type { useDictation } from './use-dictation';

type ModelAction = 'download' | 'import' | 'delete';
const languages: Record<DictationSettings['language'], string> = {
  auto: 'Автоматически', ru: 'Русский', en: 'Английский', uk: 'Украинский', de: 'Немецкий', fr: 'Французский',
  es: 'Испанский', it: 'Итальянский', pt: 'Португальский', pl: 'Польский', tr: 'Турецкий', ja: 'Японский', ko: 'Корейский', zh: 'Китайский',
};
const devices: Record<DictationSettings['device'], string> = { auto: 'Автоматически', cpu: 'CPU', vulkan: 'GPU' };
const statuses: Record<WhisperModelStatus, string> = { installed: 'Установлена', missing: 'Не установлена', damaged: 'Повреждена' };
const runtimeLabels: Record<WhisperRuntimeStatus['phase'], string> = {
  unloaded: 'Не загружена', loading: 'Загрузка модели', ready: 'Загружена и готова',
  recognizing: 'Выполняется распознавание', unloading: 'Выгрузка', error: 'Ошибка постоянного процесса',
};
const seconds = (ms: number) => `${(ms / 1000).toLocaleString('ru', { maximumFractionDigits: 2 })} с`;
const size = (bytes: number) => bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} ГиБ` : `${(bytes / 1024 ** 2).toFixed(1)} МиБ`;

export function DictationStatistics({ stats }: { stats: DictationResult['stats'] }) {
  return <p className="dictation-statistics">
    {whisperModels[stats.model].name} · Запрошено: {devices[stats.requested]}{stats.requestedGpu ? ` (${stats.requestedGpu})` : ''} · {' '}
    Фактически: {stats.backend === 'cpu' ? 'CPU' : `${stats.backend === 'metal' ? 'Metal' : 'Vulkan'} (${stats.deviceName})`}{stats.fallback ? ' (переход на CPU)' : ''}.{' '}
    {stats.reused && 'Модель уже загружена. '}
    {stats.singleUseFallback && 'Постоянный процесс недоступен — использован одноразовый запуск. '}
    Аудио: {seconds(stats.audioMs)} · Загрузка модели: {stats.loadMs === undefined ? 'нет данных' : seconds(stats.loadMs)} · {' '}
    Обработка: {seconds(stats.processingMs)} · Всего: {seconds(stats.totalMs)} · RTF: {stats.rtf.toFixed(3)}
  </p>;
}

export function DictationPanel({ visible, value, saved, saving, onChange, onSave, dictation }: {
  visible: boolean; value: DictationSettings; saved: DictationSettings; saving: boolean;
  onChange: (value: DictationSettings) => void; onSave: () => Promise<void>; dictation: ReturnType<typeof useDictation>;
}) {
  const [hardware, setHardware] = useState<DictationHardware>();
  const [installed, setInstalled] = useState<Record<WhisperModelId, WhisperModelStatus>>();
  const [operation, setOperation] = useState<{ id: WhisperModelId; action: ModelAction }>();
  const [progress, setProgress] = useState<ModelDownload>();
  const [modelError, setModelError] = useState<{ id: WhisperModelId; message: string }>();
  const [error, setError] = useState('');
  const [testAudio, setTestAudio] = useState<ArrayBuffer>();
  const [runtime, setRuntime] = useState<WhisperRuntimeStatus>();
  const [runs, setRuns] = useState<DictationResult[]>([]);
  const testGeneration = useRef(0);
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!visible || !media?.enumerateDevices) return;
    let request = 0;
    async function refresh() {
      const id = ++request;
      const devices = await media.enumerateDevices().catch(() => []);
      if (id === request) setInputs(devices.filter(device => device.kind === 'audioinput'
        && device.deviceId && device.deviceId !== 'default'));
    }
    void refresh();
    media.addEventListener('devicechange', refresh);
    return () => {
      request++;
      media.removeEventListener('devicechange', refresh);
    };
  }, [visible, dictation.phase]);
  const testBusy = dictation.owner === 'test' && dictation.phase !== 'idle';

  useEffect(() => window.amadeus.onWhisperProgress(setProgress), []);
  useEffect(() => {
    let current = true;
    let receivedUpdate = false;
    const unsubscribe = window.amadeus.onWhisperStatus((status) => {
      receivedUpdate = true;
      setRuntime(status);
    });
    void window.amadeus.getWhisperStatus().then((status) => { if (current && !receivedUpdate) setRuntime(status); }, () => {});
    return () => { current = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!visible) return;
    void window.amadeus.dictationHardware().then(setHardware, () => setHardware({ gpus: [], threads: 0 }));
    void window.amadeus.listWhisperModels().then(setInstalled, () => setError('Не удалось прочитать список моделей.'));
    return () => {
      testGeneration.current++;
      setTestAudio(undefined);
      setRuns([]);
    };
  }, [visible]);

  useEffect(() => {
    if (visible && dictation.error) void window.amadeus.listWhisperModels().then(setInstalled, () => {});
  }, [visible, dictation.error]);

  function showError(error: unknown) {
    const message = error instanceof Error ? error.message.split('Error: ').at(-1) : undefined;
    setError(message && /^[А-ЯЁ]/.test(message) ? message : 'Не удалось выполнить операцию. Проверьте сеть и попробуйте ещё раз.');
  }

  async function manage(id: WhisperModelId, action: ModelAction) {
    setOperation({ id, action });
    setModelError(undefined);
    setProgress(undefined);
    setError('');
    try {
      if (action === 'import') await window.amadeus.importWhisperModel(id);
      else if (action === 'download') await window.amadeus.downloadWhisperModel(id);
      else await window.amadeus.deleteWhisperModel(id);
    } catch (error) {
      const message = error instanceof Error ? error.message.split('Error: ').at(-1) : undefined;
      setModelError({ id, message: message && /^[А-ЯЁ]/.test(message) ? message : 'Не удалось выполнить операцию с моделью.' });
    } finally {
      try {
        setInstalled(await window.amadeus.listWhisperModels());
      } catch (error) {
        showError(error);
      }
      setOperation(undefined);
      setProgress(undefined);
    }
  }

  function acceptResult(generation: number) {
    return (result: DictationResult) => {
      if (testGeneration.current === generation) setRuns((previous) => [...previous.slice(-9), result]);
    };
  }

  const modelReady = installed?.[value.model] === 'installed';
  const canTest = dictation.available && value.enabled && modelReady;
  const dirty = JSON.stringify(value) !== JSON.stringify(saved);
  const phase = runtime?.phase === 'unloaded' && dictation.phase === 'transcribing' ? 'recognizing' : runtime?.phase;
  return <section id="settings-panel-dictation" role="tabpanel" aria-labelledby="settings-tab-dictation" hidden={!visible}>
    <div className="settings-api-card dictation-settings">
      <h3>Диктовка и загрузка Whisper</h3>
      <label className="dictation-check"><input type="checkbox" checked={value.enabled}
        onChange={(event) => onChange({ ...value, enabled: event.currentTarget.checked })} /> Включить диктовку</label>
      <label className="dictation-check"><input type="checkbox" checked={value.keepLoaded} disabled={!value.enabled}
        aria-describedby="whisper-keep-description" onChange={({ currentTarget: { checked } }) => onChange({ ...value, keepLoaded: checked, preloadOnStartup: checked && value.preloadOnStartup })} /> Не выгружать Whisper до закрытия Amadeus</label>
      <label className="dictation-check"><input type="checkbox" checked={value.preloadOnStartup} disabled={!value.enabled}
        aria-describedby="whisper-keep-description" onChange={({ currentTarget: { checked } }) => onChange({ ...value, preloadOnStartup: checked, keepLoaded: checked || value.keepLoaded })} /> Загружать Whisper при запуске Amadeus</label>
      <p id="whisper-keep-description">Автозагрузка удерживает модель в оперативной памяти или видеопамяти до закрытия приложения.</p>
      <div className="dictation-actions">
        <p role="status">Whisper: {phase ? runtimeLabels[phase] : 'Проверяем состояние…'}{runtime?.model ? ` · ${whisperModels[runtime.model].name}` : ''}.</p>
        <button type="button" disabled={!runtime || ['unloaded', 'unloading', 'error'].includes(runtime.phase)}
          onClick={() => void window.amadeus.unloadWhisper().catch(showError)}>Выгрузить из памяти</button>
      </div>
      {!dictation.available && <p>Движок диктовки не подготовлен для этой сборки.</p>}
    </div>
    <div className="settings-api-card dictation-settings">
      <h3>Распознавание</h3>
      <div className="dictation-fields">
        <label>Устройство<select value={value.device} onChange={(event) => onChange({ ...value, device: event.currentTarget.value as DictationSettings['device'] })}>
          <option value="auto">Автоматически (рекомендуется)</option><option value="cpu">Процессор (CPU)</option>{(!hardware?.mac || hardware.gpus.length > 0 || value.device === 'vulkan') &&
            <option value="vulkan">{hardware?.mac ? (hardware.gpus.length ? 'Apple Metal' : 'GPU недоступен') : 'Видеокарта (Vulkan)'}</option>}
        </select></label>
        {!hardware?.mac && value.device === 'vulkan' && <label>Видеокарта<select value={value.gpu ?? ''} onChange={(event) => {
          const id = event.currentTarget.value;
          onChange({ ...value, gpu: id ? Number(id) : null });
        }}>
          <option value="">Автоматический выбор GPU</option>
          {value.gpu !== null && !hardware?.gpus.some(({ id }) => id === value.gpu) && <option value={value.gpu}>GPU #{value.gpu} недоступен</option>}
          {hardware?.gpus.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>}
        <label>Модель<select value={value.model} onChange={(event) => onChange({ ...value, model: modelIdSchema.parse(event.currentTarget.value) })}>
          {modelIdSchema.options.map((id) => <option key={id} value={id} disabled={installed?.[id] !== 'installed'}>{whisperModels[id].name}</option>)}
        </select></label>
        <label>Язык распознавания<select value={value.language} onChange={(event) => onChange({ ...value, language: event.currentTarget.value as DictationSettings['language'] })}>
          {Object.entries(languages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select></label>
      </div>
      <p>{!hardware ? 'Проверяем устройства…' : hardware.mac
        ? (hardware.gpus.length ? 'Apple Silicon: Metal с переходом на CPU при ошибке.' : 'Распознавание на CPU.')
        : hardware.gpus.length
        ? `Vulkan: ${hardware.gpus.map(({ name, memoryBytes }) => `${name} (${size(memoryBytes)})`).join(', ')}.`
        : 'Совместимые устройства Vulkan не найдены. Распознавание доступно на CPU.'}</p>
      <details>
        <summary>Дополнительные параметры</summary>
        <div className="dictation-fields">
          <label>Потоки CPU<select value={value.threads ?? ''} onChange={(event) => onChange({ ...value, threads: Number(event.currentTarget.value) || null })}>
            <option value="">Автоматически{hardware?.threads ? ` (${hardware.threads})` : ''}</option>
            {Array.from({ length: 64 }, (_, index) => index + 1).map((count) => <option key={count}>{count}</option>)}
          </select></label>
          <label>Ширина поиска (beam size)<select value={value.beamSize} onChange={(event) => onChange({ ...value, beamSize: Number(event.currentTarget.value) })}>
            {Array.from({ length: 8 }, (_, index) => index + 1).map((count) => <option key={count}>{count}</option>)}
          </select></label>
        </div>
        <label>Контекстная подсказка<textarea rows={2} maxLength={1000} value={value.prompt}
          onChange={(event) => onChange({ ...value, prompt: event.currentTarget.value })} /></label>
        <label>Словарь терминов<textarea rows={3} maxLength={1000} value={value.terms}
          onChange={(event) => onChange({ ...value, terms: event.currentTarget.value })} /></label>
        <p>Подсказка помогает модели распознать термины. Whisper учитывает ограниченное число токенов; прописанные слова не подставляются автоматически.</p>
      </details>
      <label>Микрофон<select value={value.microphone} onChange={event => onChange({ ...value, microphone: event.currentTarget.value })}>
        <option value="">Системный по умолчанию</option>
        {value.microphone && !inputs.some(input => input.deviceId === value.microphone) &&
          <option value={value.microphone}>Выбранный микрофон недоступен</option>}
        {inputs.map((input, index) => <option key={input.deviceId} value={input.deviceId}>{input.label || `Микрофон ${index + 1}`}</option>)}
      </select></label>
      {!inputs.length && <p>Для доступа к списку микрофонов запустите тест записи и разрешите доступ к микрофону.</p>}
      <label className="dictation-check"><input type="checkbox" checked={value.noiseSuppression}
        onChange={event => onChange({ ...value, noiseSuppression: event.currentTarget.checked })} />Подавлять фоновый шум при записи</label>
      <label className="dictation-check"><input type="checkbox" checked={value.vad}
        onChange={(event) => onChange({ ...value, vad: event.currentTarget.checked })} />Пропускать записи без речи (VAD)</label>
      {value.vad && <label>Чувствительность VAD<select value={value.vadSensitivity}
        onChange={event => onChange({ ...value, vadSensitivity: event.currentTarget.value as DictationSettings['vadSensitivity'] })}>
        <option value="low">Низкая — для шумного помещения</option>
        <option value="normal">Обычная</option>
        <option value="high">Высокая — для тихой речи</option>
      </select></label>}
      <label className="dictation-check"><input type="checkbox" checked={value.voiceFormatting}
        onChange={(event) => onChange({ ...value, voiceFormatting: event.currentTarget.checked })} />Голосовые команды форматирования</label>
      <p>«Новая строка», «новый абзац», «открыть скобку» и «закрыть скобку» заменяются на переносы и круглые скобки.</p>
      <label>Автозамены после распознавания<textarea rows={4} maxLength={4000} value={value.replacements}
        placeholder={'амадеус = Amadeus\nси шарп = C#\nэл эм студио = LM Studio'}
        onChange={(event) => onChange({ ...value, replacements: event.currentTarget.value })} /></label>
      <p>По одному правилу «фраза = замена» на строку. Регистр исходной фразы не важен. При совпадении нескольких правил выбираем самую длинную фразу.</p>
      <label>Фильтр слов и фраз<textarea rows={3} maxLength={1000} value={value.ignoredPhrases}
        onChange={(event) => onChange({ ...value, ignoredPhrases: event.currentTarget.value })} /></label>
      <p>По одной фразе на строку. Удаляем из диктовки целые слова без учёта регистра. Чтобы отключить фильтр, очистите поле.</p>
      <div className="dictation-actions">
        <button type="button" className="accent-button" disabled={saving || testBusy || !dirty || (value.model !== saved.model && !modelReady)} onClick={() => {
          setError('');
          void onSave().catch(showError);
        }}>Сохранить настройки диктовки</button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
    <div className="settings-api-card dictation-settings">
      <h3>Проверка распознавания</h3>
      <p>Тест использует текущие параметры вкладки. Запись хранится в памяти до закрытия вкладки: меняйте модель и сравнивайте результаты без повторной записи.</p>
      <div className="dictation-actions">
        <button type="button" disabled={testBusy ? dictation.phase !== 'recording' : !canTest || dictation.phase !== 'idle'} onClick={() => {
          const generation = testGeneration.current;
          void dictation.toggle('test', acceptResult(generation), value, (audio) => {
            if (testGeneration.current !== generation) return;
            setTestAudio(audio);
            setRuns([]);
          });
        }}>{testBusy && dictation.phase === 'recording' ? 'Остановить и распознать' : 'Записать тест'}</button>
        <button type="button" disabled={!canTest || !testAudio || dictation.phase !== 'idle'} onClick={() => {
          if (testAudio) void dictation.replay(testAudio, value, acceptResult(testGeneration.current));
        }}>Повторить на той же записи</button>
        {testBusy && <button type="button" onClick={() => void dictation.cancel()}>Отменить тест</button>}
      </div>
      {testBusy && dictation.phase === 'recording' && dictation.capture && <RecordingControls capture={dictation.capture} />}
      {testBusy && dictation.phase !== 'recording' && <p role="status">{dictation.phase === 'starting' ? 'Подключаем микрофон…' : 'Whisper распознаёт запись…'}</p>}
      {dictation.owner === 'test' && dictation.error && <p role="alert">{dictation.error}</p>}
      {runs.map(({ text, stats }, index) => <div className="dictation-test-result" key={index}>
        <DictationStatistics stats={stats} /><p className="chat-text">{text || 'Речь не распознана.'}</p>
      </div>)}
    </div>
    <details className="pref-group whisper-library">
      <summary>Модели Whisper · установка и удаление</summary>
      <p>Все модели многоязычные. Требования к памяти приблизительны.</p>
      <p>Уже скачали модель из списка? Нажмите «Из файла» в её строке. Amadeus проверит файл whisper.cpp (.bin) и сохранит копию в библиотеке.</p>
      {installed && modelIdSchema.options.map((id) => {
        const model = whisperModels[id];
        const state = installed[id];
        const downloading = operation?.id === id && operation.action !== 'delete';
        const currentProgress = progress?.id === id ? progress : undefined;
        const percent = currentProgress ? Math.floor(100 * currentProgress.received / currentProgress.total) : 0;
        return <div className="dictation-model" key={id}>
          <div><strong>{model.name}</strong> · {size(model.bytes)} · {statuses[state]}{id === saved.model ? ' · Активная' : ''}{id === BASE_MODEL ? ' · Встроенная' : ''}
            <small>Качество: {model.quality.toLowerCase()} · Память: ≈ {model.memoryGiB} ГиБ</small></div>
          <div className="dictation-actions">
            {state === 'installed' && <button type="button" disabled={id === value.model} onClick={() => onChange({ ...value, model: id })}>{id === value.model ? 'Выбрана' : 'Выбрать'}</button>}
            {id !== BASE_MODEL && state !== 'installed' && !downloading && <>
              <button type="button" disabled={Boolean(operation)} onClick={() => void manage(id, 'download')}>Скачать</button>
              <button type="button" disabled={Boolean(operation)} onClick={() => void manage(id, 'import')}>Из файла</button>
            </>}
            {id !== BASE_MODEL && state !== 'missing' && <button type="button" disabled={Boolean(operation)} onClick={() => void manage(id, 'delete')}>Удалить</button>}
            {downloading && <button type="button" onClick={() => void window.amadeus.cancelWhisperDownload().catch(showError)}>Отменить загрузку</button>}
          </div>
          {modelError?.id === id && <div role="alert">{modelError.message}</div>}
          {downloading && <div role="status"><progress aria-label={`Загрузка ${model.name}`} max={100} value={percent} />{' '}
            {percent}% · {size(currentProgress?.received ?? 0)} из {size(model.bytes)} · {size(currentProgress?.bytesPerSecond ?? 0)}/с</div>}
        </div>;
      })}
    </details>
  </section>;
}
