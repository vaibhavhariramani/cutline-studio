// The sample project: a 27-second travel vlog. The pictures were drawn, the voice synthesised and the music
// generated for this project, so everything in it is free to share. `url` turns a file name into a path the
// app can play; the browser demo and the screenshots use the same project.
import * as TL from '@cutline/engine';
import words from './media/words.json';

const FILES = [['lake.webm', 'video', 8], ['coast.webm', 'video', 8], ['harbour.webm', 'video', 8], ['camp.webm', 'video', 8], ['voice.mp3', 'audio', 27], ['song.mp3', 'audio', 28]];

export function sampleProject(url) {
  let p = TL.newProject({ name: 'Weekend in the west', width: 1280, height: 720, fps: 30 });
  p.media = FILES.map(([name, kind, duration]) => ({ id: `m_${name.split('.')[0]}`, name, kind, duration, path: url(name), ...(kind === 'video' ? { width: 1280, height: 720, fps: 30, hasAudio: false, proxy: url(name) } : { hasAudio: true }) }));
  p.tracks = [
    { id: 'v_main', kind: 'video', name: 'Video' }, { id: 'v_pip', kind: 'video', name: 'Overlay' }, { id: 'fx', kind: 'effect', name: 'Look' },
    { id: 't_1', kind: 'text', name: 'Titles' }, { id: 'cap', kind: 'caption', name: 'Captions' }, { id: 'a_voice', kind: 'audio', name: 'Voice' }, { id: 'a_music', kind: 'audio', name: 'Music' },
  ];
  const clip = (id, trackId, kind, start, length, o = {}) => ({
    id, trackId, kind, start, in: 0, out: length, speed: 1, volume: 1, opacity: 1, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, keyframes: {}, fadeIn: 0, fadeOut: 0, ...o,
  });
  const shot = (id, name, start, length, o) => clip(id, 'v_main', 'video', start, length, { mediaId: `m_${name}`, in: 0.4, out: 0.4 + length, label: name[0].toUpperCase() + name.slice(1), ...o });
  const text = (id, content, preset, start, length, y, style = {}) => clip(id, 't_1', 'text', start, length, {
    volume: 0, fadeIn: 0.3, fadeOut: 0.3, transform: { x: 0, y, scale: 1, rotation: 0 }, label: content.replace(/\*/g, '').replace(/\s+/g, ' '), text: { ...TL.textDefaults(preset), font: 'Poppins, Segoe UI', content, ...style },
  });
  p.clips = [
    shot('c_lake', 'lake', 0, 6.6, { keyframes: { scale: [{ t: 0, v: 1, ease: 'ease' }, { t: 6.6, v: 1.12, ease: 'linear' }] } }),
    shot('c_coast', 'coast', 6.6, 6.6, { transition: { type: 'whipleft', duration: 0.4 } }),
    shot('c_harbour', 'harbour', 13.2, 6.6, { transition: { type: 'circleopen', duration: 0.8 }, effects: [TL.newEffect('filter', { params: { preset: 'golden' }, strength: 0.45 })] }),
    shot('c_camp', 'camp', 19.8, 7.2, { transition: { type: 'fade', duration: 0.8 }, fadeOut: 1 }),
    clip('c_pip', 'v_pip', 'video', 9.6, 3, { mediaId: 'm_harbour', label: 'Next stop', in: 1, out: 4, transform: { x: -410, y: -210, scale: 0.28, rotation: -4 }, keyframes: { opacity: [{ t: 0, v: 0, ease: 'ease' }, { t: 0.5, v: 1, ease: 'hold' }, { t: 2.5, v: 1, ease: 'ease' }, { t: 3, v: 0 }] } }),
    clip('c_fx', 'fx', 'effect', 19.8, 7.2, { volume: 0, fadeIn: 0.8, label: 'Vignette', effects: [TL.newEffect('vignette', { strength: 0.6 })] }),
    text('t_title', 'Weekend in\nthe *west*', 'title', 0.4, 3.4, -90, { size: 118 }),
    text('t_coast', 'Lighthouse *point*', 'title', 7.2, 2.6, -120, { size: 72 }),
    text('t_end', 'Same time *next year?*', 'title', 23.4, 3.2, -90, { size: 84 }),
    clip('a_voice1', 'a_voice', 'audio', 0, 27, { mediaId: 'm_voice', label: 'Voice-over' }),
    clip('a_song1', 'a_music', 'audio', 0, 27, { mediaId: 'm_song', volume: 0.35, fadeOut: 2, label: 'Music' }),
  ];
  p = TL.addCaptionClip(p, words.map((w, i) => ({ id: `w${i}`, ...w })), { trackId: 'cap', presetId: 'dynamic-pop', provider: 'sample' }).project;
  const cap = p.clips.at(-1); // low enough to leave room for the titles
  cap.caption.style = { ...cap.caption.style, layout: { ...cap.caption.style.layout, y: 0.86 } };
  p.markers = [{ id: 'k1', t: 6.6, label: 'Coast' }, { id: 'k2', t: 13.2, label: 'Harbour' }, { id: 'k3', t: 19.8, label: 'Night' }];
  p.view = { pxPerSec: 38, playhead: 0 };
  return p;
}
