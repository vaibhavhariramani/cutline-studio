// Saved versions, and the connection for other agents: who gets in, and that a real client can use the tools.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { fillMotion, motionFields } from '@cutline/engine';
import { MOTION_TEMPLATES } from '../../src/lib/motionTemplates.js';

const require = createRequire(import.meta.url);
const versions = require('../versions.cjs');
const { startMcp } = require('../mcp.cjs');
const { TOOLS, GUIDE, validate } = require('../agent.cjs');
const { pageFor, check } = require('../motion.cjs');

describe('versions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-v-')), p = path.join(dir, 'Trip.cutline');
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  it('saves, lists and reads back an edit without its conversation', () => {
    const v = versions.save(p, { name: 'Trip', clips: [{ id: 'a' }], chat: [{ text: 'hi' }], agentMessages: [1] }, { name: 'Först cut' });
    expect(versions.list(p)).toEqual([{ id: v.id, at: v.at, auto: false, name: 'Först cut', clips: 1 }]);
    expect(versions.read(p, v.id)).toEqual({ name: 'Trip', clips: [{ id: 'a' }] });
  });
  it('keeps every named version and the last twenty automatic ones', () => {
    for (let i = 0; i < 25; i++) versions.save(p, { clips: [] }, { name: `auto ${i}`, auto: true });
    const all = versions.list(p);
    expect(all.filter((v: any) => v.auto)).toHaveLength(20);
    expect(all.filter((v: any) => v.auto)[0].name).toBe('auto 24');
    expect(all.filter((v: any) => !v.auto)).toHaveLength(1);
  });
  it('only opens its own files', () => { expect(() => versions.read(p, '../../secret')).toThrow('No such version'); });
});

describe('connection for other agents', () => {
  let srv: { url: string; close: () => Promise<void> };
  const calls: any[] = [];
  beforeAll(async () => {
    srv = await startMcp({ token: 'secret', port: 0, tools: TOOLS, guide: GUIDE, validate, version: '1', callTool: async (name: string, input: any, client: string) => { calls.push([name, input, client]); if (name === 'undo') throw new Error('nothing to undo'); return name === 'get_frame' ? { image: 'AAAA', note: 'n' } : { ok: name }; } });
  });
  afterAll(() => srv.close());
  const post = (body: any, headers: Record<string, string> = {}) => new Promise<{ status: number; json: any }>((ok, no) => {
    const r = http.request(srv.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer secret', ...headers } }, (res) => {
      let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => { const line = s.split('\n').find((l) => l.startsWith('data: {')); ok({ status: res.statusCode!, json: s ? JSON.parse(line ? line.slice(6) : s) : null }); });
    });
    r.on('error', no); r.end(JSON.stringify(body));
  });
  const call = (id: number, method: string, params: any = {}) => post({ jsonrpc: '2.0', id, method, params }, { 'mcp-protocol-version': '2025-11-25' });

  it('turns away a wrong secret, a web page and a renamed host', async () => {
    const m = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
    expect((await post(m, { authorization: 'Bearer nope' })).status).toBe(401);
    expect((await post(m, { origin: 'http://localhost:3000' })).status).toBe(403);
    expect((await post(m, { host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });
  it('greets an agent, lists every tool and runs one under its name', async () => {
    const hi = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } } });
    expect(hi.json.result.instructions).toContain('get_project');
    expect((await call(2, 'tools/list')).json.result.tools).toHaveLength(TOOLS.length);
    expect((await call(3, 'tools/call', { name: 'get_project', arguments: {} })).json.result.content[0].text).toBe('{"ok":"get_project"}');
    expect(calls).toEqual([['get_project', {}, 'claude-code']]);
  });
  it('checks inputs, passes errors on and sends pictures', async () => {
    expect((await call(4, 'tools/call', { name: 'seek', arguments: { time: 'x' } })).json.result).toMatchObject({ isError: true });
    expect((await call(5, 'tools/call', { name: 'undo', arguments: {} })).json.result).toMatchObject({ isError: true, content: [{ text: 'nothing to undo' }] });
    expect((await call(6, 'tools/call', { name: 'get_frame', arguments: { time: 1 } })).json.result.content[0]).toMatchObject({ type: 'image', data: 'AAAA' });
  });
});

describe('motion graphics page', () => {
  it('has templates that use every one of their fields and nothing else', () => {
    for (const t of MOTION_TEMPLATES) {
      expect(motionFields(t.html).filter((f) => !t.html.includes(`{{${f.name}}}`)).map((f) => f.name), t.id).toEqual([]);
      expect(fillMotion(t.html), t.id).not.toMatch(/\{\{|https?:/);
    }
  });
  it('puts the rules and the frame clock before anything the page does', () => {
    const s = pageFor('<!DOCTYPE html><html><head><script>evil()</script></head><body></body></html>', { width: 100, height: 50 }, '');
    expect(s.indexOf("default-src 'none'")).toBeGreaterThan(0);
    expect(s.indexOf('Content-Security-Policy')).toBeLessThan(s.indexOf('evil()'));
    expect(pageFor('<b>x</b>', { width: 1, height: 1 }, '').indexOf('__seek')).toBeLessThan(pageFor('<b>x</b>', { width: 1, height: 1 }, '').indexOf('<b>x'));
  });
  it('refuses sizes and lengths it cannot draw', () => {
    const ok = { html: '<b>x</b>', width: 1920, height: 1080, fps: 30, duration: 3 };
    expect(() => check(ok)).not.toThrow();
    for (const bad of [{ duration: 0 }, { duration: 61 }, { width: 9000 }, { fps: NaN }, { html: ' ' }]) expect(() => check({ ...ok, ...bad })).toThrow();
  });
});
