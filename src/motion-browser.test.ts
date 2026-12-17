import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { describe, expect, it } from 'vitest';

const browserPath = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].find(existsSync);

describe.skipIf(!browserPath)('mouvement de l’accueil dans un navigateur local', () => {
  it('conserve le cycle pendant les actualisations et respecte les deux réglages', async () => {
    const root = process.cwd();
    const app = readFileSync(join(root, 'public/app.js'), 'utf8')
      .replace(/^import \{ Terminal \}.*\r?\n/m, 'const Terminal = class {};\n')
      .replace(/^import \{ FitAddon \}.*\r?\n/m, 'const FitAddon = class {};\n')
      .replace(/\r?\ninit\(\);\s*$/, '\nwindow.motionFixture = {state, refreshAzure, navigate}; init();');
    const html = `<!doctype html><html lang="fr" data-motion="off"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head>
      <body><div id="app"></div><div id="toast-region"></div><script>
      window.featureFixture = { enabled:true, calls:[], refreshes:0, greetingDelay:800 };
      const nativeInterval = window.setInterval.bind(window);
      window.setInterval = (callback, delay, ...args) => delay === 2000 && String(callback).includes('greetingWordEl')
        ? nativeInterval(() => setTimeout(() => callback(...args), featureFixture.greetingDelay), delay)
        : nativeInterval(callback, delay, ...args);
      window.fetch = async (url, options={}) => {
        const path=String(url); let data;
        if (path === '/api/features') {
          featureFixture.calls.push(options.method || 'GET');
          if (options.method === 'PUT') featureFixture.enabled = JSON.parse(options.body).animations;
          data={features:[{id:'animations',name:'Animations',description:'Animations de Dragon Board.',enabled:featureFixture.enabled}]};
        } else if (path === '/api/state') data={repoContext:null,azureConnectionRevision:'local',azureOrganization:'https://exemple.local'};
        else if (path === '/api/connections/azure-devops') data={connected:true};
        else if (path === '/api/azure-devops') {
          featureFixture.refreshes++;
          data={displayName:'Camille Exemple',azureConnectionRevision:'local',workItems:[],pullRequests:[],errors:[]};
        } else if (path.includes('/api/calendar')) data={range:{currentWeek:'2026-12-14',today:'2026-12-16'},entries:[]};
        else if (path === '/api/setup') data={checks:[]};
        else if (path === '/api/statistics') data={status:'idle',statistics:null};
        else data={connected:false,counts:{},entries:[],notes:[]};
        return new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}});
      };
      </script><script type="module" src="/app.js"></script></body></html>`;
    const files: Record<string, [string | Buffer, string]> = {
      '/': [html, 'text/html'],
      '/app.js': [app, 'text/javascript'],
      '/style.css': [readFileSync(join(root, 'public/style.css')), 'text/css'],
      '/work-items.js': [readFileSync(join(root, 'public/work-items.js')), 'text/javascript'],
      '/assets/fonts/ibm-plex-sans-latin.woff2': [readFileSync(join(root, 'public/assets/fonts/ibm-plex-sans-latin.woff2')), 'font/woff2'],
    };
    const server = createServer((req, res) => {
      const file = files[req.url ?? ''];
      if (!file) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': file[1] }); res.end(file[0]);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Serveur local indisponible');
    const base = `http://127.0.0.1:${address.port}`;
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|PASS)$/i.test(name)));
    const browser = spawn(browserPath!, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--disable-extensions', '--proxy-server=127.0.0.1:9', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--remote-debugging-port=0', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'dragon-motion-'))}`, base,
    ], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    let socket: WebSocket | undefined;
    try {
      let endpoint = '';
      browser.stderr!.on('data', (data: Buffer) => { endpoint ||= String(data).match(/DevTools listening on (ws:\/\/\S+)/)?.[1] ?? ''; });
      await waitFor(() => !!endpoint);
      const port = new URL(endpoint).port;
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as Array<{ type: string; url: string; webSocketDebuggerUrl: string }>;
      const page = pages.find((item) => item.type === 'page' && item.url.startsWith(base));
      if (!page) throw new Error('Page locale introuvable');
      socket = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise<void>((resolve, reject) => { socket!.once('open', resolve); socket!.once('error', reject); });
      let id = 0;
      const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
      socket.on('message', (raw) => {
        const message = JSON.parse(String(raw)), request = pending.get(message.id);
        if (!request) return;
        pending.delete(message.id);
        if (message.error) request.reject(new Error(message.error.message)); else request.resolve(message.result);
      });
      const send = (method: string, params = {}): Promise<unknown> => new Promise((resolve, reject) => {
        const requestId = ++id; pending.set(requestId, { resolve, reject }); socket!.send(JSON.stringify({ id: requestId, method, params }));
      });
      const evaluate = async <T = unknown>(expression: string): Promise<T> => {
        const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }) as {
          result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } };
        };
        if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
        return result.result.value;
      };
      const shot = async (name: string, clip?: {x:number;y:number;width:number;height:number;scale:number}) => {
        if (!process.env.DRAGON_MOTION_SHOTS) return;
        const image = await send('Page.captureScreenshot', { format: 'png', ...(clip ? {clip} : {}) }) as { data: string };
        writeFileSync(join(process.env.DRAGON_MOTION_SHOTS, name), Buffer.from(image.data, 'base64'));
      };
      const space = async () => {
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
      };
      await waitFor(() => evaluate('!!document.querySelector(".greeting-word")'));
      expect(await evaluate('featureFixture.calls.includes("GET")')).toBe(true);
      console.log('Préférence système vue par le navigateur :', await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"));
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await waitFor(() => evaluate('document.documentElement.dataset.motion === "on"'));
      await send('Emulation.setDeviceMetricsOverride', { width: 1325, height: 844, deviceScaleFactor: 1, mobile: false });
      await shot('dragon-motion-active.png');
      await evaluate(`window.sampleMotion = (duration, refresh) => new Promise(resolve => {
        const samples=[], starts=[], start=performance.now(), initialRefreshes=featureFixture.refreshes;
        let targeted=false, targetedRefreshes=0, lastPair='';
        const observer=new MutationObserver(records => {
          for (const record of records) {
            if (record.target === document.querySelector('.greeting-word') && record.target.dataset.greetingPhase === 'crossfade') {
              const pair=record.target.querySelector('.greeting-word-current').textContent + ' → ' + record.target.querySelector('.greeting-word-next').textContent;
              if (pair !== lastPair) { starts.push({time:performance.now(),pair}); lastPair=pair; }
              if (refresh && !targeted) {
                targeted=true;
                for (const delay of [100, 300]) setTimeout(async () => { await motionFixture.refreshAzure(); targetedRefreshes++; },delay);
              }
            }
          }
        });
        observer.observe(document.querySelector('#app'),{subtree:true,attributes:true,attributeFilter:['data-greeting-phase']});
        const updates=refresh ? setInterval(() => motionFixture.refreshAzure(),1200) : null;
        const sample=(timestamp) => {
          const word=document.querySelector('.greeting-word'), current=word.querySelector('.greeting-word-current');
          const next=word.querySelector('.greeting-word-next'), name=document.querySelector('.greeting-name');
          const cr=current.getBoundingClientRect(), nr=name.getBoundingClientRect(), wr=word.getBoundingClientRect();
          const scene=document.querySelector('.greeting-scene').getBoundingClientRect();
          const nextRect=next?.getBoundingClientRect(), cs=getComputedStyle(current);
          const canvas=document.createElement('canvas'), context=canvas.getContext('2d'); context.font=cs.font;
          samples.push({time:timestamp-start, word:current.textContent, next:next?.textContent || '',
            oldOpacity:Number(cs.opacity), newOpacity:next ? Number(getComputedStyle(next).opacity) : 0,
            nextCount:word.querySelectorAll('.greeting-word-next').length,
            oldRight:cr.right, newRight:nextRect?.right || 0, nameX:nr.left, nameY:nr.top, nameHeight:nr.height,
            sceneX:scene.left, sceneY:scene.top, wordY:wr.top, wordHeight:wr.height, textY:cr.top, textHeight:cr.height,
            width:wr.width, glyphWidth:cr.width, fontSize:cs.fontSize, gap:nr.left-cr.right, space:context.measureText(' ').width,
            swordY:document.querySelector('.greeting-sword').getBoundingClientRect().y,
            flameWidth:document.querySelector('.greeting-flame').getBoundingClientRect().width,
            sceneWidth:document.querySelector('.greeting-scene').getBoundingClientRect().width,
            label:document.querySelector('.overview-heading h1').getAttribute('aria-label')});
          if (performance.now()-start < duration) requestAnimationFrame(sample);
          else { if (updates) clearInterval(updates); observer.disconnect();
            resolve({samples,starts,refreshes:featureFixture.refreshes-initialRefreshes,targetedRefreshes}); }
        };
        requestAnimationFrame(sample);
      })`);
      type Sample = { time:number; word:string; next:string; oldOpacity:number; newOpacity:number; nextCount:number; oldRight:number; newRight:number;
        nameX:number; nameY:number; nameHeight:number; sceneX:number; sceneY:number; wordY:number; wordHeight:number;
        textY:number; textHeight:number; width:number; glyphWidth:number; fontSize:string; gap:number; space:number;
        swordY:number; flameWidth:number; sceneWidth:number; label:string };
      type Run = { samples: Sample[]; starts:Array<{time:number;pair:string}>; refreshes:number; targetedRefreshes:number };
      const desktopTask = evaluate<Run>('sampleMotion(22000,true)');
      await waitFor(() => evaluate('document.querySelector(".greeting-word").dataset.greetingPhase === "crossfade"'));
      for (let frame=0; frame<6; frame++) {
        await shot(`dragon-crossfade-reel-${frame}.png`);
        await new Promise((resolve) => setTimeout(resolve, 65));
      }
      const desktop = await desktopTask;
      const idle = desktop.samples.filter((s) => !s.next);
      const widths: Record<string, {width:number;glyphWidth:number;fontSize:string;gap:number;space:number}> = {};
      for (const sample of idle) widths[sample.word] = {width:sample.width, glyphWidth:sample.glyphWidth, fontSize:sample.fontSize, gap:sample.gap, space:sample.space};
      console.log('Largeurs et espacements mesurés', JSON.stringify(widths));
      console.log('Actualisations', desktop.refreshes, 'dont pendant le fondu', desktop.targetedRefreshes);
      expect(Object.keys(widths).sort()).toEqual(['Bonjour', 'Ciao', 'Hello', 'Hola']);
      for (const value of Object.values(widths)) expect(Math.abs(value.gap-value.space)).toBeLessThan(1);
      expect(desktop.refreshes).toBeGreaterThanOrEqual(15);
      expect(desktop.targetedRefreshes).toBe(2);
      expect(desktop.starts.length).toBeGreaterThanOrEqual(9);
      const cadence = desktop.starts.slice(1).map((entry, i) => entry.time-desktop.starts[i]!.time);
      console.log('Intervalles entre débuts de fondu (ms) :', cadence.map((value) => Math.round(value)));
      for (const interval of cadence) {
        expect(interval).toBeGreaterThan(1800);
        expect(interval).toBeLessThan(2200);
      }
      expect(cadence.reduce((sum, value) => sum+value, 0)/cadence.length).toBeGreaterThan(1970);
      expect(cadence.reduce((sum, value) => sum+value, 0)/cadence.length).toBeLessThan(2030);
      expect(new Set(Object.values(widths).map((value) => value.fontSize)).size).toBe(1);
      expect(Math.max(...Object.values(widths).map((value) => value.width)) - Math.min(...Object.values(widths).map((value) => value.width))).toBeLessThan(1);
      expect(Math.abs(widths.Bonjour!.width - Math.max(...Object.values(widths).map((value) => value.glyphWidth)))).toBeLessThan(1);
      const crossfade = desktop.samples.filter((s) => s.next && s.oldOpacity > 0.05 && s.oldOpacity < 0.95 && s.newOpacity > 0.05 && s.newOpacity < 0.95);
      expect(crossfade.length).toBeGreaterThan(8);
      expect(new Set(desktop.samples.map((s) => s.label))).toEqual(new Set(['Bonjour Slayer Camille']));
      for (const sample of desktop.samples) {
        expect(sample.nextCount).toBeLessThanOrEqual(1);
        expect(sample.oldOpacity + sample.newOpacity).toBeGreaterThan(0.98);
        if (sample.oldOpacity > 0.02) expect(sample.oldRight).toBeLessThanOrEqual(sample.nameX + 0.5);
        if (sample.next && sample.newOpacity > 0.02) expect(sample.newRight).toBeLessThanOrEqual(sample.nameX + 0.5);
      }
      for (let i=1; i<desktop.samples.length; i++) {
        const prev=desktop.samples[i-1]!, current=desktop.samples[i]!;
        expect(Math.abs(current.nameX-desktop.samples[0]!.nameX)).toBeLessThanOrEqual(1);
        expect(Math.abs(current.nameY-prev.nameY)).toBeLessThan(0.5);
        for (const key of ['sceneX', 'sceneY', 'wordY', 'wordHeight', 'textY', 'textHeight', 'nameHeight'] as const) {
          expect(Math.abs(current[key]-desktop.samples[0]![key])).toBeLessThanOrEqual(1);
        }
        if (prev.next && current.next === prev.next && current.word === prev.word) {
          expect(Math.abs(current.oldOpacity-prev.oldOpacity)).toBeLessThanOrEqual((current.time-prev.time)*0.012+0.12);
          expect(Math.abs(current.newOpacity-prev.newOpacity)).toBeLessThanOrEqual((current.time-prev.time)*0.012+0.12);
        }
      }
      console.log('Déplacement maximal de Slayer entre deux images :',
        Math.max(...desktop.samples.slice(1).map((s, i) => Math.abs(s.nameX-desktop.samples[i]!.nameX))).toFixed(2), 'px');
      expect(Math.max(...desktop.samples.map((s) => s.swordY))-Math.min(...desktop.samples.map((s) => s.swordY))).toBeGreaterThan(1);
      expect(Math.max(...desktop.samples.map((s) => s.flameWidth))-Math.min(...desktop.samples.map((s) => s.flameWidth))).toBeGreaterThan(2);
      await evaluate('featureFixture.greetingDelay = 0');
      await waitFor(() => evaluate(`(() => {
        const word=document.querySelector('.greeting-word');
        if (word.dataset.greetingPhase !== 'crossfade') return false;
        const animations=[word,...word.children].flatMap(el => el.getAnimations());
        if (animations.length !== 2) return false;
        animations.forEach(animation => animation.pause());
        window.capturedGreetingAnimations=animations;
        return true;
      })()`));
      const frames: Array<{time:number;old:number;next:number;nameX:number}> = [];
      for (const time of [0,100,200,300,400,500,600,649]) {
        const frame = await evaluate<{time:number;old:number;next:number;nameX:number}>(`(() => {
          window.capturedGreetingAnimations.forEach(animation => { animation.currentTime=${time}; });
          const current=document.querySelector('.greeting-word-current'), next=document.querySelector('.greeting-word-next');
          return {time:${time},old:Number(getComputedStyle(current).opacity),next:Number(getComputedStyle(next).opacity),
            nameX:document.querySelector('.greeting-name').getBoundingClientRect().left};
        })()`);
        frames.push(frame);
        await shot(`dragon-crossfade-temps-${time}.png`, {x:265,y:90,width:380,height:55,scale:2});
      }
      await evaluate('window.capturedGreetingAnimations.forEach(animation => animation.play())');
      console.log('Images de transition (ms, opacités, position Slayer)', JSON.stringify(frames));
      expect(frames.some((f) => f.old > 0.1 && f.old < 0.9 && f.next > 0.1 && f.next < 0.9)).toBe(true);
      await waitFor(() => evaluate('!document.querySelector(".greeting-word").dataset.greetingPhase'));
      const otherTab = await send('Target.createTarget', {url:'about:blank'}) as {targetId:string};
      try {
        await send('Target.activateTarget', {targetId:otherTab.targetId});
        await waitFor(() => evaluate('document.visibilityState === "hidden"'));
        await new Promise((resolve) => setTimeout(resolve, 6200));
        await send('Page.bringToFront');
        await waitFor(() => evaluate('document.visibilityState === "visible"'));
        const returned = await evaluate<Run>('sampleMotion(6000,false)');
        expect(returned.samples.some((s) => s.next && s.oldOpacity > 0.05 && s.newOpacity > 0.05)).toBe(true);
        for (const sample of returned.samples.filter((s) => !s.next)) expect(Math.abs(sample.gap-sample.space)).toBeLessThan(1);
        console.log('Onglet masqué puis réactivé : cycle et fondu observés.');
      } finally {
        await send('Target.closeTarget', {targetId:otherTab.targetId});
      }
      await waitFor(() => evaluate('document.querySelector(".greeting-word").dataset.greetingPhase === "crossfade"'));
      await evaluate(`(() => { const end=performance.now()+2500; while (performance.now()<end) {} })()`);
      await evaluate('motionFixture.refreshAzure()');
      const delayed = await evaluate<Run>('sampleMotion(4500,false)');
      for (const sample of delayed.samples) {
        expect(sample.nextCount).toBeLessThanOrEqual(1);
        expect(sample.oldOpacity + sample.newOpacity).toBeGreaterThan(0.98);
        expect(Math.abs(sample.nameX-delayed.samples[0]!.nameX)).toBeLessThanOrEqual(1);
      }
      expect(delayed.samples.some((s) => s.next && s.oldOpacity > 0.05 && s.newOpacity > 0.05)).toBe(true);
      console.log('Blocage de 2500 ms et actualisation : reprise sans superposition ni disparition.');
      for (const width of [1920, 1325, 1000, 390]) for (const theme of ['dark', 'light']) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
        await evaluate(`document.querySelector('#app').dataset.theme=${JSON.stringify(theme)}`);
        const mobile = await evaluate<Run>(`sampleMotion(${width === 390 ? 8500 : 2600},false)`);
        expect(mobile.samples[0]!.sceneWidth).toBe(width === 390 ? 46 : 52);
        expect(mobile.samples.some((s) => s.next && s.oldOpacity > 0.05 && s.newOpacity > 0.05)).toBe(true);
        for (const sample of mobile.samples.filter((s) => !s.next)) expect(Math.abs(sample.gap-sample.space)).toBeLessThan(1);
        for (const sample of mobile.samples) {
          expect(sample.nextCount).toBeLessThanOrEqual(1);
          expect(sample.oldOpacity + sample.newOpacity).toBeGreaterThan(0.98);
          for (const key of ['nameX', 'nameY', 'sceneX', 'sceneY', 'wordY', 'wordHeight', 'textY', 'textHeight'] as const) {
            expect(Math.abs(sample[key]-mobile.samples[0]![key])).toBeLessThanOrEqual(1);
          }
          if (sample.oldOpacity > 0.02) expect(sample.oldRight).toBeLessThanOrEqual(sample.nameX + 0.5);
          if (sample.next && sample.newOpacity > 0.02) expect(sample.newRight).toBeLessThanOrEqual(sample.nameX + 0.5);
        }
        if (width === 390) expect(new Set(mobile.samples.filter((s) => !s.next).map((s) => s.word)).size).toBe(4);
        console.log('Géométrie', width, theme, JSON.stringify({
          slot: mobile.samples[0]!.width, slotHeight: mobile.samples[0]!.wordHeight,
          fontSize: mobile.samples[0]!.fontSize, gap: mobile.samples[0]!.gap,
          sceneWidth: mobile.samples[0]!.sceneWidth,
        }));
        await shot(`dragon-motion-actif-${width}-${theme}.png`);
      }
      await evaluate("motionFixture.navigate('features')");
      await waitFor(() => evaluate('!!document.querySelector(\'[aria-label="Animations"]\')'));
      await evaluate('document.querySelector(\'[aria-label="Animations"]\').focus()');
      await space();
      await waitFor(() => evaluate('featureFixture.calls.includes("PUT") && document.documentElement.dataset.motion === "off"'));
      expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Animations');
      await evaluate("motionFixture.navigate('overview')");
      expect(await evaluate('document.querySelector(".greeting-word-current").textContent')).toBe('Bonjour');
      expect(await evaluate('getComputedStyle(document.querySelector(".greeting-word")).animationName')).toBe('none');
      expect(await evaluate('!!document.querySelector(".greeting-word-next")')).toBe(false);
      expect(await evaluate('getComputedStyle(document.querySelector(".greeting-sword")).animationName')).toBe('none');
      await shot('dragon-motion-desactive-390.png');
      await evaluate('new Promise(resolve => setTimeout(resolve, 5200))');
      expect(await evaluate('document.querySelector(".greeting-word-current").textContent')).toBe('Bonjour');
      await evaluate("motionFixture.navigate('features')");
      await waitFor(() => evaluate('!!document.querySelector(\'[aria-label="Animations"]\')'));
      await evaluate('document.querySelector(\'[aria-label="Animations"]\').click()');
      await waitFor(() => evaluate('featureFixture.enabled && document.documentElement.dataset.motion === "on"'));
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await waitFor(() => evaluate('document.documentElement.dataset.motion === "off"'));
      await evaluate("motionFixture.navigate('overview')");
      for (const width of [1325, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await evaluate(`document.querySelector('#app').dataset.theme=${JSON.stringify(theme)}`);
          const notice = await evaluate<{visible:boolean;text:string;inside:boolean}>(`(() => {
            const el=document.querySelector('.motion-notice'), r=el.getBoundingClientRect();
            return {visible:!el.hidden && getComputedStyle(el).display!=='none',text:el.textContent,
              inside:r.left>=0 && r.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth};
          })()`);
          expect(notice.visible).toBe(true);
          expect(notice.inside).toBe(true);
          expect(notice.text).toContain('Windows 11');
          expect(notice.text).toContain('Accessibilité');
          await shot(`dragon-motion-reduit-${width}-${theme}.png`);
        }
      }
      expect(await evaluate('getComputedStyle(document.querySelector(".greeting-sword")).animationName')).toBe('none');
      expect(await evaluate('getComputedStyle(document.querySelector(".greeting-word")).animationName')).toBe('none');
      expect(await evaluate('!!document.querySelector(".greeting-word-next")')).toBe(false);
      await evaluate('new Promise(resolve => setTimeout(resolve, 5200))');
      expect(await evaluate('document.querySelector(".greeting-word-current").textContent')).toBe('Bonjour');
      await evaluate("motionFixture.navigate('features')");
      await waitFor(() => evaluate('!!document.querySelector(\'.features-card .motion-notice\')'));
      expect(await evaluate('!document.querySelector(".features-card .motion-notice").hidden')).toBe(true);
      await evaluate('document.querySelector(\'[aria-label="Animations"]\').click()');
      await waitFor(() => evaluate('!featureFixture.enabled && !document.querySelector(\'[aria-label="Animations"]\').disabled'));
      expect(await evaluate('document.querySelector(".features-card .motion-notice").hidden')).toBe(true);
      await evaluate('document.querySelector(\'[aria-label="Animations"]\').click()');
      await waitFor(() => evaluate('featureFixture.enabled && !document.querySelector(".features-card .motion-notice").hidden'));
      await evaluate("motionFixture.navigate('overview')");
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await waitFor(() => evaluate('document.documentElement.dataset.motion === "on" && document.querySelector(".motion-notice").hidden'));
    } finally {
      socket?.close(); browser.kill();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 150000);
});

async function waitFor(predicate: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Délai du navigateur local dépassé');
}
