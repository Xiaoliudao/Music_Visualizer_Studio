import {useEffect,useRef} from 'react';
import type {ReactNode} from 'react';

export function LibraryDialog({title,close,children,wide=false,busy=false}:{
  title:string;close:()=>void;children:ReactNode;wide?:boolean;busy?:boolean;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal();},[]);
  return <dialog ref={dialog} className={'library-dialog'+(wide?' wide':'')} aria-label={title}
    onCancel={event=>{event.preventDefault();if(!busy) close();}}
    onClick={event=>{if(event.target===event.currentTarget&&!busy) close();}}>
    <div className="library-dialog-content">
      <header><h2>{title}</h2><button type="button" className="icon-button" disabled={busy} aria-label="关闭" onClick={close}>×</button></header>
      {children}
    </div>
  </dialog>;
}
export function TileImage({url,fallback,alt=''}:{url?:string|null;fallback:string;alt?:string}) {
  return <div className={'library-tile-image '+(!url?'tile-placeholder':'')}>
    {url?<img src={url} alt={alt} loading="lazy"/>:<div aria-hidden="true" className="tile-fallback"><i/><i/><i/><b>{fallback}</b></div>}
  </div>;
}

