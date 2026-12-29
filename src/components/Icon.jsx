// The interface's icons (lucide, ISC licence), at one size and weight.
import {
  AArrowUp, ArrowDown, ArrowUp, AtSign, AudioLines, Blend, Captions, Check, ChevronDown, ChevronLeft, ChevronRight, Circle, Clapperboard, Clock3, Cloud, Contrast, Copy, Diamond, Download, Eye, EyeOff, FileText, Film, Flag, FlipHorizontal2, FlipVertical2, FolderOpen, FolderSearch, Focus, GripVertical, History, House, Image, KeyRound, Layers, Lock, LockOpen, Magnet, Maximize, Menu, MessageSquare, Minus, MousePointer2, Music, PanelBottom, PanelLeft, PanelRight, Pause, Play, Plug, Plus, Redo2, RotateCw, Scan, Scissors, Search, Send, Settings, Share, Shapes, SkipBack, SkipForward, Snowflake, Sparkles, SplitSquareHorizontal, Square, SquareDashedMousePointer, Trash2, Type, Undo2, Upload, Volume2, VolumeX, WandSparkles, X, ZoomIn, ZoomOut, ArrowLeftToLine, ArrowRightToLine, ListCollapse, ListFilter, ArrowDownUp,
} from 'lucide-react';

const ALL = {
  textsize: AArrowUp, down: ArrowDown, up: ArrowUp, at: AtSign, audio: AudioLines, transitions: Blend, captions: Captions, check: Check, chevron: ChevronDown, left: ChevronLeft, right: ChevronRight, dot: Circle, scene: Clapperboard, clock: Clock3, cloud: Cloud, filters: Contrast, copy: Copy, key: Diamond, download: Download, eye: Eye, eyeoff: EyeOff,
  transcript: FileText, video: Film, flag: Flag, mirror: FlipHorizontal2, flipv: FlipVertical2, folder: FolderOpen, scan: FolderSearch, focus: Focus, grip: GripVertical, history: History, home: House, image: Image, apikey: KeyRound, media: Layers, lock: Lock, unlock: LockOpen, magnet: Magnet, full: Maximize, menu: Menu, chat: MessageSquare, minus: Minus, pointer: MousePointer2, music: Music,
  panelbottom: PanelBottom, panelleft: PanelLeft, panelright: PanelRight, pause: Pause, play: Play, plug: Plug, plus: Plus, redo: Redo2, rotate: RotateCw, fit: Scan, cut: Scissors, search: Search, send: Send, settings: Settings, share: Share, motion: Shapes, back: SkipBack, forward: SkipForward, freeze: Snowflake, sparkle: Sparkles, split: SplitSquareHorizontal, stop: Square, area: SquareDashedMousePointer, trash: Trash2, text: Type, undo: Undo2, upload: Upload,
  sound: Volume2, mute: VolumeX, effects: WandSparkles, close: X, zoomin: ZoomIn, zoomout: ZoomOut, trimleft: ArrowLeftToLine, trimright: ArrowRightToLine, ripple: ListCollapse, only: ListFilter, sort: ArrowDownUp,
};
export default function Icon({ name, size = 16, ...rest }) {
  const C = ALL[name];
  return C ? <C size={size} strokeWidth={1.7} aria-hidden {...rest} /> : null;
}
// a button that is only an icon: the title is also its name for screen readers
export const IconButton = ({ icon, title, on, size, className = '', ...rest }) => (
  <button className={`ib${on ? ' on' : ''} ${className}`} title={title} aria-label={title.split(/ \(|:/)[0]} aria-pressed={on === undefined ? undefined : Boolean(on)} {...rest}><Icon name={icon} size={size} /></button>
);
