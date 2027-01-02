import type { AgentContext } from './types';
import { DirectoryExistsError, EditPreviewError, projectToolSchemas, type ProjectToolName } from '../project-tools';

export async function handleProject(ctx: AgentContext, name: ProjectToolName, input: unknown): Promise<string> {
  const { run } = ctx;
  const { ids, controller: { signal } } = run;
  const parsed = projectToolSchemas[name].safeParse(input);
  if (!parsed.success) return JSON.stringify({ error: 'Аргументы не соответствуют схеме инструмента' });
  try {
    const labels = { delete_file: 'Подготовка удаления файла', move_file: 'Подготовка переноса файла', create_directory: 'Подготовка создания папки', list_files: 'Просмотр файлов', search_text: 'Поиск по проекту', read_file: 'Чтение файла', create_file: 'Подготовка нового файла', propose_edit: 'Подготовка правки' };
    ctx.activity(ids, `${labels[name]}${parsed.data.path ? `: ${parsed.data.path.slice(0, 800)}` : ''}`);
    const paths = [parsed.data.path ?? ''];
    if ('destination' in parsed.data && typeof parsed.data.destination === 'string') paths.push(parsed.data.destination);
    const rules = run.localRules && await ctx.invokeTool(ids, name, () => run.localRules?.load(paths));
    signal.throwIfAborted();
    if (rules?.length) ctx.activity(ids, `Правила проекта: ${rules.join(', ').slice(0, 800)}`);
    if (name === 'delete_file' || name === 'move_file' || name === 'create_directory' || name === 'propose_edit' || name === 'create_file') {
      if (rules?.length) return JSON.stringify({ error: 'Изменение не применено. Учти подключённые правила и при необходимости повтори вызов.', rules });
      const { edit, tools } = await ctx.invokeTool(ids, name, async (toolSignal) => {
        const tools = run.projectTools;
        if (!tools) throw new Error('Нет разрешения на чтение проекта');
        if (name === 'delete_file') return { tools, edit: await tools.previewDeletion(parsed.data, toolSignal) };
        if (name === 'move_file') return { tools, edit: await tools.previewMove(parsed.data, toolSignal) };
        if (name === 'create_directory') return { tools, edit: await tools.previewDirectory(parsed.data, toolSignal) };
        return { tools, edit: name === 'create_file' ? await tools.previewCreation(parsed.data, toolSignal) : await tools.previewEdit(parsed.data, toolSignal) };
      });
      return JSON.stringify(await ctx.edits.review(run.reviewIds ?? ids, edit, tools, signal, run.autoApproval));
    }
    const result = await ctx.invokeTool(ids, name, (toolSignal) => {
      if (!run.projectTools) throw new Error('Нет разрешения на чтение проекта');
      return run.projectTools.execute(name, parsed.data, toolSignal);
    });
    signal.throwIfAborted();
    return JSON.stringify(result);
  } catch (error) {
    signal.throwIfAborted();
    if (name === 'delete_file') return JSON.stringify({ deleted: false, error: 'Недопустимый путь или недоступный файл' });
    if (name === 'move_file') return JSON.stringify({ moved: false, error: error instanceof EditPreviewError ? error.message : 'Недопустимый путь или недоступный файл' });
    if (error instanceof DirectoryExistsError) return JSON.stringify({ created: false, alreadyExists: true, path: parsed.data.path });
    if (name === 'create_directory' || name === 'create_file') return JSON.stringify({ created: false, error: error instanceof EditPreviewError ? error.message : 'Недопустимый или недоступный путь' });
    if (error instanceof EditPreviewError) return JSON.stringify({ error: error.message });
    return JSON.stringify({ error: 'Не удалось выполнить инструмент для указанного пути' });
  }
}
