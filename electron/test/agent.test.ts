// The assistant's loop against a local stand-in for the API: what is sent, and that the saved history stays valid.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

const require = createRequire(import.meta.url);
const { Agent, MODELS, TOOLS, validate } = require('../agent.cjs');

type Reply = { blocks: any[]; stop: string };
let server: http.Server, seen: Array<{ body: any; beta: string }> = [], replies: Reply[] = [];
const sse = (res: http.ServerResponse, ev: any) => res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const body = JSON.parse(raw), r = replies.shift()!;
      seen.push({ body, beta: String(req.headers['anthropic-beta']) });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      sse(res, { type: 'message_start', message: { id: 'msg', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      r.blocks.forEach((b, index) => {
        sse(res, { type: 'content_block_start', index, content_block: b.type === 'text' ? { type: 'text', text: '' } : { ...b, input: {} } });
        sse(res, { type: 'content_block_delta', index, delta: b.type === 'text' ? { type: 'text_delta', text: b.text } : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
        sse(res, { type: 'content_block_stop', index });
      });
      sse(res, { type: 'message_delta', delta: { stop_reason: r.stop, stop_sequence: null }, usage: { output_tokens: 5 } });
      sse(res, { type: 'message_stop' });
      res.end();
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { delete process.env.ANTHROPIC_BASE_URL; server.close(); });
beforeEach(() => { seen = []; replies = []; });

const use = (name: string, input: object) => ({ type: 'tool_use', id: `t_${name}`, name, input });
async function chat(model: string, callTool = async () => ({ ok: true }) as unknown) {
  const events: any[] = [];
  const agent = new Agent({ getKey: () => 'test', getSettings: () => ({ model, effort: 'medium' }) });
  const history = await agent.send({ history: [], text: 'hello', emit: (e: any) => events.push(e), callTool });
  return { history, events };
}

describe('assistant', () => {
  it('runs a tool, returns its result and finishes', async () => {
    replies = [{ blocks: [use('split_clip', { clip_id: 'c', time: 2 })], stop: 'tool_use' }, { blocks: [{ type: 'text', text: 'Done.' }], stop: 'end_turn' }];
    const { history, events } = await chat('claude-opus-5-6');
    expect(history.map((m: any) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(history[2].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 't_split_clip', content: '{"ok":true}' });
    expect(events.some((e) => e.type === 'error')).toBe(false);
    expect(seen[0].body).toMatchObject({ thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } }, fallbacks: 'default' });
    expect(seen[0].beta).toContain('server-side-fallback');
  });
  it('sends no fallbacks for a model that has none', async () => {
    replies = [{ blocks: [{ type: 'text', text: 'Hi' }], stop: 'end_turn' }];
    await chat('claude-haiku-5-5');
    expect(seen[0].body.fallbacks).toBeUndefined();
    expect(seen[0].beta).not.toContain('fallback');
  });
  it('does not run or keep a tool call from a reply that was cut off', async () => {
    let ran = 0;
    replies = [{ blocks: [use('split_clip', { clip_id: 'c', time: 2 })], stop: 'max_tokens' }];
    const { history, events } = await chat('claude-opus-5-6', async () => { ran++; return {}; });
    expect(ran).toBe(0);
    expect(history).toEqual([{ role: 'user', content: 'hello' }]);
    expect(events.at(-1).type).toBe('error');
  });
  it('keeps nothing empty when a request is declined', async () => {
    replies = [{ blocks: [], stop: 'refusal' }];
    expect((await chat('claude-sonnet-5-6')).history).toHaveLength(1);
  });
  it('answers a bad tool input with an error instead of running it', async () => {
    replies = [{ blocks: [use('freeze_frame', { clip_id: 'c' })], stop: 'tool_use' }, { blocks: [{ type: 'text', text: 'Sorry' }], stop: 'end_turn' }];
    const { history } = await chat('claude-opus-5-6', async () => { throw new Error('must not run'); });
    expect(history[2].content[0]).toMatchObject({ is_error: true });
    expect(history[2].content[0].content).toMatch(/Invalid input/);
  });
  it('has a unique, closed schema for every tool', () => {
    expect(new Set(TOOLS.map((t: any) => t.name)).size).toBe(TOOLS.length);
    expect(validate(TOOLS.find((t: any) => t.name === 'remove_silences'), { threshold_db: -30 })).toBeFalsy();
    expect(Object.keys(MODELS)).toContain('claude-opus-5-6');
  });
});
