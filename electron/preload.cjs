// The only bridge between the editor page and the system. Everything is an explicit call.
const { contextBridge, ipcRenderer } = require('electron');

const on = (ch, fn) => { const h = (_, payload) => fn(payload); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };

contextBridge.exposeInMainWorld('cutline', {
  info: () => ipcRenderer.invoke('app:info'),
  closeOk: () => ipcRenderer.send('app:close-ok'),
  settings: { get: () => ipcRenderer.invoke('settings:get'), set: (p) => ipcRenderer.invoke('settings:set', p), setKey: (k) => ipcRenderer.invoke('apikey:set', k) },
  project: {
    last: () => ipcRenderer.invoke('project:last'),
    open: (p) => ipcRenderer.invoke('project:open', p),
    choosePath: (name) => ipcRenderer.invoke('project:choose-path', name),
    save: (p, project) => ipcRenderer.invoke('project:save', p, project),
    recent: () => ipcRenderer.invoke('recent:list'),
    recentInfo: () => ipcRenderer.invoke('recent:info'),
    forget: (p) => ipcRenderer.invoke('recent:forget', p),
    thumb: (p, b64) => ipcRenderer.invoke('project:thumb', p, b64),
    importPipeline: (dir) => ipcRenderer.invoke('pipeline:import', dir),
    openHyperframes: (dir, chosen) => ipcRenderer.invoke('hyperframes:open', dir, chosen),
    chooseVideo: (dir) => ipcRenderer.invoke('dialog:video', dir),
  },
  media: {
    import: (projectPath, paths) => ipcRenderer.invoke('media:import', projectPath, paths),
    makeProxies: (projectPath, media) => ipcRenderer.invoke('media:proxies', projectPath, media),
    thumbs: (projectPath, media) => ipcRenderer.invoke('media:thumbs', projectPath, media),
    silences: (file, opts) => ipcRenderer.invoke('media:silences', file, opts),
    beats: (file) => ipcRenderer.invoke('media:beats', file),
    still: (projectPath, file, t, name) => ipcRenderer.invoke('media:still', projectPath, file, t, name),
    url: (file) => 'cutline-media://f/' + encodeURIComponent(file),
  },
  luts: { import: (paths) => ipcRenderer.invoke('luts:import', paths), read: (f) => ipcRenderer.invoke('luts:read', f) },
  captions: {
    engines: () => ipcRenderer.invoke('captions:engines'),
    transcribe: (file, opts) => ipcRenderer.invoke('captions:transcribe', { file, opts }),
    install: (opts) => ipcRenderer.invoke('captions:install', opts),
    cancel: () => ipcRenderer.invoke('captions:cancel'),
    saveSubtitles: (name, ext, text) => ipcRenderer.invoke('captions:save-subtitles', { name, ext, text }),
  },
  handoff: {
    available: () => ipcRenderer.invoke('handoff:available'),
    start: (job) => ipcRenderer.invoke('handoff:start', job),
    cancel: () => ipcRenderer.invoke('handoff:cancel'),
    launch: (target) => ipcRenderer.invoke('handoff:launch', target),
    installResolveScript: (f) => ipcRenderer.invoke('handoff:install-resolve-script', f),
  },
  exporter: {
    choose: (name) => ipcRenderer.invoke('export:choose', name),
    start: (job) => ipcRenderer.invoke('export:start', job),
    cancel: () => ipcRenderer.invoke('export:cancel'),
  },
  scan: { last: () => ipcRenderer.invoke('scan:last'), start: () => ipcRenderer.invoke('scan:start'), cancel: () => ipcRenderer.invoke('scan:cancel') },
  shell: { reveal: (f) => ipcRenderer.invoke('shell:reveal', f), open: (f) => ipcRenderer.invoke('shell:open', f) },
  agent: {
    send: (history, text) => ipcRenderer.invoke('agent:send', { history, text }),
    stop: () => ipcRenderer.invoke('agent:stop'),
    toolResult: (id, result, error) => ipcRenderer.send('agent:tool-result', { id, result, error }),
  },
  on,
});
