import { describe, it, expect } from 'vitest';
import { createDocument,createNode,parseDocument } from './graph';
import { compileNode } from './recipes';
import { parsePlan } from './contract';

describe('H3 latent workflow',()=>{
  it('preserves the connected order and H3 settings through save and run',()=>{
    const doc=createDocument('test');
    const nodes=(['latent','continueAV','decodeAV'] as const).map((type,i)=>{
      const node=createNode(type,{x:i*400,y:0});
      if(node.data.type==='latent'||node.data.type==='continueAV'){
        node.data.prompt='Ball'; node.data.blocks='1,3'; node.data.sigma='0.2..0.8';
        node.data.versions=[{id:'v',runId:'r',index:0,createdAt:'now',source:'generated',media:{kind:'video',path:'E:/'+i+'.mp4'}}];
        node.data.activeVersionId='v';
      }
      return node;
    });
    doc.nodes=nodes;
    doc.edges=[[0,1,'in:clip'],[1,2,'in:clip:1'],[0,2,'in:clip:0']].map(([a,b,h],i)=>({id:'e'+i,source:nodes[Number(a)].id,target:nodes[Number(b)].id,sourceHandle:'out',targetHandle:String(h)}));
    const parsed=parseDocument(JSON.parse(JSON.stringify(doc)));
    expect(parsed.ok).toBe(true);
    if(!parsed.ok) return;
    for (const n of nodes){
      const r=compileNode(parsed.doc,n.id);
      expect(r.ok).toBe(true);
      if(!r.ok) continue;
      expect(parsePlan(r.plan).ok).toBe(true);
      expect(r.plan).toMatchObject(n.type==='decodeAV'?{inputs:['E:/0.mp4','E:/1.mp4']}:{sigma:'0.2..0.8',blocks:'1,3'});
    }
  });
});
