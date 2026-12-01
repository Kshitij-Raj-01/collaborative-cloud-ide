import { createRoot } from 'react-dom/client';
import { AuthGate } from './account/AuthGate';
import './styles.css';

createRoot(document.getElementById('root')!).render(<AuthGate />);
