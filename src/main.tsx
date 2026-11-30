import { createRoot } from 'react-dom/client';
import { Workbench } from './workspace/Workbench';
import './styles.css';

createRoot(document.getElementById('root')!).render(<Workbench />);
