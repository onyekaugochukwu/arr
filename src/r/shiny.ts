// Runs Shiny apps in the browser. The approach follows Posit's shinylive (MIT licence):
//  - The App tab shows an iframe at ./__shiny/<app>/. arr's service worker catches its
//    requests and hands them to this page, which asks R (kernel.R's .arr$shiny_http).
//  - Shiny's websocket is replaced, inside the iframe, by a MessageChannel to this page,
//    which passes messages to and from R.
//  - A short timer runs Shiny's housekeeping (timers, reactive updates).
import type { WebR } from 'webr';

const enc = new TextEncoder();
const rstr = (s: string) => JSON.stringify(s);

/** Put into every page the app serves: makes Shiny talk to this page instead of a server. */
const SOCKET_SCRIPT = `<script>(function(){
  var app = location.pathname.replace(/.*\\/__shiny\\/([^/]+)\\/.*$/, '$1');
  function PortSocket(port){ var s=this; s.readyState=0; s.port=port; s.binaryType='blob';
    port.onmessage=function(e){ var m=e.data;
      if(m.type==='open'){ s.readyState=1; s.onopen&&s.onopen({}); }
      else if(m.type==='message'){ s.onmessage&&s.onmessage({data:m.data}); }
      else if(m.type==='close'){ s.readyState=3; s.onclose&&s.onclose({code:1000,reason:'',wasClean:true}); } };
    port.start(); }
  PortSocket.prototype.send=function(d){ this.port.postMessage({type:'message',data:d}); };
  PortSocket.prototype.close=function(){ if(this.readyState===3) return; this.readyState=3; this.port.postMessage({type:'close'}); this.onclose&&this.onclose({code:1000,reason:'',wasClean:true}); };
  function install(){ if(!window.Shiny) return setTimeout(install, 5);
    window.Shiny.createSocket=function(){ var ch=new MessageChannel(); parent.postMessage({type:'arr-shiny-socket', app:app}, '*', [ch.port2]); return new PortSocket(ch.port1); }; }
  install();
})();</script>`;

export class ShinyRunner {
  private apps = new Set<string>();
  private sockets = new Map<number, { app: string; port: MessagePort }>();
  private nextSocket = 1;
  private ticking = false;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private webR: () => WebR) {
    window.addEventListener('message', (e) => {
      if (e.data?.type === 'arr-shiny-socket' && e.ports[0] && this.apps.has(e.data.app)) void this.openSocket(e.data.app, e.ports[0]);
    });
    navigator.serviceWorker?.addEventListener('message', (e) => {
      if (e.data?.type === 'arr-shiny-http' && e.ports[0]) void this.http(e.data, e.ports[0]);
    });
  }

  /** R started an app (it printed a shinyApp(), or runApp() was called). */
  opened(app: string) {
    this.apps.add(app);
    this.timer ??= setInterval(() => void this.tick(), 120);
  }

  async stop(app: string) {
    this.apps.delete(app);
    for (const [id, s] of this.sockets) {
      if (s.app !== app) continue;
      s.port.postMessage({ type: 'close' });
      this.sockets.delete(id);
    }
    await this.webR().evalRVoid(`.arr$shiny_stop(${rstr(app)})`).catch(() => {});
    if (!this.apps.size && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Every app is gone when R restarts. */
  reset() {
    for (const s of this.sockets.values()) s.port.postMessage({ type: 'close' });
    this.sockets.clear();
    this.apps.clear();
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async tick() {
    if (this.ticking || !this.apps.size) return;
    this.ticking = true;
    try {
      await this.webR().evalRVoid('.arr$shiny_tick()', { captureStreams: false } as never);
    } catch {
      /* R is restarting */
    } finally {
      this.ticking = false;
    }
  }

  private async http(req: { app: string; method: string; path: string; query: string; body?: ArrayBuffer }, port: MessagePort) {
    const webR = this.webR();
    try {
      const id = Math.random().toString(36).slice(2);
      const bodyFile = req.body && req.body.byteLength ? `/tmp/arr/shiny-req-${id}` : '';
      if (bodyFile) await webR.FS.writeFile(bodyFile, new Uint8Array(req.body!));
      const out = `/tmp/arr/shiny-resp-${id}`;
      const meta = JSON.parse(
        await webR.evalRString(`.arr$shiny_http(${rstr(req.app)}, ${rstr(req.method)}, ${rstr(req.path)}, ${rstr(req.query)}, ${rstr(bodyFile)}, ${rstr(out)})`),
      );
      let body: Uint8Array = await webR.FS.readFile(out).catch(() => new Uint8Array());
      void webR.FS.unlink(out).catch(() => {});
      if (bodyFile) void webR.FS.unlink(bodyFile).catch(() => {});
      const headers: Record<string, string> = meta.headers ?? {};
      const type = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';
      if (/text\/html/i.test(type)) {
        const html = new TextDecoder().decode(body);
        body = enc.encode(html.includes('</body>') ? html.replace('</body>', `${SOCKET_SCRIPT}</body>`) : html + SOCKET_SCRIPT);
      }
      port.postMessage({ status: meta.status ?? 200, headers, body }, [body.buffer]);
    } catch (e: any) {
      port.postMessage({ status: 500, headers: { 'Content-Type': 'text/plain' }, body: enc.encode(`The app could not answer: ${e?.message ?? e}`) });
    }
  }

  private async openSocket(app: string, port: MessagePort) {
    const id = this.nextSocket++;
    this.sockets.set(id, { app, port });
    const webR = this.webR();
    port.onmessage = async (e) => {
      const m = e.data;
      if (m?.type === 'message') {
        await webR.evalRVoid(`.arr$shiny_ws_message(${rstr(app)}, ${id}, ${rstr(typeof m.data === 'string' ? m.data : '')})`).catch((err) => console.warn('arr shiny:', err));
      } else if (m?.type === 'close') {
        this.sockets.delete(id);
        await webR.evalRVoid(`.arr$shiny_ws_close(${rstr(app)}, ${id})`).catch(() => {});
      }
    };
    port.start();
    try {
      await webR.evalRVoid(`.arr$shiny_ws_open(${rstr(app)}, ${id})`);
      port.postMessage({ type: 'open' });
      void this.tick();
    } catch (err) {
      console.warn('arr shiny: could not open the app connection', err);
      port.postMessage({ type: 'close' });
    }
  }

  /** A message from R for one of the app's connections. */
  toClient(data: { app: string; id: number; type: string; message: string }) {
    const s = this.sockets.get(Number(data.id));
    if (!s) return;
    if (data.type === 'message') s.port.postMessage({ type: 'message', data: data.message });
    else if (data.type === 'close') {
      s.port.postMessage({ type: 'close' });
      this.sockets.delete(Number(data.id));
    }
  }
}
