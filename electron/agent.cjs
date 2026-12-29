// The editing assistant: a conversation with tools that read and change the timeline.
// The loop runs here in the main process (the API key never reaches the page); each tool call is
// carried out by the editor window, so every change lands as one undoable step.
const SDK = require('@anthropic-ai/sdk');
const Anthropic = SDK.default || SDK.Anthropic || SDK;

const MODELS = {
  'claude-opus-5-6': { label: 'Claude Opus 5.6', fallbacks: true },
  'claude-sonnet-5-6': { label: 'Claude Sonnet 5.6', fallbacks: true },
  'claude-opus-5-5': { label: 'Claude Opus 5.5', fallbacks: true },
  'claude-sonnet-5-5': { label: 'Claude Sonnet 5.5', fallbacks: true },
  'claude-haiku-5-5': { label: 'Claude Haiku 5.5', fallbacks: false },
};

const GUIDE = `How the editor works:
- Times are seconds on the timeline. Clips sit on tracks. Visual tracks are listed bottom to top: a higher track draws over a lower one. Audio tracks only make sound.
- A clip plays its source from "in" to "out" (source seconds), starting at "start" on the timeline.
- Position: x and y are the offset of the clip's centre from the canvas centre, in project pixels (positive y is down). scale 1 means "fitted inside the canvas"; 1.2 is a 20% zoom-in. rotation is in degrees. opacity is 0 to 1.
- Keyframes animate x, y, scale, rotation or opacity. When you set keyframes you give timeline seconds; the editor converts them. ease is "linear", "ease" (smooth) or "hold" (a hard cut to the next value, like a jump zoom).
- Text clips: the words, a preset ("caption", "title", "lower" for a lower third, "plain"), size (for a 1080-line canvas), colours. Wrap a word in asterisks, like *this*, to show it in the accent colour.
- Effects: a clip can carry a stack of effects (Filter presets, Adjust, LUT files, Colour wash, Blur, Motion blur, RGB split, Vignette, Film grain, Sharpen, Glow), each with a strength (0 to 1 for colour effects; picture effects scale their amount, up to 2). Green screen (type "key") makes one plain colour of a video or picture clip see-through; it goes on clips only, and what is on the tracks below shows. An effect clip on an effect track applies its effects to everything on the tracks below it for its duration: use that for a look across many clips or a short flash or blur at a moment. Call list_library for the exact ids and parameters.
- Transitions go into a clip: from the clip that ends where it starts on the same track (centred on the cut), or in from nothing. Ids come from list_library.
- Captions made in the editor are caption clips: each holds many words with their own times. Imported projects instead often have a "Captions" track of text clips. search_text searches both and gives the time of the words, so use it to find when something is said.
- Markers are points on the ruler: ones the person placed, and the beats of a song (find_beats).
- remove_silences cuts the quiet parts out of a talking clip and closes the gaps on every unlocked track; music and sound effects are moved, not chopped.
- Editing by the words: once a talking clip has captions (add_captions makes them), get_transcript lists every word with its time, and cut_time removes stretches of the video and closes the gaps. That is how to cut mistakes, filler words, repeats or whole passages.
- Motion graphics: make_motion draws a web page you write (one HTML document with CSS) to a clip with a transparent background, for titles, lower thirds, counters, charts and callouts that plain text clips cannot do. list_motion_templates has ready-made ones; prefer those when one fits.
  - The page is exactly the canvas size, with a transparent body. Animate with CSS animations or element.animate(), which the editor moves frame by frame, or define window.frame = (t) => {...} to draw any moment from t in seconds. Timers, requestAnimationFrame loops and CSS transitions do not work, and nothing can be loaded from the network or disk: use inline SVG, CSS and data: images.
  - Fonts available: Inter, Montserrat, Poppins, Anton, Playfair Display, Instrument Serif, Noto Sans Devanagari.
  - Put every word, colour and number the person may want to change in <script type="application/json" id="fields">[{"name":"title","label":"Title","type":"text","value":"..."}]</script> (types: text, color, number, choice with options) and use it as {{title}}. The person edits these by hand and their values are kept when you rewrite the page.
  - After making one, look at it with get_frame at a moment when everything is on screen.
- The person is editing the same project at the same time. When a result has "person_changed", those are changes they made since you last looked: keep them and build on them. Clip ids and times may have moved.
`;

