import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import * as actions from './actions.js';
import * as store from './store.js';
import * as playback from './playback.js';
import { runTool } from './agentTools.js';
import { snapshot } from './components/Preview.jsx';
import './styles.css';

// handles for automated tests and for poking at the editor from the developer tools
window.__cutline = { actions, store, playback, runTool, snap: snapshot };

createRoot(document.getElementById('root')).render(<App />);
