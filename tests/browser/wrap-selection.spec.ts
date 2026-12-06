import {test,expect,type Page} from '@playwright/test';
const editor=(page:Page)=>page.getByRole('textbox',{name:'Code editor',exact:true});
async function range(page:Page,start:number,end:number,direction:'forward'|'backward'='forward'){await editor(page).evaluate((input:HTMLTextAreaElement,value)=>{input.focus();input.setSelectionRange(value.start,value.end,value.direction);input.dispatchEvent(new Event('select',{bubbles:true}));},{start,end,direction});}
async function wrap(page:Page,name:'parentheses'|'brackets'|'braces'){await page.getByRole('button',{name:'Command palette',exact:true}).click();await page.getByRole('combobox',{name:'Find a command'}).fill(`Wrap selection in ${name}`);await page.getByRole('option',{name:`Wrap selection in ${name}`,exact:true}).click();}
async function selection(page:Page){return editor(page).evaluate((input:HTMLTextAreaElement)=>({start:input.selectionStart,end:input.selectionEnd,direction:input.selectionDirection}));}

test('wraps selected Unicode with directional selection, one undo and mobile controls',async({page},testInfo)=>{
  await page.setViewportSize({width:390,height:844});await page.goto('/');await editor(page).fill('say 🌍 now');await range(page,4,6,'backward');await wrap(page,'brackets');await expect(editor(page)).toHaveValue('say [🌍] now');expect(await selection(page)).toEqual({start:5,end:7,direction:'backward'});await expect(editor(page)).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath('wrap-selection-mobile.png'),fullPage:true});
  await page.getByRole('button',{name:'Undo',exact:true}).click();await expect(editor(page)).toHaveValue('say 🌍 now');await page.getByRole('button',{name:'Redo',exact:true}).click();await expect(editor(page)).toHaveValue('say [🌍] now');
  await page.getByRole('button',{name:'Save draft',exact:true}).click();await page.reload();await expect(editor(page)).toHaveValue('say [🌍] now');await expect(page.getByRole('button',{name:'Undo',exact:true})).toBeDisabled();
});
test('collapsed pair places caret inside and refuses growth during composition',async({page})=>{
  await page.goto('/');await editor(page).fill('ab');await range(page,1,1);await wrap(page,'parentheses');await expect(editor(page)).toHaveValue('a()b');expect(await selection(page)).toMatchObject({start:2,end:2});await editor(page).pressSequentially('x');await expect(editor(page)).toHaveValue('a(x)b');
  await editor(page).fill('x'.repeat(102400));await range(page,0,0);await wrap(page,'braces');await expect(page.getByRole('alert')).toContainText('100 KiB');await expect(editor(page)).toHaveValue('x'.repeat(102400));
  await editor(page).evaluate(input=>input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true})));await expect(page.getByRole('button',{name:'Command palette',exact:true})).toBeDisabled();await editor(page).evaluate(input=>input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:''})));
});
test('typing an opening delimiter wraps selected text while a plain caret uses native input',async({page})=>{
  await page.goto('/');await editor(page).fill('🌍');
  for(const [key,wrapped] of [['(','(🌍)'],['[','[🌍]'],['{','{🌍}']] as const){
    await range(page,0,2,'backward');await editor(page).press(key);await expect(editor(page)).toHaveValue(wrapped);expect(await selection(page)).toEqual({start:1,end:3,direction:'backward'});
    await page.getByRole('button',{name:'Undo',exact:true}).click();await expect(editor(page)).toHaveValue('🌍');
  }
  await range(page,2,2);await editor(page).press('(');await expect(editor(page)).toHaveValue('🌍(');expect(await selection(page)).toMatchObject({start:3,end:3});
  await range(page,0,2);await editor(page).evaluate(input=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'[',isComposing:true,bubbles:true,cancelable:true})));await expect(editor(page)).toHaveValue('🌍(');
});
test('wrapping preserves peer edits inside the selection and independent undo',async({browser})=>{
  const first=await browser.newContext(),second=await browser.newContext();try{const a=await first.newPage(),b=await second.newPage(),room=`wrap-${crypto.randomUUID().slice(0,10)}`;await Promise.all([a.goto(`/?room=${room}`),b.goto(`/?room=${room}`)]);for(const page of [a,b])await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await editor(a).fill('alpha');await expect(editor(b)).toHaveValue('alpha');await range(a,0,5);await editor(a).press('{');await expect(editor(b)).toHaveValue('{alpha}');await range(b,2,2);await editor(b).pressSequentially('REMOTE');await expect(editor(a)).toHaveValue('{aREMOTElpha}');
    await a.getByRole('button',{name:'Undo',exact:true}).click();await expect(editor(b)).toHaveValue('aREMOTElpha');await b.getByRole('button',{name:'Undo',exact:true}).click();await expect(editor(a)).toHaveValue('alpha');
  }finally{await first.close();await second.close();}
});