const SYSTEM = `You are the editing assistant inside Cutline Studio, a multi-track timeline video editor for Windows. The person describes the edit they want; you carry it out with the tools, then say briefly what you changed.

${GUIDE}
How to work:
- If you do not know the project yet, call get_project first. Read before you change: list_clips or search_text to find the clips involved.
- Make the edit with the fewest tool calls that do it properly. Keep new text off the speaker's face and above the captions (y below about 0.3 x canvas height is the caption zone) unless asked otherwise.
- Use get_frame to look at the picture when placement matters or the person asks how something looks.
- When you are done, reply in a few plain sentences: what changed, where (times), and that Ctrl+Z undoes it. Do not repeat tool output.
- Ask one short question only when the request is ambiguous in a way that changes the result.
- The message may end with a "Pointing at" list: the clips, moments, stretches, words or parts of the picture the person pointed at. "This", "here" and "it" mean those.
- Work in visible steps: the person watches the timeline while you edit, so make one meaningful change per call rather than one giant change at the end.
- Only use file paths the person gave you. You cannot hear the audio.`;

const T = (name, description, properties, required = []) => ({ name, description, eager_input_streaming: true, input_schema: { type: 'object', properties, required, additionalProperties: false } });
const num = (d) => ({ type: 'number', description: d }), str = (d) => ({ type: 'string', description: d });
const TOOLS = [
  T('get_project', 'Summary of the project: canvas size, frame rate, duration, playhead, selected clip, tracks (id, kind, name, clip count) and media files.', {}),
  T('list_clips', 'List clips, sorted by start time. Filter by track, kind or time window. Returns id, track, kind, start, end, label or text, media name, in/out and which properties have keyframes.', {
    track_id: str('Only this track'), kind: { type: 'string', enum: ['video', 'text', 'caption', 'effect', 'audio'] }, from: num('Window start (seconds)'), to: num('Window end (seconds)'), limit: { type: 'integer', description: 'Maximum clips to return (default 60)' },
  }),
  T('search_text', 'Find words in captions and text clips, case-insensitive. Returns when each match is said or shown (start and end of the matching words) and the clip it is in.', { query: str('Words to look for'), limit: { type: 'integer' } }, ['query']),
  T('add_text', 'Add a text clip.', {
    text: str('The words. *word* shows in the accent colour; \\n starts a new line.'), start: num('Timeline seconds'), duration: num('Seconds'),
    preset: { type: 'string', enum: ['caption', 'title', 'lower', 'plain'] }, track_id: str('Text track to use; omitted = first free one'),
    x: num('Centre offset from canvas centre, project pixels'), y: num('Centre offset from canvas centre, project pixels, positive is down'),
    size: num('Font size for a 1080-line canvas'), color: str('#RRGGBB'), accent: str('#RRGGBB for *highlighted* words'), background: str('#RRGGBB box behind the text, or "none"'),
    fade_in: num('Seconds'), fade_out: num('Seconds'),
  }, ['text', 'start', 'duration']),
  T('add_media', 'Put a media file on the timeline. Give a media_id already in the project or an absolute path the person gave you.', {
    media_id: str('Id from get_project'), path: str('Absolute file path'), start: num('Timeline seconds'), track_id: str('Track; omitted = first free track of the right kind'),
    in: num('Source seconds to start from (default 0)'), out: num('Source seconds to stop at (default: end of file, or 5 s for images)'), volume: num('0 to 2'),
  }, ['start']),
  T('update_clip', 'Change one clip. Only the fields given change. Moving or trimming fails if it would overlap another clip on the same track.', {
    clip_id: str('Clip id'), start: num('New timeline start'), in: num('New source in'), out: num('New source out'), duration: num('New length in timeline seconds (changes out)'),
    track_id: str('Move to this track'), speed: num('0.25 to 4'), volume: num('0 to 2'), opacity: num('0 to 1'),
    flip_horizontal: { type: 'boolean', description: 'Mirror left to right (video and image clips)' }, flip_vertical: { type: 'boolean', description: 'Mirror top to bottom (video and image clips)' },
    x: num('Base x offset'), y: num('Base y offset'), scale: num('Base scale'), rotation: num('Base rotation, degrees'), fade_in: num('Seconds'), fade_out: num('Seconds'),
    text: str('New words (text clips)'), size: num('Font size (text clips)'), color: str('#RRGGBB (text clips)'), accent: str('#RRGGBB (text clips)'), background: str('#RRGGBB or "none" (text clips)'), label: str('Name shown on the timeline'),
  }, ['clip_id']),
  T('delete_clips', 'Remove clips from the timeline.', { clip_ids: { type: 'array', items: { type: 'string' } } }, ['clip_ids']),
  T('split_clip', 'Cut a clip in two at a timeline time. Returns both ids.', { clip_id: str('Clip id'), time: num('Timeline seconds') }, ['clip_id', 'time']),
  T('set_keyframes', 'Set keyframes for one property of a clip. Times are timeline seconds inside the clip. replace=true clears that property\'s existing keyframes first.', {
    clip_id: str('Clip id'), property: { type: 'string', enum: ['x', 'y', 'scale', 'rotation', 'opacity'] },
    keyframes: { type: 'array', items: { type: 'object', properties: { time: num('Timeline seconds'), value: num('Value'), ease: { type: 'string', enum: ['linear', 'ease', 'hold'] } }, required: ['time', 'value'], additionalProperties: false } },
    replace: { type: 'boolean' },
  }, ['clip_id', 'property', 'keyframes']),
  T('punch_in', 'Zoom into the main video between two times (a punch-in), across however many main-video clips that spans. ease "hold" is a hard cut in and out; "smooth" eases over 0.4 s.', {
    start: num('Timeline seconds'), end: num('Timeline seconds'), scale: num('e.g. 1.15'), focus_y: num('Which part stays in frame vertically: 0 top, 0.5 centre (default 0.3, about eye level)'), ease: { type: 'string', enum: ['hold', 'smooth'] }, track_id: str('Video track (default: the lowest video track)'),
  }, ['start', 'end', 'scale']),
  T('add_track', 'Add an empty track. An effect track holds effect clips that change every track below it.', { kind: { type: 'string', enum: ['video', 'text', 'effect', 'audio'] }, name: str('Track name') }, ['kind']),
  T('list_library', 'The effects (with their parameters and ranges), filter presets, imported LUT files and transitions you can use.', {}),
  T('add_effect', 'Add an effect to clips, or as a new effect clip (layer_start and layer_duration) that changes everything below it. type is an effect id from list_library; for a filter preset use type "filter" with params {"preset": id}; for a LUT file use type "lut" with params {"lut": id}. A clip keeps one Filter: a new one replaces it.', {
    type: str('Effect id, e.g. "filter", "adjust", "blur", "vignette"'), clip_ids: { type: 'array', items: { type: 'string' }, description: 'Clips to add it to' },
    layer_start: num('Timeline seconds: add as an effect clip starting here instead'), layer_duration: num('Seconds (effect clip)'),
    strength: num('0 to 1 for colour effects; picture effects 0 to 2 (scales the amount)'), params: { type: 'object', description: 'Effect parameters, e.g. {"amount": 20} or {"saturation": -0.3, "contrast": 0.2}' },
  }, ['type']),
  T('edit_effect', 'Change or remove one effect on a clip (effect ids are in list_clips).', {
    clip_id: str('Clip id'), effect_id: str('Effect id'), strength: num('New strength'), on: { type: 'boolean', description: 'Switch on or off' }, params: { type: 'object', description: 'Parameters to change' }, remove: { type: 'boolean' },
  }, ['clip_id', 'effect_id']),
  T('set_transition', 'Put a transition into a clip (from the clip that ends where it starts on the same track, or in from nothing), or remove it with type "none".', {
    clip_id: str('The clip the transition leads into'), type: str('Transition id from list_library, or "none"'), duration: num('Seconds (default depends on the transition)'),
  }, ['clip_id', 'type']),
  T('remove_silences', 'Cut the silent parts out of a talking clip (or, with no clip_ids, every clip with sound on the main video track) and close the gaps, keeping other tracks in step. Returns how much was removed.', {
    clip_ids: { type: 'array', items: { type: 'string' } }, threshold_db: num('Quieter than this counts as silence (default -35; raise it, e.g. to -28, for a noisy room)'), min_silence: num('Shortest pause to cut, seconds (default 0.5)'), padding: num('Quiet to keep on each side of the speech, seconds (default 0.12)'),
  }),
  T('find_beats', 'Find the beats of a music clip and put a marker on each. Returns the tempo and the beat times on the timeline, for cutting to the music.', { clip_id: str('A clip with sound') }, ['clip_id']),
  T('add_marker', 'Put a marker on the ruler.', { time: num('Timeline seconds'), label: str('Short name') }, ['time', 'label']),
  T('freeze_frame', 'Hold the picture of a video clip still at a moment; everything after it moves right by the length of the hold.', { clip_id: str('Video clip id'), time: num('Timeline seconds, inside the clip'), duration: num('Seconds to hold (default 2)') }, ['clip_id', 'time']),
  T('duplicate_clip', 'Copy a clip, with all its settings, to another time.', { clip_id: str('Clip id'), start: num('Timeline seconds for the copy (default: right after the original)') }, ['clip_id']),
  T('seek', 'Move the playhead so the person sees a moment.', { time: num('Timeline seconds') }, ['time']),
  T('get_frame', 'See the composed picture at a moment (a small JPEG of the preview).', { time: num('Timeline seconds') }, ['time']),
  T('add_captions', 'Listen to the speech in clips (on this computer) and add word-by-word captions. With no clip_ids, every clip with sound that is not on a music-only track you name in skip_track_ids. Takes a while on long clips.', {
    clip_ids: { type: 'array', items: { type: 'string' } }, skip_track_ids: { type: 'array', items: { type: 'string' }, description: 'Tracks with music or effects to leave out' }, language: str('Spoken language code such as en or hi; omitted = detected'), roman: { type: 'boolean', description: 'Write Hindi in Roman letters (Hinglish)' }, style: str('Caption style id; a wrong one returns the list'),
  }),
  T('get_transcript', 'Every captioned word in order with its start and end on the timeline, plus the filler sounds and the long pauses between words.', { from: num('Window start (seconds)'), to: num('Window end (seconds)') }),
  T('cut_time', 'Remove stretches of time from the whole video and close the gaps: picture, voice and captions are cut together, music keeps playing. Give all stretches in one call, in current timeline seconds.', {
    ranges: { type: 'array', items: { type: 'object', properties: { start: { type: 'number' }, end: { type: 'number' } }, required: ['start', 'end'], additionalProperties: false } },
  }, ['ranges']),
  T('list_motion_templates', 'Ready-made motion graphics with the fields each one takes.', {}),
  T('make_motion', 'Make a motion graphic and put it on the timeline: from a template, or from a page you write.', {
    name: str('Short name shown on the clip'), start: num('Timeline seconds'), duration: num('Seconds (up to 60)'), template: str('Template id from list_motion_templates'), html: str('Your own page, instead of a template'),
    values: { type: 'object', description: 'Field values, e.g. {"title": "Day one"}' }, track_id: str('Video track; omitted = a free one on top'),
  }, ['name', 'start', 'duration']),
  T('get_motion', 'The page, fields and current values of a motion graphic clip.', { clip_id: str('Clip id') }, ['clip_id']),
  T('edit_motion', 'Change a motion graphic: some values, its length, or its whole page. Values the person set are kept unless you change them.', { clip_id: str('Clip id'), values: { type: 'object' }, html: str('The complete new page'), duration: num('Seconds') }, ['clip_id']),
  T('save_version', 'Save a named version of the project that the person can go back to.', { name: str('Short name') }, ['name']),
  T('undo', 'Undo the last change in the editor.', {}),
];

