import type { Replacement, Selection } from './document';

export type WrapPair = '()' | '[]' | '{}';

// Insert only delimiters around an existing range. The body keeps its Yjs
// character identities, so a collaborator's edits inside it stay independent.
export function wrapSelection(text:string,selection:Selection,pair:WrapPair):{changes:Replacement[];selection:Selection}{
  const {start,end}=selection;
  const splitsPair=(at:number)=>at>0&&at<text.length&&/[\ud800-\udbff]/.test(text[at-1])&&/[\udc00-\udfff]/.test(text[at]);
  if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>text.length||splitsPair(start)||splitsPair(end))throw new RangeError('Invalid wrap selection.');
  if(!['()','[]','{}'].includes(pair))throw new Error('Unsupported wrap pair.');
  const [open,close]=pair;
  if(start===end)return {changes:[{start,end,text:pair}],selection:{start:start+1,end:start+1,direction:selection.direction}};
  return {
    changes:[{start,end:start,text:open},{start:end,end,text:close}],
    selection:{start:start+1,end:end+1,direction:selection.direction},
  };
}
