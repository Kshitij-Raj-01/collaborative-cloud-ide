// Runs only inside the restricted container. Builtins, descriptor-relative walks,
// no followed links, bounded reads and before/after metadata checks constrain export.
export const nodeRuntimeExport = String.raw`
const fs = require('node:fs'); const C=fs.constants;
const entries=[]; let total=0; const skipDependencies=process.argv[1]==='with-dependencies';
function same(a,b) { return a.ino===b.ino && a.size===b.size && a.mtimeMs===b.mtimeMs && a.ctimeMs===b.ctimeMs; }
function walk(fd, prefix) {
 const anchor='/proc/self/fd/'+fd, before=fs.fstatSync(fd);
 for(const name of fs.readdirSync(anchor)) {
  if(entries.length>=64) throw Error('Runtime has more than 64 entries.');
  const path=prefix?prefix+'/'+name:name, target=anchor+'/'+name;
  const stat=fs.lstatSync(target);
  if(skipDependencies && !prefix && name==='node_modules' && stat.isSymbolicLink() && fs.readlinkSync(target)==='/dependencies') continue;
  if(!stat.isDirectory()&&!stat.isFile() || stat.isSymbolicLink() || stat.nlink>1&&!stat.isDirectory()) throw Error('Runtime links and special files cannot be imported.');
  const child=fs.openSync(target,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK|(stat.isDirectory()?C.O_DIRECTORY:0));
  try {
   const opened=fs.fstatSync(child); if(!same(stat,opened)) throw Error('Runtime files changed during capture.');
   if(stat.isDirectory()) { entries.push({path,kind:'folder',text:''}); walk(child,path); }
   else {
    if(stat.size>102400 || total+stat.size>2097152) throw Error('Runtime text exceeds file/workspace limits.');
    const bytes=Buffer.alloc(stat.size+1); let size=0,n;
    while(size<bytes.length && (n=fs.readSync(child,bytes,size,bytes.length-size,null))>0) size+=n;
    if(size!==stat.size || !same(opened,fs.fstatSync(child))) throw Error('Runtime files changed during capture.');
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes.subarray(0,size));
    if(text.includes('\0')) throw Error('Binary runtime files cannot be imported.');
    total+=size; entries.push({path,kind:'file',text});
   }
  } finally { fs.closeSync(child); }
 }
 if(!same(before,fs.fstatSync(fd))) throw Error('Runtime folders changed during capture.');
}
const root=fs.openSync('/workspace',C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{walk(root,'');}finally{fs.closeSync(root);}
process.stdout.write(JSON.stringify(entries));`;
export const pythonRuntimeExport = String.raw`
import os, stat, json
entries=[]
total=0
def same(a,b):
 return (a.st_ino,a.st_size,a.st_mtime_ns,a.st_ctime_ns)==(b.st_ino,b.st_size,b.st_mtime_ns,b.st_ctime_ns)
def walk(fd,prefix):
 global total
 before=os.fstat(fd)
 for name in os.listdir(fd):
  if len(entries)>=64: raise ValueError('Runtime has more than 64 entries.')
  path=prefix+'/'+name if prefix else name
  info=os.stat(name,dir_fd=fd,follow_symlinks=False)
  folder=stat.S_ISDIR(info.st_mode)
  if not (folder or stat.S_ISREG(info.st_mode)) or (not folder and info.st_nlink>1): raise ValueError('Runtime links and special files cannot be imported.')
  child=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|(os.O_DIRECTORY if folder else 0),dir_fd=fd)
  try:
   opened=os.fstat(child)
   if not same(info,opened): raise ValueError('Runtime files changed during capture.')
   if folder:
    entries.append(dict(path=path,kind='folder',text=''))
    walk(child,path)
   else:
    if info.st_size>102400 or total+info.st_size>2097152: raise ValueError('Runtime text exceeds file/workspace limits.')
    chunks=[]; size=0
    while size<=info.st_size:
     part=os.read(child,info.st_size+1-size)
     if not part: break
     chunks.append(part); size+=len(part)
    if size!=info.st_size or not same(opened,os.fstat(child)): raise ValueError('Runtime files changed during capture.')
    text=b''.join(chunks).decode('utf-8')
    if '\0' in text: raise ValueError('Binary runtime files cannot be imported.')
    total+=size; entries.append(dict(path=path,kind='file',text=text))
  finally: os.close(child)
 if not same(before,os.fstat(fd)): raise ValueError('Runtime folders changed during capture.')
root=os.open('/workspace',os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
try: walk(root,'')
finally: os.close(root)
print(json.dumps(entries,ensure_ascii=False))
`;