// checks a tool input against its schema (inputs stream unvalidated, so the client must)
function validate(tool, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'input must be an object';
  const { properties, required } = tool.input_schema;
  for (const r of required) if (input[r] === undefined) return `missing "${r}"`;
  for (const [k, v] of Object.entries(input)) {
    const p = properties[k];
    if (!p) return `unknown field "${k}"`;
    const want = p.type;
    const ok = want === 'number' ? typeof v === 'number' && Number.isFinite(v) : want === 'integer' ? Number.isInteger(v) : want === 'array' ? Array.isArray(v) : want === 'boolean' ? typeof v === 'boolean' : want === 'string' ? typeof v === 'string' : true;
    if (!ok) return `"${k}" must be ${want}`;
    if (p.enum && !p.enum.includes(v)) return `"${k}" must be one of ${p.enum.join(', ')}`;
  }
  return null;
}

// The API only accepts a tool call that is followed by its result, so a reply that was cut off, declined or
// stopped before its tools ran is taken off the end of the history. Earlier turns are never edited.
function dropUnanswered(messages) {
  while (messages.length) {
    const m = messages[messages.length - 1];
    if (m.role !== 'assistant' || !Array.isArray(m.content)) break;
    if (m.content.length && !m.content.some((b) => b.type === 'tool_use')) break;
    messages.pop();
  }
  return messages;
}

