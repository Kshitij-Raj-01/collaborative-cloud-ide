import type { ProjectEntry } from './import';

export type ProjectTemplate = 'node' | 'react';

function file(path: string, text: string): ProjectEntry { return { path, kind: 'file', text }; }

// Keep starter files in the same bounded text format used by ZIP import.
// Dependencies are declared here; installing them is a separate runtime step.
export function projectTemplate(kind: ProjectTemplate): ProjectEntry[] {
  if (kind === 'node') return [
    file('package.json', JSON.stringify({ name: 'coderoom-node-app', version: '1.0.0', private: true, type: 'module', scripts: { start: 'node src/server.js', cli: 'node src/index.js' } }, null, 2) + '\n'),
    file('src/index.js', 'const name = process.argv[2] ?? "CodeRoom";\nconsole.log(`Hello from ${name}!`);\n'),
    file('src/server.js', 'import { createServer } from "node:http";\n\nconst port = Number(process.env.PORT ?? 5173);\ncreateServer((_request, response) => {\n  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });\n  response.end("<!doctype html><html><body><h1>Hello from CodeRoom Node!</h1><p>Edit this server with your teammates.</p></body></html>");\n}).listen(port, "127.0.0.1", () => console.log(`Node app listening on ${port}`));\n'),
    file('README.md', '# Node project\n\nIn a shared CodeRoom workspace, open **Runtime**, select this project folder, then choose **Run project** to start the HTTP app and preview. Add npm registry packages to `dependencies` in package.json; CodeRoom prepares them on environment start. Existing saved code edits reload the preview. Select `src/index.js` and use **Run file** for the CLI example. Outside CodeRoom, use `npm start`.\n'),
  ];
  return [
    file('package.json', JSON.stringify({ name: 'coderoom-react-app', version: '1.0.0', private: true, type: 'module', scripts: { dev: 'vite --host 0.0.0.0', build: 'tsc --noEmit && vite build' }, dependencies: { react: '19.3.1', 'react-dom': '19.3.1' }, devDependencies: { '@types/react': '19.3.3', '@types/react-dom': '19.3.0', '@vitejs/plugin-react': '6.3.0', typescript: '7.0.2', vite: '8.4.0' } }, null, 2) + '\n'),
    file('index.html', '<!doctype html>\n<html lang="en">\n  <head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>CodeRoom React</title></head>\n  <body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body>\n</html>\n'),
    file('tsconfig.json', JSON.stringify({ compilerOptions: { target: 'ES2022', useDefineForClassFields: true, lib: ['ES2022', 'DOM', 'DOM.Iterable'], module: 'ESNext', skipLibCheck: true, moduleResolution: 'Bundler', allowImportingTsExtensions: true, resolveJsonModule: true, isolatedModules: true, noEmit: true, jsx: 'react-jsx', strict: true }, include: ['src', 'vite.config.ts'] }, null, 2) + '\n'),
    file('vite.config.ts', 'import { defineConfig } from "vite";\nimport react from "@vitejs/plugin-react";\n\nexport default defineConfig({ plugins: [react()], cacheDir: "/tmp/coderoom-vite-cache", server: { hmr: false, watch: { usePolling: true, interval: 500 } } });\n'),
    file('src/vite-env.d.ts', '/// <reference types="vite/client" />\n'),
    file('src/main.tsx', 'import React from "react";\nimport { createRoot } from "react-dom/client";\nimport App from "./App";\nimport "./style.css";\n\ncreateRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);\n'),
    file('src/App.tsx', 'export default function App() {\n  return <main><h1>Hello from CodeRoom!</h1><p>Edit src/App.tsx with your teammates.</p></main>;\n}\n'),
    file('src/style.css', ':root { font-family: system-ui, sans-serif; color: #e8eef8; background: #141c2b; }\nbody { margin: 0; }\nmain { max-width: 48rem; margin: 5rem auto; padding: 2rem; }\n'),
    file('README.md', '# React project\n\nPrepare the fixed image once with `npm run runtime:setup -- --react`. In a shared CodeRoom workspace, open **Runtime**, select this project folder, then choose **Run project** to start the app and preview. No per-project install is needed for the pinned starter; extra npm registry packages declared in package.json are prepared when the environment starts. Existing saved code edits reload the preview. Outside CodeRoom, use `npm install` and `npm run dev`.\n'),
  ];
}
