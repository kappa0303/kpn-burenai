import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

function Foundation() {
  const [status, setStatus] = useState('確認中');
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/health', { cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data: unknown = await response.json();
        if (!data || typeof data !== 'object' || !('mode' in data) || data.mode !== 'local' ||
          !('ai' in data) || data.ai !== 'mock' || !('status' in data) || data.status !== 'ok') throw new Error();
        setStatus('接続済み');
      })
      .catch(() => { if (!controller.signal.aborted) setStatus('API に接続できません'); });
    return () => controller.abort();
  }, []);
  return <main>
    <h1>会議支援の開発環境</h1>
    <p>ローカル API と合成データで開発するための画面です。</p>
    <dl><div><dt>ローカル API</dt><dd role="status">{status}</dd></div>
      <div><dt>AI プロバイダー</dt><dd>Mock</dd></div></dl>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Foundation />);