class Agent {
  constructor({ getKey, getSettings }) { this.getKey = getKey; this.getSettings = getSettings; this.abort = null; }
  stop() { this.abort?.abort(); }

  // history: the stored API messages; emit: progress to the editor; callTool: runs a tool in the editor
  async send({ history, text, emit, callTool }) {
    const key = this.getKey();
    if (!key) throw new Error('Add your Anthropic API key in Settings first.');
    const { model, effort } = this.getSettings();
    const client = new Anthropic({ apiKey: key });
    const messages = [...(history || []), { role: 'user', content: text }];
    this.abort = new AbortController();
    const useFallbacks = MODELS[model]?.fallbacks;
    let jsonRetries = 0;
    try {
      for (let turn = 0; turn < 30; turn++) {
        // The conversation is saved in the project and can be carried on after an app update has changed the
        // instructions or tools above. Thinking from before the change is then no longer valid; drop_block
        // leaves it out instead of refusing the whole conversation.
        const stream = client.beta.messages.stream({
          model, max_tokens: 64000, system: [{ type: 'text', text: SYSTEM }], tools: TOOLS, messages, output_config: { effort }, cache_control: { type: 'ephemeral' },
          thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
          betas: ['thinking-binding-controls-2026-08-01', ...(useFallbacks ? ['server-side-fallback-2026-07-01'] : [])],
          ...(useFallbacks ? { fallbacks: 'default' } : {}),
        }, { signal: this.abort.signal });
        stream.on('text', (delta) => emit({ type: 'text', delta }));
        stream.on('streamEvent', (ev) => { if (ev.type === 'content_block_start' && ev.content_block.type === 'tool_use') emit({ type: 'tool-start', name: ev.content_block.name }); });
        let message;
        try {
          message = await stream.finalMessage();
          jsonRetries = 0;
        } catch (err) {
          // a tool input that streamed as unparseable JSON: ask again (API errors are not retried here)
          if (err instanceof Anthropic.APIError || this.abort.signal.aborted || jsonRetries++ >= 2) throw err;
          emit({ type: 'note', text: 'retrying a garbled tool call' });
          continue;
        }
        if (message.stop_reason === 'refusal') {
          messages.push({ role: 'assistant', content: message.content });
          emit({ type: 'error', text: 'The assistant declined this request.' });
          break;
        }
        if (message.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: message.content }); continue; }
        const uses = message.content.filter((b) => b.type === 'tool_use');
        messages.push({ role: 'assistant', content: message.content });
        if (!uses.length) break;
        // only a turn that ended by asking for tools has complete, checked calls to run
        if (message.stop_reason !== 'tool_use') { emit({ type: 'error', text: 'The reply was cut off before a tool call finished.' }); break; }
        const results = [];
        for (const u of uses) {
          const tool = TOOLS.find((x) => x.name === u.name);
          const bad = tool ? validate(tool, u.input) : `unknown tool ${u.name}`;
          if (bad) { results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: `Invalid input: ${bad}` }); continue; }
          emit({ type: 'tool', name: u.name, input: u.input });
          try {
            const r = await callTool(u.name, u.input);
            if (r && r.image) {
              results.push({ type: 'tool_result', tool_use_id: u.id, content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: r.image } }, { type: 'text', text: r.note || 'Frame at the requested time.' }] });
            } else {
              let s = typeof r === 'string' ? r : JSON.stringify(r);
              if (s.length > 24000) s = s.slice(0, 24000) + ' …(cut: ask for a narrower range)';
              results.push({ type: 'tool_result', tool_use_id: u.id, content: s });
            }
          } catch (e) {
            results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: String(e.message || e) });
          }
        }
        messages.push({ role: 'user', content: results });
      }
    } catch (err) {
      if (this.abort.signal.aborted) emit({ type: 'note', text: 'stopped' });
      else if (err instanceof Anthropic.AuthenticationError) emit({ type: 'error', text: 'The API key was rejected. Check it in Settings.' });
      else if (err instanceof Anthropic.RateLimitError) emit({ type: 'error', text: 'Rate limited by the API. Wait a moment and try again.' });
      else if (err instanceof Anthropic.APIError) emit({ type: 'error', text: `API error ${err.status ?? ''}: ${err.message}` });
      else emit({ type: 'error', text: String(err.message || err) });
    } finally {
      this.abort = null;
    }
    return dropUnanswered(messages);
  }
}

module.exports = { Agent, MODELS, TOOLS, SYSTEM, GUIDE, validate, dropUnanswered };
