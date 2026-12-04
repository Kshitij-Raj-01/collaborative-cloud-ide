import { test,expect,type Page } from '@playwright/test';
const editor=(page:Page)=>page.getByRole('textbox',{name:'Code editor',exact:true});
async function rename(page:Page){await page.getByRole('button',{name:'Rename main.ts',exact:true}).click();await page.getByRole('textbox',{name:'Entry name'}).fill('data.json');await page.getByRole('button',{name:'Rename',exact:true}).click();}
async function format(page:Page){await page.getByRole('button',{name:'Command palette',exact:true}).click();await page.getByRole('combobox',{name:'Find a command'}).fill('Format JSON');await page.getByRole('option',{name:'Format JSON',exact:true}).click();}
test('JSON formatting preserves tokens, backward selection and one-step undo with saved reload and mobile controls',async({page},testInfo)=>{
  await page.goto('/');await rename(page);await page.setViewportSize({width:390,height:844});
  const source=' {"n":9007199254740993,"key":"🌍","n":-0} ',pretty='{\n  "n": 9007199254740993,\n  "key": "🌍",\n  "n": -0\n}';await editor(page).fill(source);
  const start=source.indexOf('🌍');await editor(page).evaluate((input:HTMLTextAreaElement,at)=>{input.focus();input.setSelectionRange(at,at+2,'backward');},start);
  await format(page);await expect(editor(page)).toHaveValue(pretty);await expect(editor(page)).toBeFocused();
  expect(await editor(page).evaluate((input:HTMLTextAreaElement)=>[input.value.slice(input.selectionStart,input.selectionEnd),input.selectionDirection])).toEqual(['🌍','backward']);
  await editor(page).press('Control+z');await expect(editor(page)).toHaveValue(source);await editor(page).press('Control+Shift+z');await expect(editor(page)).toHaveValue(pretty);
  await page.getByRole('button',{name:'Save draft',exact:true}).click();await page.reload();await expect(editor(page)).toHaveValue(pretty);await expect(page.getByRole('button',{name:'Undo',exact:true})).toBeDisabled();
  await format(page);await expect(page.getByRole('button',{name:'Undo',exact:true})).toBeDisabled();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.screenshot({path:testInfo.outputPath('format-json-mobile.png'),fullPage:true});
});
test('JSON formatting rejects syntax and growth without mutating files and is unavailable outside JSON or during composition',async({page})=>{
  await page.goto('/');await page.getByRole('button',{name:'Command palette',exact:true}).click();await page.getByRole('combobox',{name:'Find a command'}).fill('Format JSON');await expect(page.getByRole('option',{name:'Format JSON',exact:true})).toBeDisabled();await page.getByRole('combobox',{name:'Find a command'}).press('Escape');await rename(page);
  for(const [source,error] of [['{"x":}','Invalid JSON'],['['+'0,'.repeat(30000)+'0]','100 KiB']]){await editor(page).fill(source);await format(page);await expect(page.getByRole('alert')).toContainText(error);await expect(editor(page)).toHaveValue(source);}
  await editor(page).fill('{"x":1}');await editor(page).evaluate(input=>input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true})));await expect(page.getByRole('button',{name:'Command palette',exact:true})).toBeDisabled();await editor(page).evaluate(input=>input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:''})));await expect(editor(page)).toHaveValue('{"x":1}');
});
test('offline JSON formatting preserves concurrent token edits and each collaborators undo',async({browser})=>{
  const first=await browser.newContext(),second=await browser.newContext();try{
    const a=await first.newPage(),b=await second.newPage(),room=`json-${crypto.randomUUID().slice(0,12)}`;await Promise.all([a.goto(`/?room=${room}`),b.goto(`/?room=${room}`)]);for(const page of [a,b])await expect(page.getByTestId('connection-status')).toHaveText('Synced to local server');
    await rename(a);await expect(b.getByRole('button',{name:'Rename data.json',exact:true})).toBeVisible();const source='{"name":"alpha","n":1}';await editor(a).fill(source);await expect(editor(b)).toHaveValue(source);
    await first.setOffline(true);await expect(a.getByTestId('connection-status')).toHaveText(/Disconnected/);await format(a);await expect(editor(a)).toHaveValue('{\n  "name": "alpha",\n  "n": 1\n}');
    await editor(b).evaluate((input:HTMLTextAreaElement)=>{const start=input.value.indexOf('alpha')+1;input.focus();input.setSelectionRange(start,start+1);});await editor(b).pressSequentially('REMOTE');
    await first.setOffline(false);const combined='{\n  "name": "aREMOTEpha",\n  "n": 1\n}';await expect(editor(a)).toHaveValue(combined);await expect(editor(b)).toHaveValue(combined);
    await a.getByRole('button',{name:'Undo',exact:true}).click();await expect(editor(b)).toHaveValue('{"name":"aREMOTEpha","n":1}');await b.getByRole('button',{name:'Undo',exact:true}).click();await expect(editor(a)).toHaveValue(source);
  }finally{await first.setOffline(false);await first.close();await second.close();}
});
