// Run with node scripts/bench-preview.mjs. No browser or DOM work included.
import { createServer } from 'vite';
const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true } });
try {
  const { scanPreview } = await server.ssrLoadModule('/src/renderer/src/message-markdown.tsx');
  const line = 'const answer = compute(input);\n';
  const text = 'Intro\n\n```ts\n' + line.repeat(2000) + '```\n';
  const times = [];
  for (let round = 0; round < 7; round++) {
    let state;
    const start = performance.now();
    for (let end = 16; end < text.length; end += 16) state = scanPreview(text.slice(0, end), state);
    state = scanPreview(text, state);
    times.push(performance.now() - start);
    if (state.blocks[1].text !== line.repeat(2000) || state.blocks[1].fence.open) throw Error('Invalid preview');
  }
  console.log('Median ms:', times.sort((a, b) => a - b)[3].toFixed(2));
} finally {
  await server.close();
}
