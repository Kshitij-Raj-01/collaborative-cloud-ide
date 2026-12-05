import { MAX_BYTES, type Selection } from './document';
import { syntaxTokens, SYNTAX_TEXT_LIMIT, type SyntaxLanguage } from './syntax';

// Complete lexical scan: unlike rendering, navigation must not interpret the
// uncolored tail after the 4000-token display budget as ordinary code.
function bracketPair(text:string,caret:number,language:SyntaxLanguage):[number,number]{
  if(!Number.isInteger(caret)||caret<0||caret>text.length)throw new Error('Invalid bracket navigation position.');
  if(text.length>MAX_BYTES||new TextEncoder().encode(text).length>MAX_BYTES)throw new Error('Bracket navigation supports files up to 100 KiB.');
  const opening='([{',closing=')]}',stack:{char:string;at:number}[]=[],pairs=new Map<number,number>();
  for(const token of syntaxTokens(text,language,SYNTAX_TEXT_LIMIT)){
    if(token.kind==='string'||token.kind==='comment'||token.kind==='property')continue;
    for(let i=token.start;i<token.end;i++){
      const char=text[i];
      // The existing lexer cannot distinguish regex literals from division.
      // Refuse ambiguous slash syntax rather than jump into a regex character set.
      if(language==='script'&&char==='/')throw new Error('Bracket navigation cannot safely scan script slash expressions yet.');
      if(opening.includes(char))stack.push({char,at:i});
      else if(closing.includes(char)){
        const prior=stack.pop();if(!prior||opening.indexOf(prior.char)!==closing.indexOf(char))throw new Error('Mismatched brackets. Check the active file.');
        pairs.set(prior.at,i);pairs.set(i,prior.at);
      }
    }
  }
  if(stack.length)throw new Error('Unclosed brackets. Check the active file.');
  const at=pairs.has(caret)?caret:caret>0&&pairs.has(caret-1)?caret-1:null;
  if(at===null)throw new Error('Place the caret immediately before or after a code bracket.');
  return [at,pairs.get(at)!];
}

export function matchingBracket(text:string,caret:number,language:SyntaxLanguage):number{
  return bracketPair(text,caret,language)[1];
}

// Only select the interior. Keep the active endpoint toward the paired side,
// so an invocation from a closing bracket creates a backward selection.
export function bracketContents(text:string,caret:number,language:SyntaxLanguage):Selection{
  const [at,other]=bracketPair(text,caret,language);
  return {start:Math.min(at,other)+1,end:Math.max(at,other),direction:at<other?'forward':'backward'};
}
