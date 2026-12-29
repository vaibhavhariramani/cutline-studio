// A small menu at a point on the screen: used for right-clicks, "+" buttons and the "@" list.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';

export default function Menu({ at, items, close }) {
  const ref = useRef(null), [pos, setPos] = useState({ left: at.x, top: at.y, visibility: 'hidden' });
  useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect();
    setPos({ left: Math.max(6, Math.min(at.x, innerWidth - r.width - 6)), top: at.y + r.height > innerHeight - 6 ? Math.max(6, (at.above ?? at.y) - r.height) : at.y });
    ref.current.querySelector('button:not(:disabled)')?.focus();
  }, [at.x, at.y]);
  useEffect(() => {
    const out = (e) => { if (!ref.current?.contains(e.target)) close(); };
    window.addEventListener('pointerdown', out, true); window.addEventListener('blur', close);
    return () => { window.removeEventListener('pointerdown', out, true); window.removeEventListener('blur', close); };
  }, []);
  const onKey = (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...ref.current.querySelectorAll('button:not(:disabled)')], i = all.indexOf(document.activeElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return (
    <div className="menu" role="menu" ref={ref} style={pos} onKeyDown={onKey}>
      {items.filter(Boolean).map((it, i) => (it === '-' ? <hr key={i} /> : it.head ? <div key={i} className="menu-head">{it.head}</div> : (
        <button key={i} role="menuitem" disabled={it.disabled} className={it.danger ? 'danger' : ''} onClick={() => { close(); it.run(); }}>
          <span className="menu-ico">{it.icon && <Icon name={it.icon} size={15} />}</span><span className="grow">{it.label}</span>{it.key && <kbd>{it.key}</kbd>}
        </button>
      )))}
    </div>
  );
}
