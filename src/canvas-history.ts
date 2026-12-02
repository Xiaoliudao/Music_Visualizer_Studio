import {useCallback,useRef,useState} from 'react';
import type {Project} from './project.ts';

const limit=64;
export function useProjectHistory(initial:Project) {
  const [project,display]=useState(initial);
  const [revision,repaint]=useState(0);
  const current=useRef(project);
  const previous=useRef<Project[]>([]);
  const next=useRef<Project[]>([]);
  const batch=useRef<Project|null>(null);
  const show=useCallback((value:Project)=>{
    if(current.current===value) return;
    current.current=value;
    display(value);
  },[]);
  const push=useCallback((value:Project)=>{
    previous.current=[...previous.current.slice(1-limit),value];
    next.current=[];
    repaint(value=>value+1);
  },[]);
  const finish=useCallback(()=>{
    const from=batch.current;
    batch.current=null;
    if(from && from!==current.current) push(from);
  },[push]);
  const begin=useCallback(()=>{
    finish();
    batch.current=current.current;
  },[finish]);
  const edit=useCallback((update:Project|((previous:Project)=>Project))=>{
    const from=current.current;
    const value=typeof update==='function'?update(from):update;
    if(from===value) return;
    if(!batch.current) push(from);
    show(value);
  },[push,show]);
  const replace=useCallback((value:Project,clear=false)=>{
    batch.current=null;
    if(clear) {previous.current=[];next.current=[];repaint(value=>value+1);}
    show(value);
  },[show]);
  const cancel=useCallback(()=>{
    if(batch.current) show(batch.current);
    batch.current=null;
  },[show]);
  const undo=useCallback(()=>{
    finish();
    const last=previous.current.pop();
    if(!last) return;
    next.current.push(current.current);
    show(last);
    repaint(value=>value+1);
  },[finish,show]);
  const redo=useCallback(()=>{
    finish();
    const last=next.current.pop();
    if(!last) return;
    previous.current.push(current.current);
    show(last);
    repaint(value=>value+1);
  },[finish,show]);
  return {project,current,edit,replace,begin,finish,cancel,undo,redo,revision,
    canUndo:previous.current.length>0,canRedo:next.current.length>0};
}

