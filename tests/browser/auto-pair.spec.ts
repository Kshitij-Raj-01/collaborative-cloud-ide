import {test,expect,type Page} from '@playwright/test';
const editor=(page:Page)=>page.getByRole('textbox',{name:'Code editor',exact:true});
async function caret(page:Page,at:number){await editor(page).evaluate((input:HTMLTextAreaElement,position)=>{input.focus();input.setSelectionRange(position,position);},at);}
async function position(page:Page){return editor(page).evaluate((input:HTMLTextAreaElement)=>[input.selectionStart,input.selectionEnd]);}

test('typing at a code gap creates a pair and skips only its generated closer',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});await page.goto('/');await editor(page).fill('const result = ');await caret(page,15);await editor(page).press('(');await expect(editor(page)).toHaveValue('const result = ()');expect(await position(page)).toEqual([16,16]);
  await editor(page).pressSequentially('value');await expect(editor(page)).toHaveValue('const result = (value)');await editor(page).press(')');await expect(editor(page)).toHaveValue('const result = (value)');expect(await position(page)).toEqual([22,22]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath('auto-pair-mobile.png'),fullPage:true});
  await page.getByRole('button',{name:'Undo',exact:true}).click();await expect(editor(page)).toHaveValue('const result = ()');await page.getByRole('button',{name:'Undo',exact:true}).click();await expect(editor(page)).toHaveValue('const result = ');
});
test('nested pairs keep distinct generated closers and ordinary existing closers are not skipped',async({page})=>{
  await page.goto('/');await editor(page).fill('');await caret(page,0);await editor(page).press('(');await editor(page).press('[');await expect(editor(page)).toHaveValue('([])');expect(await position(page)).toEqual([2,2]);
  await editor(page).press(']');expect(await position(page)).toEqual([3,3]);await editor(page).press(')');expect(await position(page)).toEqual([4,4]);await expect(editor(page)).toHaveValue('([])');
  await editor(page).fill(')');await caret(page,0);await editor(page).press(')');await expect(editor(page)).toHaveValue('))');
});
test('code context, unsupported file and composition keep native typing',async({page})=>{
  await page.goto('/');await editor(page).fill('name');await caret(page,0);await editor(page).press('(');await expect(editor(page)).toHaveValue('(name');
  await editor(page).fill('// note');await caret(page,7);await editor(page).press('[');await expect(editor(page)).toHaveValue('// note[');
  await editor(page).fill('"text"');await caret(page,3);await editor(page).press('{');await expect(editor(page)).toHaveValue('"te{xt"');
  await editor(page).evaluate(input=>input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true})));await editor(page).evaluate(input=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'(',isComposing:true,bubbles:true,cancelable:true})));await expect(editor(page)).toHaveValue('"te{xt"');await editor(page).evaluate(input=>input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:''})));
  await page.getByRole('button',{name:'Rename main.ts',exact:true}).click();await page.getByRole('textbox',{name:'Entry name'}).fill('notes.txt');await page.getByRole('button',{name:'Rename',exact:true}).click();await editor(page).fill('');await caret(page,0);await editor(page).press('{');await expect(editor(page)).toHaveValue('{');
});
test('a peer insertion moves the tracked closer and undo leaves peer text intact',async({browser})=>{
  const first=await browser.newContext(),second=await browser.newContext();try{const a=await first.newPage(),b=await second.newPage(),room=`auto-pair-${crypto.randomUUID().slice(0,10)}`;await Promise.all([a.goto(`/?room=${room}`),b.goto(`/?room=${room}`)]);for(const page of [a,b])await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await editor(a).fill('');await caret(a,0);await editor(a).press('(');await expect(editor(b)).toHaveValue('()');await caret(b,1);await editor(b).pressSequentially('PEER');await expect(editor(a)).toHaveValue('(PEER)');await caret(a,5);await editor(a).press(')');await expect(editor(b)).toHaveValue('(PEER)');expect(await position(a)).toEqual([6,6]);
    await a.getByRole('button',{name:'Undo',exact:true}).click();await expect(editor(b)).toHaveValue('PEER');await b.getByRole('button',{name:'Undo',exact:true}).click();await expect(editor(a)).toBeEmpty();
  }finally{await first.close();await second.close();}
});
