import { generationSchema, type GenerationOptions } from '../../shared/settings';

const temperatures = Array.from({ length: 21 }, (_, i) => i / 10);

export function ComposerGeneration({ options = {}, disabled, reasoning, save }: {
  options?: GenerationOptions;
  disabled: boolean;
  reasoning?: boolean;
  save: (value: GenerationOptions) => void;
}) {
  const temperature = options.temperature;
  const choices = temperature !== undefined && !temperatures.includes(temperature)
    ? [...temperatures, temperature].sort((a, b) => a - b) : temperatures;
  function change(field: keyof GenerationOptions, value: string) {
    const parsed = generationSchema.safeParse({ ...options,
      [field]: value === '' ? undefined : field === 'temperature' ? Number(value) : value });
    if (parsed.success) save(parsed.data);
  }
  return <div className="composer-generation">
    <select aria-label="Уровень рассуждения" disabled={disabled}
      title={reasoning === false ? 'По данным каталога, модель не поддерживает рассуждения' : 'Уровень рассуждения · высокий может увеличить расходы'}
      value={options.reasoning_effort ?? ''} onChange={e => change('reasoning_effort', e.currentTarget.value)}>
      <option value="">Рассужд.: авто</option>
      <option value="low">Низкий</option><option value="medium">Средний</option><option value="high">Высокий</option>
    </select>
    <select aria-label="Температура" title="Температура · точное значение можно задать в дополнительных настройках"
      disabled={disabled} value={temperature ?? ''} onChange={e => change('temperature', e.currentTarget.value)}>
      <option value="">T: авто</option>
      {choices.map(t => <option key={t} value={t}>T: {String(t).replace('.', ',')}</option>)}
    </select>
  </div>;
}
