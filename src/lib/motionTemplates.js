// Ready-made motion graphics. Each is a whole page (see packages/engine/src/motion.ts): its fields are what a person
// or an agent may change. Sizes are in vmin, so every template fits wide, square and tall videos.
const page = (fields, css, body, script = '') => `<!doctype html>
<html><head>
<script type="application/json" id="fields">${JSON.stringify(fields, null, 1)}</script>
<style>
*{box-sizing:border-box;margin:0}
body{font-family:Inter,sans-serif;-webkit-font-smoothing:antialiased}
${css.trim()}
</style></head>
<body>
${body.trim()}
${script ? `<script>\n${script.trim()}\n</script>\n` : ''}</body></html>`;
const f = (name, label, value, type = 'text', more = {}) => ({ name, label, type, value, ...more });

export const MOTION_TEMPLATES = [
  {
    id: 'kinetic', name: 'Kinetic title', about: 'Words rise in one after another', duration: 3,
    html: page([f('title', 'Title', 'Made with care'), f('color', 'Text', '#ffffff', 'color'), f('accent', 'Accent', '#00bec8', 'color')], `
body{display:grid;place-items:center;text-align:center;color:{{color}}}
h1{font:800 15vmin/1.02 Poppins;letter-spacing:-.03em;max-width:86vw;text-shadow:0 .6vmin 3vmin #0007}
h1 span{display:inline-block;overflow:hidden;vertical-align:bottom;padding:.06em .1em}
h1 i{display:inline-block;font-style:normal;animation:up .7s cubic-bezier(.2,.9,.2,1) both}
hr{width:22vmin;height:1.2vmin;margin:3vmin auto 0;border:0;border-radius:1vmin;background:{{accent}};animation:grow .6s .5s cubic-bezier(.2,.9,.2,1) both}
@keyframes up{from{transform:translateY(110%)}}@keyframes grow{from{transform:scaleX(0)}}`, '<main><h1 id="t">{{title}}</h1><hr></main>', `
const h=document.getElementById('t'),w=h.textContent.trim().split(/\\s+/);h.textContent='';
w.forEach((x,i)=>{const s=document.createElement('span'),k=document.createElement('i');k.textContent=x;k.style.animationDelay=i*.09+'s';s.append(k);h.append(s,' ')});`),
  },
  {
    id: 'lower-third', name: 'Name card', about: 'A name and a role, bottom left', duration: 4,
    html: page([f('name', 'Name', 'Your name'), f('role', 'Role', 'What you do'), f('accent', 'Accent', '#00bec8', 'color'), f('panel', 'Panel', '#14181d', 'color')], `
.card{position:absolute;left:6vw;bottom:10vh;display:flex;color:#fff}
.bar{width:1.2vmin;background:{{accent}};animation:bar .45s cubic-bezier(.2,.9,.2,1) both;transform-origin:bottom}
.box{background:{{panel}};padding:2.6vmin 4.4vmin 2.8vmin 3.2vmin;animation:open .6s .2s cubic-bezier(.2,.9,.2,1) both}
b{display:block;font:700 6.6vmin/1.15 Poppins;animation:in .5s .45s ease-out both}
span{display:block;font:600 3.5vmin/1.4 Inter;opacity:.8;margin-top:.5vmin;animation:in2 .5s .58s ease-out both}
@keyframes bar{from{transform:scaleY(0)}}@keyframes open{from{clip-path:inset(0 100% 0 0)}to{clip-path:inset(0)}}
@keyframes in{from{opacity:0;transform:translateX(-2vmin)}}@keyframes in2{from{opacity:0;transform:translateX(-2vmin)}to{opacity:.8}}`, '<div class="card"><div class="bar"></div><div class="box"><b>{{name}}</b><span>{{role}}</span></div></div>'),
  },
  {
    id: 'counter', name: 'Counter', about: 'A number that counts up', duration: 3,
    html: page([f('from', 'From', 0, 'number'), f('to', 'To', 100, 'number'), f('unit', 'After the number', '%'), f('label', 'Label', 'of the way there'), f('color', 'Text', '#ffffff', 'color'), f('accent', 'Accent', '#00bec8', 'color')], `
body{display:grid;place-items:center;text-align:center;color:{{color}};text-shadow:0 .6vmin 3vmin #0008}
b{display:block;font:800 30vmin/1 Poppins;letter-spacing:-.05em;font-variant-numeric:tabular-nums}
b small{font-size:.5em;color:{{accent}};letter-spacing:0}
span{display:block;font:600 5vmin/1.3 Inter;margin-top:1vmin}`, '<main><b><i id="n" style="font-style:normal"></i><small>{{unit}}</small></b><span>{{label}}</span></main>', `
const n=document.getElementById('n'),a={{from}},z={{to}},d=Number.isInteger(a)&&Number.isInteger(z)?0:1;
window.frame=(t)=>{const p=Math.min(1,t/1.6),e=1-Math.pow(1-p,4);n.textContent=(a+(z-a)*e).toLocaleString('en',{minimumFractionDigits:d,maximumFractionDigits:d})};frame(0);`),
  },
  {
    id: 'quote', name: 'Quote', about: 'A line of speech with its speaker', duration: 5,
    html: page([f('quote', 'Quote', 'The best camera is the one you have with you.'), f('by', 'Who said it', 'Chase Jarvis'), f('color', 'Text', '#ffffff', 'color'), f('panel', 'Behind the text', '#101418', 'color')], `
body{display:grid;place-items:center;color:{{color}}}
main{width:78vw;padding:7vmin 8vmin;background:color-mix(in srgb,{{panel}} 82%,transparent);border-radius:4vmin;animation:in .6s cubic-bezier(.2,.9,.2,1) both}
p{font:400 8vmin/1.15 "Instrument Serif"}p::before{content:'\\201C'}p::after{content:'\\201D'}
span{display:block;margin-top:3vmin;font:600 3vmin Inter;opacity:.75;animation:by .5s .5s both}
@keyframes in{from{opacity:0;transform:translateY(5vmin) scale(.97)}}@keyframes by{from{opacity:0}to{opacity:.75}}`, '<main><p>{{quote}}</p><span>{{by}}</span></main>'),
  },
  {
    id: 'list', name: 'List', about: 'Up to five lines that arrive in turn', duration: 5,
    html: page([f('title', 'Heading', 'Today'), f('items', 'Lines (one per line)', 'Wake up early\nWalk the coast\nFind good coffee'), f('step', 'Seconds between lines', 0.5, 'number', { min: 0, max: 5, step: 0.1 }), f('color', 'Text', '#ffffff', 'color'), f('accent', 'Accent', '#00bec8', 'color')], `
body{display:grid;align-items:center;padding:0 9vw;color:{{color}};text-shadow:0 .4vmin 2.4vmin #0009}
h2{font:800 8vmin/1.1 Poppins;animation:in .5s both}
li{list-style:none;display:flex;align-items:center;gap:2.6vmin;font:600 5vmin/1.25 Inter;margin-top:2.4vmin;animation:in .5s cubic-bezier(.2,.9,.2,1) both}
li::before{content:'';flex:none;width:2vmin;height:2vmin;border-radius:.6vmin;background:{{accent}}}ul{padding:0}
@keyframes in{from{opacity:0;transform:translateX(-5vmin)}}`, '<main><h2>{{title}}</h2><ul id="l">{{items}}</ul></main>', `
const l=document.getElementById('l'),x=l.innerHTML.split(/<br\\s*\\/?>/i);l.innerHTML='';
x.filter((s)=>s.trim()).slice(0,5).forEach((s,i)=>{const e=document.createElement('li');e.innerHTML='<span>'+s+'</span>';e.style.animationDelay=.4+i*{{step}}+'s';l.append(e)});`),
  },
  {
    id: 'end-card', name: 'End card', about: 'A closing screen with a call to action', duration: 5,
    html: page([f('title', 'Title', 'Thanks for watching'), f('action', 'Button', 'Follow for more'), f('handle', 'Handle or link', '@yourname'), f('background', 'Background', '#0f1d24', 'color'), f('accent', 'Accent', '#00bec8', 'color')], `
body{display:grid;place-items:center;text-align:center;color:#fff}
.bg{position:fixed;inset:0;background:radial-gradient(circle at 50% 20%,color-mix(in srgb,{{accent}} 28%,{{background}}),{{background}} 65%);animation:fade .5s both}
main{position:relative}h1{font:800 11vmin/1.08 Poppins;letter-spacing:-.02em;max-width:84vw;animation:in .6s .15s cubic-bezier(.2,.9,.2,1) both}
b{display:inline-block;margin-top:5vmin;padding:2.4vmin 5vmin;border-radius:9vmin;background:{{accent}};color:#04191b;font:700 4.4vmin Inter;animation:pop .5s .6s cubic-bezier(.3,1.6,.5,1) both}
span{display:block;margin-top:3.4vmin;font:600 3.6vmin Inter;animation:in .5s .85s both}
@keyframes fade{from{opacity:0}}@keyframes in{from{opacity:0;transform:translateY(4vmin)}}@keyframes pop{from{opacity:0;transform:scale(.6)}}`, '<div class="bg"></div><main><h1>{{title}}</h1><b>{{action}}</b><span>{{handle}}</span></main>'),
  },
];
export const motionTemplate = (id) => MOTION_TEMPLATES.find((t) => t.id === id);
