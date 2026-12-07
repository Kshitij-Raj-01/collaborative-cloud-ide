import * as Y from 'yjs';
import type {EditorDocument} from './document';
import {SYNTAX_TEXT_LIMIT,syntaxTokens,type SyntaxLanguage} from './syntax';
import type {WrapPair} from './wrap-selection';

// Pair only in a code gap. Do not change the ordinary behavior before an
// identifier or within a lexically recognized string/comment/property.
export function canAutoPair(text:string,caret:number,language:SyntaxLanguage):boolean{
  if(!Number.isInteger(caret)||caret<0||caret>text.length)return false;
  if(caret<text.length&&!/[\s)\]},;]/.test(text[caret]))return false;
  for(const token of syntaxTokens(text,language,SYNTAX_TEXT_LIMIT)){
    if(token.start<caret&&token.end>=caret&&['string','comment','property'].includes(token.kind))return false;
  }
  return true;
}

type Closer={start:Y.RelativePosition;end:Y.RelativePosition;char:string};
export class AutoPairTracker{
  private closers:Closer[]=[];
  constructor(private model:EditorDocument){}

  record(at:number,pair:WrapPair):void{
    this.closers.push({
      start:Y.createRelativePositionFromTypeIndex(this.model.text,at,0),
      end:Y.createRelativePositionFromTypeIndex(this.model.text,at+1,-1),
      char:pair[1],
    });
    if(this.closers.length>128)this.closers.shift();
  }

  // The two anchors must still surround exactly the generated character.
  // Deleted closers collapse to an empty range and cannot consume a key.
  consume(caret:number,key:string):boolean{
    for(let i=this.closers.length-1;i>=0;i--){
      const marker=this.closers[i];
      const start=Y.createAbsolutePositionFromRelativePosition(marker.start,this.model.doc)?.index;
      const end=Y.createAbsolutePositionFromRelativePosition(marker.end,this.model.doc)?.index;
      if(start===undefined||end!==start+1||this.model.value[start]!==marker.char){this.closers.splice(i,1);continue;}
      if(start===caret&&marker.char===key){this.closers.splice(i,1);return true;}
    }
    return false;
  }
}
