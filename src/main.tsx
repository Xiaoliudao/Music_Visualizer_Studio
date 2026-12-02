import {createRoot} from 'react-dom/client';
import {App} from './App.tsx';
import {ThumbnailView} from './ThumbnailView.tsx';
import './studio.css';
import './library.css';
import './lyrics-studio.css';

const ticket=/^\/thumbnail-frame\/([a-f0-9-]{36})$/.exec(window.location.pathname)?.[1];
createRoot(document.getElementById('root')!).render(ticket?<ThumbnailView ticket={ticket}/>:<App/>);

