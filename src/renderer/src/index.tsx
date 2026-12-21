import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

function App() {
  const [versionLabel, setVersionLabel] = useState('Загрузка версии…');

  useEffect(() => {
    void window.amadeus.getVersion().then(
      (version) => setVersionLabel(`Версия ${version}`),
      () => setVersionLabel('Версия недоступна'),
    );
  }, []);

  return (
    <main>
      <h1>Amadeus</h1>
      <p>Помощник для работы с кодом</p>
      <p>{versionLabel}</p>
    </main>
  );
}

const root = document.getElementById('root');
if (!root) {
  throw new Error('Не найден корневой элемент Amadeus');
}

createRoot(root).render(<App />);
