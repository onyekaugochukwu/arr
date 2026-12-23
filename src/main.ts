import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { app, helpRequest } from './state.svelte';
import { engine } from './r/client';
import { navigation } from './editor/setup';
import { revealers } from './editor/models';
import { terminal } from './terminal/instance';

document.documentElement.dataset.theme = app.settings.theme;
navigation.notify = (text) => app.toast('info', text);
navigation.help = (topic) => {
  app.side = 'help';
  app.sideOpen = true;
  helpRequest.topic = topic;
};
navigation.open = (path, line, column) => {
  app.open(path);
  setTimeout(() => revealers.get(path)?.(line, column), 300);
};
const runnerMode = new URLSearchParams(location.search).get('pair') === 'runner';
if (runnerMode) {
  // PairPal (Accord) embeds arr to run code in the host's browser: no window, no samples.
  void import('./pair/runner');
} else {
  mount(App, { target: document.getElementById('app')! });
  app.start();
}

// The service worker makes arr work offline and marks the page cross-origin isolated,
// which lets webR share memory with the page (faster, and readline() works everywhere).
if (!runnerMode && 'serviceWorker' in navigator && location.protocol.startsWith('http') && !import.meta.env.DEV) {
  let switching = false;
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    if (!switching) return;
    await app.flushAll();
    location.reload();
  });
  navigator.serviceWorker
    .register('./sw.js')
    .then((reg) => {
      // The page needs to come from the service worker to be isolated: on the first visit,
      // and sometimes after a reload the browser served straight from the network.
      // Reload (at most twice in a row, so a browser that can't isolate isn't stuck reloading).
      const tries = Number(sessionStorage.getItem('arr:coi-reload') ?? 0);
      if (crossOriginIsolated) sessionStorage.removeItem('arr:coi-reload');
      else if (tries < 2) {
        navigator.serviceWorker.ready.then(() => {
          sessionStorage.setItem('arr:coi-reload', String(tries + 1));
          location.reload();
        });
      }
      // A new version is downloaded in the background; offer it instead of switching mid-lesson.
      const offer = () => {
        if (reg.waiting && navigator.serviceWorker.controller) {
          app.updateReady = () => {
            switching = true;
            reg.waiting?.postMessage('skip-waiting');
          };
        }
      };
      offer();
      reg.addEventListener('updatefound', () => {
        reg.installing?.addEventListener('statechange', offer);
      });
      const check = () => reg.update().catch(() => {});
      setInterval(check, 60 * 60_000);
      document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
    })
    .catch(() => {});
}

// Files in folders opened from the computer may change in other programs.
window.addEventListener('focus', () => app.checkLocalChanges());

// Save unsaved work if the tab is hidden or closed, and warn before closing with unsaved changes.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') app.flushAll();
});
window.addEventListener('pagehide', () => app.flushAll());
window.addEventListener('beforeunload', (e) => {
  if (app.tabs.some((t) => t.dirty)) {
    app.flushAll();
    e.preventDefault();
  }
});

// Used by the automated tests and handy in the browser console.
(window as any).arr = { app, engine, terminal };
