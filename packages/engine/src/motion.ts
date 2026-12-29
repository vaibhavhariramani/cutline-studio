// Motion graphics written as a web page (HTML and CSS), drawn to a video clip with a transparent background.
// The page lists what a person may change by hand in <script type="application/json" id="fields">, and uses each
// one as {{name}}. Values changed by hand are kept apart from the page, so they survive the page being rewritten.
export interface MotionField { name: string; label: string; type: 'text' | 'color' | 'number' | 'choice'; value: string | number; options?: string[]; min?: number; max?: number; step?: number }
export interface Motion { html: string; values: Record<string, string | number>; width: number; height: number; fps: number; duration: number }

const BLOCK = /<script[^>]*\bid=["']?fields["']?[^>]*>([\s\S]*?)<\/script>/i;
const TYPES = ['text', 'color', 'number', 'choice'];

export function motionFields(html: string): MotionField[] {
  const m = BLOCK.exec(html);
  if (!m) return [];
  let list: unknown;
  try { list = JSON.parse(m[1]!); } catch (e) { throw new Error(`The fields list is not valid JSON: ${(e as Error).message}`); }
  if (!Array.isArray(list)) throw new Error('The fields list must be a JSON array.');
  return list.map((f) => {
    if (!f || !/^[a-z][\w-]*$/i.test(f.name || '')) throw new Error('Each field needs a name made of letters, digits, - or _.');
    if (f.value === undefined) throw new Error(`Field "${f.name}" needs a value.`);
    return { ...f, label: f.label || f.name, type: TYPES.includes(f.type) ? f.type : 'text' };
  });
}

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The page with its values filled in. Text is escaped, so words typed by hand can never become markup or code. */
export function fillMotion(html: string, values: Record<string, string | number> = {}): string {
  const fields = new Map(motionFields(html).map((f) => [f.name, f]));
  const block = BLOCK.exec(html)?.[0];
  const body = block ? html.replace(block, '') : html;
  return body.replace(/\{\{\s*([\w-]+)\s*\}\}/g, (_, name: string) => {
    const f = fields.get(name);
    if (!f) throw new Error(`{{${name}}} is used in the page but is not in its fields list.`);
    const v = values[name] ?? f.value;
    if (f.type === 'color') return /^(#[0-9a-f]{3,8}|[a-z]+)$/i.test(String(v)) ? String(v) : String(f.value).replace(/[^#\w]/g, '');
    if (f.type === 'number') return String(Number.isFinite(Number(v)) ? Number(v) : Number(f.value) || 0);
    return escape(String(v)).replace(/\n/g, '<br>');
  });
}
