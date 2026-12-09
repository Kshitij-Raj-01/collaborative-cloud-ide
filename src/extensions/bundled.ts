import type { CodeRoomExtension } from './api';

export const bundledExtensions: readonly CodeRoomExtension[] = [
  {
    id: 'text-tools', name: 'Text tools', description: 'Transform selected text without changing other parts of the shared file.',
    commands: [
      { id: 'uppercase', label: 'Uppercase selection', keywords: 'case transform selected text', supports: ({ selection }) => selection.end > selection.start,
        edit: ({ text, selection }) => ({ ...selection, text: text.slice(selection.start, selection.end).toLocaleUpperCase() }) },
      { id: 'lowercase', label: 'Lowercase selection', keywords: 'case transform selected text', supports: ({ selection }) => selection.end > selection.start,
        edit: ({ text, selection }) => ({ ...selection, text: text.slice(selection.start, selection.end).toLocaleLowerCase() }) },
    ],
  },
  {
    id: 'js-tools', name: 'JavaScript tools', description: 'Small JavaScript and TypeScript editing commands.',
    commands: [
      { id: 'log-selection', label: 'Wrap selection in console.log', keywords: 'javascript typescript log debug expression', supports: ({ path, selection }) => /\.[cm]?[jt]sx?$/.test(path) && selection.end > selection.start,
        edit: ({ text, selection }) => ({ ...selection, text: `console.log(${text.slice(selection.start, selection.end)});` }) },
    ],
  },
];
