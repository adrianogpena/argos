import { mount } from 'svelte';
import App from './App.svelte';
import { interceptLinks, show } from './lib/router.svelte.js';
import { refreshSession, session, watchConnection } from './lib/session.svelte.js';
import { applyTheme } from './lib/theme.js';
import './styles/argos.css';
import './styles/app.css';

applyTheme();
interceptLinks();
watchConnection();

const boot = async () => {
  await refreshSession();
  await show(location.pathname);
};

mount(App, { target: document.getElementById('app') as HTMLElement });
void boot();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void import('workbox-window').then(({ Workbox }) => {
    const wb = new Workbox('/sw.js');
    wb.addEventListener('waiting', () => {
      session.update = () => {
        wb.addEventListener('controlling', () => location.reload());
        wb.messageSkipWaiting();
      };
    });
    void wb.register();
  });
}
