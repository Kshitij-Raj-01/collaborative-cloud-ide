import { validateJson } from './json-validation';
import { MAX_BYTES, type Replacement, type Selection } from './document';

// Only rewrite whitespace between validated tokens. Never stringify parsed data:
// that would round large numbers, collapse duplicate keys or reorder object keys.
export function formatJson(text:string, selection:Selection):{changes:Replacement[];selection:Selection}{
  const {start,end}=selection;
  const splitsPair=(at:number)=>at>0&&at<text.length&&/[\ud800-\udbff]/.test(text[at-1])&&/[\udc00-\udfff]/.test(text[at]);
  if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>text.length||splitsPair(start)||splitsPair(end))throw new Error('Invalid JSON formatting selection.');
  if(text.length>MAX_BYTES||new TextEncoder().encode(text).length>MAX_BYTES)throw new Error('JSON formatting supports files up to 100 KiB.');
  const validation=validateJson(text);if(!validation.valid)throw new Error(`Invalid JSON: ${validation.message} Line ${validation.line}, column ${validation.column}. The file is unchanged.`);
  const changes:Replacement[]=[],pieces:string[]=[];let offset=0,depth=0,previous='',length=0;
  const append=(value:string)=>{length+=value.length;if(length>MAX_BYTES)throw new Error('Formatted JSON exceeds 100 KiB. The file is unchanged.');pieces.push(value);};
  for(const match of text.matchAll(/"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:]+/g)){
    const token=match[0],at=match.index,closing=token==='}'||token===']';
    const empty=(previous==='{'&&token==='}')||(previous==='['&&token===']');
    if(closing)depth--;
    let gap='';
    if(previous&&!empty){if(closing||previous==='{'||previous==='['||previous===',')gap='\n'+'  '.repeat(depth);else if(previous===':')gap=' ';}
    if(text.slice(offset,at)!==gap)changes.push({start:offset,end:at,text:gap});
    append(gap);append(token);offset=at+token.length;previous=token;
    if(token==='{'||token==='['){depth++;if(depth>128)throw new Error('JSON formatting supports nesting up to 128 levels. The file is unchanged.');}
  }
  const tail=text.endsWith('\n')?'\n':'';
  if(text.slice(offset)!==tail)changes.push({start:offset,end:text.length,text:tail});append(tail);
  if(new TextEncoder().encode(pieces.join('')).length>MAX_BYTES)throw new Error('Formatted JSON exceeds 100 KiB. The file is unchanged.');
  const mapped=(position:number)=>{let delta=0;for(const change of changes){if(position<change.start)break;if(position<change.end)return change.start+delta+Math.min(position-change.start,change.text.length);delta+=change.text.length-(change.end-change.start);}return position+delta;};
  return {changes,selection:{start:mapped(start),end:mapped(end),direction:selection.direction}};
}
