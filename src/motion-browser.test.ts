import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { describe, expect, it } from 'vitest';
import { FEATURES, FeatureFlags } from './feature-flags.js';

const browserPath = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].find(existsSync);

describe.skipIf(!browserPath)('mouvement de l’accueil dans un navigateur local', () => {
  it('conserve le cycle pendant les actualisations et respecte les deux réglages', async () => {
    const root = process.cwd();
    const flags = new FeatureFlags(join(mkdtempSync(join(tmpdir(), 'dragon-motion-flags-')), 'features.json'));
    const app = readFileSync(join(root, 'public/app.js'), 'utf8')
      .replace(/^import \{ Terminal \}.*\r?\n/m, 'const Terminal = class {};\n')
      .replace(/^import \{ FitAddon \}.*\r?\n/m, 'const FitAddon = class {};\n')
      .replace('const GREETING_FADE_MS = 650;', 'let GREETING_FADE_MS = 650;')
      .replace(/\r?\ninit\(\);\s*$/, '\nwindow.motionFixture = {state, refreshAzure, navigate, setTiming: ms => { GREETING_FADE_MS = ms; }}; init();');
    const html = `<!doctype html><html lang="fr" data-motion="off"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/style.css"></head>
      <body><div id="app"></div><div id="toast-region" class="toast-region"></div><script>
      window.featureFixture = { enabled:true, calls:[], refreshes:0, greetingDelay:800, windowsEnabled:false, windowsCalls:[], windowsBodies:[] };
      const nativeFetch = window.fetch.bind(window);
      const nativeInterval = window.setInterval.bind(window);
      window.setInterval = (callback, delay, ...args) => delay === 2000 && String(callback).includes('greetingWordEl')
        ? nativeInterval(() => setTimeout(() => callback(...args), featureFixture.greetingDelay), delay)
        : nativeInterval(callback, delay, ...args);
      window.fetch = async (url, options={}) => {
        const path=String(url); let data;
        if (path === '/api/features') {
          featureFixture.calls.push(options.method || 'GET');
          const result=await nativeFetch(url,options);
          const saved=await result.clone().json();
          featureFixture.enabled=saved.features.find(f=>f.id==='animations').enabled;
          return result;
        } else if(path === '/api/windows/animations') {
          featureFixture.windowsCalls.push(options.method || 'GET');
          if(featureFixture.windowsFailGet && options.method !== 'POST' || featureFixture.windowsFailPost && options.method === 'POST')
            return new Response(JSON.stringify({error:'Échec Windows simulé'}),{status:503,headers:{'Content-Type':'application/json'}});
          if(options.method === 'POST') {
            const body=JSON.parse(options.body);
            if(body.confirmGlobalChange!==true) throw new Error('Confirmation manquante');
            featureFixture.windowsBodies.push(body);
            if(featureFixture.holdWindows) await new Promise(resolve=>{featureFixture.releaseWindows=resolve});
            featureFixture.windowsEnabled=body.enabled;
          }
          data=featureFixture.windowsUnsupported ? {supported:false,enabled:null} : {supported:true,enabled:featureFixture.windowsEnabled};
        } else if (path === '/api/state') data={repoContext:null,azureConnectionRevision:'local',azureOrganization:'https://exemple.local'};
        else if (path === '/api/connections/azure-devops') data={connected:true};
        else if (path === '/api/azure-devops') {
          featureFixture.refreshes++;
          if (featureFixture.holdRefresh) await new Promise(resolve => { featureFixture.releaseRefresh=resolve; });
          data={displayName:featureFixture.displayName || 'Camille Exemple',azureConnectionRevision:'local',workItems:[],pullRequests:[],errors:[]};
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
      '/switch.js': [readFileSync(join(root, 'public/switch.js')), 'text/javascript'],
      '/assets/fonts/ibm-plex-sans-latin.woff2': [readFileSync(join(root, 'public/assets/fonts/ibm-plex-sans-latin.woff2')), 'font/woff2'],
    };
    for (const name of ['element.js', 'engine.js', 'sprites.js', 'battle.js']) {
      files[`/knight-dragon/${name}`] = [readFileSync(join(root, 'public/knight-dragon', name)), 'text/javascript'];
    }
    for (const name of ['knight.png', 'dragon.png', 'fx-fire.png', 'fx-slash.png', 'fx-impact.png', 'fx-dust.png', 'fx-ember.png']) {
      files[`/knight-dragon/assets/${name}`] = [readFileSync(join(root, 'public/knight-dragon/assets', name)), 'image/png'];
    }
    const server = createServer(async (req, res) => {
      if (req.url === '/api/features') {
        if (req.method === 'PUT') {
          let body = '';
          for await (const chunk of req) body += String(chunk);
          await flags.set(JSON.parse(body));
        }
        const values = await flags.get();
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          features: FEATURES.map((feature) => ({ ...feature, enabled: values[feature.id] })),
        }));
        return;
      }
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
      await send('Runtime.enable');
      const consoleErrors: string[] = [];
      socket.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
          consoleErrors.push(message.params.args.map((arg: { value?: string; description?: string }) => arg.value ?? arg.description ?? '').join(' '));
        }
        if (message.method === 'Runtime.exceptionThrown') consoleErrors.push(message.params.exceptionDetails.text);
      });
      expect(await evaluate('featureFixture.calls.includes("GET")')).toBe(true);
      console.log('Préférence système vue par le navigateur :', await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"));
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await waitFor(() => evaluate('document.documentElement.dataset.motion === "on"'));
      await waitFor(() => evaluate(`(() => {
        const c = document.querySelector('knight-dragon-animation')?.shadowRoot?.querySelector('canvas');
        return c && c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i) => i % 4 === 3 && v > 0);
      })()`));
      const sprites = await evaluate<{original:number[];expanded:number[];knight:number[];slash:number[];anchors:boolean;dragonEqual:boolean;tracksEqual:boolean;clips:string[];clipped:number[]}>(`(async () => {
        const {createKnightDragon}=await import('/knight-dragon/engine.js');
        const observer=window.IntersectionObserver;
        window.IntersectionObserver=undefined;
        const make = async (knightScale) => {
          const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d'), calls=[];
          const draw=ctx.drawImage.bind(ctx);
          ctx.drawImage=(image,...args)=>{ calls.push({file:new URL(image.src).pathname.split('/').pop(),args}); draw(image,...args); };
          let scene, ready;
          const loaded=new Promise(resolve=>{ready=resolve});
          scene=createKnightDragon(canvas,{playing:false,knightScale,onReady:ready});
          await loaded;
          return {canvas,ctx,calls,scene};
        };
        let a,b;
        try {
          [a,b]=await Promise.all([make(1),make(1.5)]);
          const sample=(item,t)=>{item.calls.length=0;item.scene.seek(t);return item.calls.slice()};
          const first=sample(a,0), scaled=sample(b,0), attack=sample(b,4.3);
          const get=(calls,file)=>calls.find(call=>call.file===file);
          const clipped=[],clips=new Set();let tracksEqual=true;
          for(let n=0;n<690;n++) {
            const t=n/100, k=b.scene.knight.sample(t), d=b.scene.dragon.sample(t);
            clips.add(k.clip);
            if(JSON.stringify(k)!==JSON.stringify(a.scene.knight.sample(t)) || JSON.stringify(d)!==JSON.stringify(a.scene.dragon.sample(t))) tracksEqual=false;
            b.scene.seek(t);
            const c=b.canvas,ctx=b.ctx;
            const edges=[ctx.getImageData(0,0,c.width,1).data,ctx.getImageData(0,c.height-1,c.width,1).data,
              ctx.getImageData(0,0,1,c.height).data,ctx.getImageData(c.width-1,0,1,c.height).data];
            if(edges.some(data=>data.some((value,index)=>index%4===3 && value>0))) clipped.push(t);
          }
          const attackKnight=get(attack,'knight.png').args, attackSlash=get(attack,'fx-slash.png').args;
          return {original:[a.canvas.width,a.canvas.height],expanded:[b.canvas.width,b.canvas.height],
            knight:[get(first,'knight.png').args[6],get(scaled,'knight.png').args[6]],
            slash:[attackSlash[6],attackSlash[7]],
            anchors:attackKnight[4]===attackSlash[4] && attackKnight[5]===attackSlash[5] &&
              attackKnight[4]+56*1.5===166 && attackKnight[5]+118*1.5===134,
            dragonEqual:JSON.stringify(get(first,'dragon.png').args)===JSON.stringify(get(scaled,'dragon.png').args),
            tracksEqual,clips:[...clips].sort(),clipped};
        } finally { a?.scene.destroy();b?.scene.destroy();window.IntersectionObserver=observer; }
      })()`);
      expect(sprites.original).toEqual([416, 222]);
      expect(sprites.expanded).toEqual([440, 266]);
      expect(sprites.knight).toEqual([128, 192]);
      expect(sprites.slash).toEqual([192, 192]);
      expect(sprites.anchors).toBe(true);
      expect(sprites.dragonEqual).toBe(true);
      expect(sprites.tracksEqual).toBe(true);
      expect(sprites.clips).toEqual(['attack', 'cape', 'dodge', 'idle', 'jump', 'land']);
      expect(sprites.clipped).toEqual([]);
      const elementSizes = await evaluate<{original:number[];expanded:number[];restored:number[];time:number}>(`(() => {
        const el=document.createElement('knight-dragon-animation');el.setAttribute('paused','');document.body.appendChild(el);
        const canvas=el.shadowRoot.querySelector('canvas'), size=()=>[canvas.width,canvas.height];
        const original=size();el.scene.seek(3);el.setAttribute('knight-scale','1.5');const expanded=size();
        el.removeAttribute('knight-scale');const restored=size(),time=el.scene.time;el.remove();
        return {original,expanded,restored,time};
      })()`);
      expect(elementSizes).toEqual({original:[416,222],expanded:[440,266],restored:[416,222],time:3});
      await evaluate(`(() => {
        window.battle = document.querySelector('knight-dragon-animation');
        window.battleLoops = 0;
        window.battle.addEventListener('loop', () => window.battleLoops++);
      })()`);
      await send('Emulation.setDeviceMetricsOverride', { width: 1325, height: 844, deviceScaleFactor: 1, mobile: false });
      await evaluate(`(() => {
        const button=document.querySelector('.topbar .refresh-button');
        button.focus(); featureFixture.holdRefresh=true;
      })()`);
      await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Tab', code:'Tab', windowsVirtualKeyCode:9 });
      await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Tab', code:'Tab', windowsVirtualKeyCode:9 });
      expect(await evaluate('document.activeElement.classList.contains("theme-button")')).toBe(true);
      await evaluate('document.querySelector(".topbar .refresh-button").focus()');
      await space();
      await waitFor(() => evaluate('!!featureFixture.releaseRefresh'));
      expect(await evaluate(`(() => { const b=document.querySelector('.topbar .refresh-button');
        return b.disabled && b.getAttribute('aria-busy')==='true' && b.textContent.includes('Actualisation…') &&
          !document.querySelector('.page-header .refresh-button') && document.querySelectorAll('.refresh-button').length===1; })()`)).toBe(true);
      await evaluate('featureFixture.holdRefresh=false; featureFixture.releaseRefresh()');
      await waitFor(() => evaluate('document.querySelector(".topbar .refresh-button")?.getAttribute("aria-busy")==="false"'));
      await shot('dragon-motion-active.png');
      if (process.env.DRAGON_SIZE_COMPARE) {
        for (const width of [1325, 390]) {
          await send('Emulation.setDeviceMetricsOverride', { width, height:844, deviceScaleFactor:1, mobile:false });
          for (const size of [168, 192, 216, 240]) {
            await evaluate(`(() => {
              const el=document.querySelector('knight-dragon-animation');
              el.style.width='${size * 440 / 416}px';
              document.querySelector('.greeting-text').style.paddingBottom='${(size - 144) * 12 / 416}px';
              el.scene.pause();el.scene.seek(0);
            })()`);
            await shot(`dragon-comparaison-${width}-${size}.png`);
          }
        }
        await evaluate(`(() => {
          const el=document.querySelector('knight-dragon-animation');
          el.style.removeProperty('width');document.querySelector('.greeting-text').style.removeProperty('padding-bottom');
          el.scene.play();
        })()`);
        await send('Emulation.setDeviceMetricsOverride', { width:1325, height:844, deviceScaleFactor:1, mobile:false });
      }
      if (process.env.DRAGON_MOTION_SHOTS) {
        for (const [label, time] of [['sol', 0], ['cape', 1.3], ['saut', 3.485], ['epee', 4.187], ['impact', 4.3], ['atterrissage', 4.64]] as const) {
          await evaluate(`battle.scene.pause(); battle.scene.seek(${time})`);
          await shot(`dragon-pose-${label}.png`);
        }
        await evaluate('battle.scene.play()');
      }
      await evaluate(`window.sampleMotion = (duration, refresh) => new Promise(resolve => {
        const samples=[], starts=[], changes=[], start=performance.now(), initialRefreshes=featureFixture.refreshes;
        let targeted=false, targetedRefreshes=0, lastPair='', lastGreeting='';
        const observer=new MutationObserver(records => {
          for (const record of records) {
            if (record.target === document.querySelector('.greeting-word') && record.target.dataset.greetingPhase === 'out') {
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
          const target=next?.textContent || current.textContent;
          if (target!==lastGreeting) { changes.push({time:timestamp,pair:lastGreeting+' → '+target}); lastGreeting=target; }
          const canvas=document.createElement('canvas'), context=canvas.getContext('2d'); context.font=cs.font;
          samples.push({time:timestamp-start, word:current.textContent, next:next?.textContent || '',
            oldOpacity:Number(cs.opacity), newOpacity:next ? Number(getComputedStyle(next).opacity) : 0,
            phase:word.dataset.greetingPhase || '',nextVisible:next ? getComputedStyle(next).display!=='none' : false,
            lang:current.lang,dir:current.dir,animation:cs.animationName,duration:cs.animationDuration,
            textOnly:current.childNodes.length===1 && current.firstChild.nodeType===3,
            nextAnimation:next ? getComputedStyle(next).animationName : '',nextDuration:next ? getComputedStyle(next).animationDuration : '',
            nextTextOnly:next ? next.childNodes.length===1 && next.firstChild.nodeType===3 : true,
            nextCount:word.querySelectorAll('.greeting-word-next').length,
            oldRight:cr.right, newRight:nextRect?.right || 0, nameX:nr.left, nameY:nr.top, nameHeight:nr.height,
            sceneX:scene.left, sceneY:scene.top, wordY:wr.top, wordHeight:wr.height, textY:cr.top, textHeight:cr.height,
            width:wr.width, glyphWidth:cr.width, fontSize:cs.fontSize, gap:nr.left-cr.right, space:context.measureText(' ').width,
            battleTime:document.querySelector('knight-dragon-animation').scene.time,
            sameBattle:document.querySelector('knight-dragon-animation') === window.battle,
            sceneWidth:document.querySelector('.greeting-scene').getBoundingClientRect().width,
            label:document.querySelector('.overview-heading h1').getAttribute('aria-label')});
          if (performance.now()-start < duration) requestAnimationFrame(sample);
          else { if (updates) clearInterval(updates); observer.disconnect();
            resolve({samples,starts,changes,refreshes:featureFixture.refreshes-initialRefreshes,targetedRefreshes}); }
        };
        requestAnimationFrame(sample);
      })`);
      type Sample = { time:number; word:string; next:string; oldOpacity:number; newOpacity:number; nextCount:number; oldRight:number; newRight:number;
        nameX:number; nameY:number; nameHeight:number; sceneX:number; sceneY:number; wordY:number; wordHeight:number;
        textY:number; textHeight:number; width:number; glyphWidth:number; fontSize:string; gap:number; space:number;
        battleTime:number; sameBattle:boolean; sceneWidth:number; label:string; lang:string;dir:string;animation:string;duration:string;textOnly:boolean;
        nextAnimation:string;nextDuration:string;nextTextOnly:boolean;phase:string;nextVisible:boolean };
      type Run = { samples: Sample[]; starts:Array<{time:number;pair:string}>; changes:Array<{time:number;pair:string}>; refreshes:number; targetedRefreshes:number };
      const desktopTask = evaluate<Run>('sampleMotion(22000,true)');
      await waitFor(() => evaluate('document.querySelector(".greeting-word").dataset.greetingPhase === "out"'));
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
      expect(Object.keys(widths).sort()).toEqual(['Bonjour', 'Ciao', 'Hello', 'Hola', 'おはよう', 'صباح الخير'].sort());
      for (const value of Object.values(widths)) expect(Math.abs(value.gap-value.space)).toBeLessThan(1);
      expect(desktop.refreshes).toBeGreaterThanOrEqual(15);
      expect(desktop.targetedRefreshes).toBe(2);
      expect(desktop.starts.length).toBeGreaterThanOrEqual(9);
      expect(new Set(desktop.starts.map(s=>s.pair))).toEqual(new Set([
        'Bonjour → Hello','Hello → おはよう','おはよう → Hola','Hola → Ciao','Ciao → صباح الخير','صباح الخير → Bonjour',
      ]));
      expect(desktop.changes.length).toBeGreaterThanOrEqual(9);
      const cadence = desktop.changes.slice(2).map((entry, i) => entry.time-desktop.changes[i+1]!.time);
      console.log('Intervalles entre débuts de fondu, toutes langues (ms) :', cadence.map((value) => Math.round(value)));
      for (const interval of cadence) {
        expect(interval).toBeGreaterThan(1800);
        expect(interval).toBeLessThan(2200);
      }
      expect(cadence.reduce((sum, value) => sum+value, 0)/cadence.length).toBeGreaterThan(1970);
      expect(cadence.reduce((sum, value) => sum+value, 0)/cadence.length).toBeLessThan(2030);
      expect(new Set(Object.values(widths).map((value) => value.fontSize)).size).toBe(1);
      expect(Math.max(...Object.values(widths).map((value) => value.width)) - Math.min(...Object.values(widths).map((value) => value.width))).toBeLessThan(1);
      expect(Math.abs(widths.Bonjour!.width - Math.max(...Object.values(widths).map((value) => value.glyphWidth)))).toBeLessThan(1);
      for (const greeting of ['おはよう','صباح الخير']) {
        const solid = desktop.samples.filter(sample => sample.word === greeting);
        expect(solid.length).toBeGreaterThan(20);
        expect(solid.every(sample => sample.textOnly)).toBe(true);
        expect(solid.some(sample=>sample.phase==='out' && sample.oldOpacity>0.05 && sample.oldOpacity<0.95 && sample.animation==='greeting-out')).toBe(true);
        expect(solid.filter(sample=>!sample.phase).every(sample=>sample.oldOpacity===1 && sample.animation==='none')).toBe(true);
        const incoming=desktop.samples.filter(sample=>sample.next===greeting);
        expect(incoming.every(sample=>sample.nextTextOnly && !sample.nextVisible && sample.newOpacity===0)).toBe(true);
        expect(solid.some(sample=>sample.phase==='in' && sample.oldOpacity>0.05 && sample.oldOpacity<0.95)).toBe(true);
        expect(new Set(solid.map(sample=>sample.lang))).toEqual(new Set([greeting==='おはよう' ? 'ja' : 'ar']));
        expect(new Set(solid.map(sample=>sample.dir))).toEqual(new Set([greeting==='おはよう' ? 'ltr' : 'rtl']));
      }
      const crossfade = desktop.samples.filter((s) => s.phase && s.oldOpacity > 0.05 && s.oldOpacity < 0.95);
      expect(crossfade.length).toBeGreaterThan(8);
      expect(new Set(desktop.samples.map((s) => s.label))).toEqual(new Set(['Bonjour Slayer Camille']));
      for (const sample of desktop.samples) {
        if (sample.next) {
          expect(sample.animation).toBe('greeting-out'); expect(sample.nextAnimation).toBe('none');
          expect(sample.duration).toBe('0.325s'); expect(sample.nextVisible).toBe(false);
          expect(sample.textOnly && sample.nextTextOnly).toBe(true);
        }
        expect(sample.nextCount).toBeLessThanOrEqual(1);
        expect(sample.oldOpacity).toBeGreaterThanOrEqual(0);
        expect(sample.oldOpacity).toBeLessThanOrEqual(1);
        expect(sample.newOpacity).toBe(0);
        if (sample.oldOpacity > 0.02) expect(sample.oldRight).toBeLessThanOrEqual(sample.nameX + 0.5);
        if (sample.next && sample.newOpacity > 0.02) expect(sample.newRight).toBeLessThanOrEqual(sample.nameX + 0.5);
      }
      for (let i=1; i<desktop.samples.length; i++) {
        const prev=desktop.samples[i-1]!, current=desktop.samples[i]!;
        if (prev.word!==current.word) expect(prev.next).toBe(current.word);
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
      expect(desktop.samples.every((s) => s.sameBattle)).toBe(true);
      expect(await evaluate<number>('battleLoops')).toBeGreaterThanOrEqual(2);
      expect(new Set(desktop.samples.map((s) => Math.floor(s.battleTime))).size).toBeGreaterThanOrEqual(6);
      await evaluate('featureFixture.greetingDelay = 0');
      await waitFor(() => evaluate(`(() => {
        const word=document.querySelector('.greeting-word');
        if (word.dataset.greetingPhase !== 'out') return false;
        const animations=[word,...word.children].flatMap(el => el.getAnimations());
        if (animations.length !== 1) return false;
        animations.forEach(animation => animation.pause());
        window.capturedGreetingAnimations=animations;
        return true;
      })()`));
      const frames: Array<{time:number;old:number;next:number;nameX:number}> = [];
      for (const time of [0,50,100,160,200,250,300,324]) {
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
      expect(frames.some((f) => f.old > 0.1 && f.old < 0.9 && f.next === 0)).toBe(true);
      await waitFor(() => evaluate('!document.querySelector(".greeting-word").dataset.greetingPhase'));
      const otherTab = await send('Target.createTarget', {url:'about:blank'}) as {targetId:string};
      try {
        await send('Target.activateTarget', {targetId:otherTab.targetId});
        await waitFor(() => evaluate('document.visibilityState === "hidden"'));
        await new Promise((resolve) => setTimeout(resolve, 6200));
        await send('Page.bringToFront');
        await waitFor(() => evaluate('document.visibilityState === "visible"'));
        const returned = await evaluate<Run>('sampleMotion(8500,false)');
        expect(returned.samples.some((s) => s.phase && s.oldOpacity > 0.05 && s.oldOpacity < .95)).toBe(true);
        for (const sample of returned.samples.filter((s) => !s.next)) expect(Math.abs(sample.gap-sample.space)).toBeLessThan(1);
        console.log('Onglet masqué puis réactivé : cycle et fondu observés.');
      } finally {
        await send('Target.closeTarget', {targetId:otherTab.targetId});
      }
      await waitFor(() => evaluate('document.querySelector(".greeting-word").dataset.greetingPhase === "out"'));
      await evaluate(`(() => { const end=performance.now()+2500; while (performance.now()<end) {} })()`);
      await evaluate('motionFixture.refreshAzure()');
      const delayed = await evaluate<Run>('sampleMotion(4500,false)');
      for (const sample of delayed.samples) {
        expect(sample.nextCount).toBeLessThanOrEqual(1);
        expect(sample.newOpacity).toBe(0);
        expect(Math.abs(sample.nameX-delayed.samples[0]!.nameX)).toBeLessThanOrEqual(1);
      }
      expect(new Set(delayed.samples.map(s => s.next || s.word)).size).toBeGreaterThan(1);
      expect(delayed.samples.filter(s=>['おはよう','صباح الخير'].includes(s.word)).every(s=>s.textOnly)).toBe(true);
      console.log('Blocage de 2500 ms et actualisation : reprise sans superposition ni disparition.');
      for (const width of [1920, 1325, 1000, 390]) for (const theme of ['dark', 'light']) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
        await evaluate(`document.querySelector('#app').dataset.theme=${JSON.stringify(theme)}`);
        if (width === 390) {
          await evaluate(`featureFixture.holdRefresh=true; delete featureFixture.releaseRefresh;
            document.querySelector('.topbar .refresh-button').click()`);
          await waitFor(() => evaluate('!!featureFixture.releaseRefresh'));
          expect(await evaluate(`(() => {
            const b=document.querySelector('.topbar .refresh-button'), t=document.querySelector('.theme-button');
            const br=b.getBoundingClientRect(), tr=t.getBoundingClientRect();
            return b.disabled && b.getAttribute('aria-busy')==='true' && br.left>=0 && br.right<=tr.left &&
              tr.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth;
          })()`)).toBe(true);
          await evaluate('featureFixture.holdRefresh=false; featureFixture.releaseRefresh()');
          await waitFor(() => evaluate('document.querySelector(".topbar .refresh-button")?.getAttribute("aria-busy")==="false"'));
        }
        const mobile = await evaluate<Run>(`sampleMotion(${width === 390 ? 13000 : 2600},false)`);
        const stageWidth = width === 390 ? 216 : 240;
        expect(mobile.samples[0]!.sceneWidth).toBeCloseTo(stageWidth * 440 / 416, 1);
        const geometry = await evaluate<{width:number;height:number;ratio:number;transparent:boolean;pointer:string;inside:boolean;hit:boolean;alpha:number;font:string;sameFont:boolean;topbar:boolean;sceneLeft:number;textLeft:number;sceneTop:number;textBottom:number;inkBottom:number;ground:number}>(`(() => {
          const el=document.querySelector('knight-dragon-animation'), c=el.shadowRoot.querySelector('canvas'), r=el.getBoundingClientRect();
          const style=getComputedStyle(el), canvasStyle=getComputedStyle(c), hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
          const text=document.querySelector('.greeting-text'), tr=text.getBoundingClientRect();
          const button=document.querySelector('.topbar-actions .refresh-button'), theme=document.querySelector('.topbar-actions .theme-button');
          const br=button.getBoundingClientRect(), tb=theme.getBoundingClientRect();
          const name=document.querySelector('.greeting-name'), nr=name.getBoundingClientRect();
          const fonts=[...document.querySelectorAll('.greeting-word-measure, .greeting-word-current, .greeting-name')].map(e=>getComputedStyle(e));
          const measure=document.createElement('canvas').getContext('2d'); measure.font=getComputedStyle(name).font;
          const ink=measure.measureText(name.textContent);
          return {width:r.width,height:r.height,ratio:r.width/r.height,
            transparent:style.backgroundColor==='rgba(0, 0, 0, 0)' && style.boxShadow==='none' && style.borderTopWidth==='0px' &&
              canvasStyle.backgroundColor==='rgba(0, 0, 0, 0)' && canvasStyle.boxShadow==='none' && canvasStyle.borderTopWidth==='0px',
            pointer:style.pointerEvents,inside:r.left>=0 && r.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth,
            hit:hit===el || hit===document.querySelector('.greeting-scene'),alpha:c.getContext('2d').getImageData(0,0,1,1).data[3],
            font:fonts[0].fontSize,sameFont:fonts.every(f=>f.fontFamily===fonts[0].fontFamily && f.fontSize===fonts[0].fontSize && f.fontWeight===fonts[0].fontWeight),
            topbar:button.nextElementSibling===theme && !document.querySelector('.page-header .refresh-button') &&
              document.querySelectorAll('.refresh-button').length===1 && br.right<=tb.left && Math.abs((br.top+br.bottom-tb.top-tb.bottom)/2)<1 &&
              br.left>=0 && tb.right<=innerWidth && r.top>=document.querySelector('.topbar').getBoundingClientRect().bottom &&
              document.querySelector('.tile').getBoundingClientRect().top<innerHeight,
            sceneLeft:r.left,textLeft:tr.left,sceneTop:r.top,textBottom:tr.bottom,
            ground:r.top+254*r.height/266,
            inkBottom:nr.top+(parseFloat(fonts[0].lineHeight)-ink.fontBoundingBoxAscent-ink.fontBoundingBoxDescent)/2+
              ink.fontBoundingBoxAscent+ink.actualBoundingBoxDescent};
        })()`);
        expect(geometry.width).toBeCloseTo(stageWidth * 440 / 416, 1);
        expect(geometry.height).toBeCloseTo(stageWidth * 266 / 416, 1);
        expect(geometry.ratio).toBeCloseTo(440 / 266, 2);
        expect(geometry.font).toBe(width === 390 ? '26px' : '32px');
        expect(geometry.sameFont).toBe(true);
        expect(geometry.topbar).toBe(true);
        await evaluate('document.querySelector(".topbar .refresh-button").focus()');
        await send('Input.dispatchKeyEvent', { type:'keyDown', key:'Tab', code:'Tab', windowsVirtualKeyCode:9 });
        await send('Input.dispatchKeyEvent', { type:'keyUp', key:'Tab', code:'Tab', windowsVirtualKeyCode:9 });
        expect(await evaluate('document.activeElement.classList.contains("theme-button") && getComputedStyle(document.activeElement).outlineStyle !== "none"')).toBe(true);
        if (width === 390) {
          expect(geometry.sceneTop).toBeGreaterThanOrEqual(geometry.textBottom - 1);
          expect(Math.abs(geometry.sceneLeft - geometry.textLeft)).toBeLessThan(1);
        } else {
          expect(Math.abs(geometry.ground - geometry.inkBottom)).toBeLessThan(1.5);
        }
        expect(geometry.transparent).toBe(true);
        expect(geometry.pointer).toBe('none');
        expect(geometry.inside).toBe(true);
        expect(geometry.hit).toBe(false);
        expect(geometry.alpha).toBe(0);
        const margins = await evaluate<{above:number;below:number;belowWithoutNotice:number;lineHeight:number;clear:boolean}>(`(() => {
          const el=document.querySelector('knight-dragon-animation'), scene=el.scene, time=scene.time, playing=scene.playing;
          scene.pause();scene.seek(0);
          const c=el.shadowRoot.querySelector('canvas'), a=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
          let min=c.height,max=0;
          for(let i=3;i<a.length;i+=4)if(a[i]){const y=Math.floor((i-3)/4/c.width);min=Math.min(min,y);max=Math.max(max,y)}
          const r=el.getBoundingClientRect(), header=document.querySelector('.page-header');
          const topbar=document.querySelector('.topbar').getBoundingClientRect(), notice=header.nextElementSibling;
          const next=notice.getBoundingClientRect(), name=document.querySelector('.greeting-name'), nr=name.getBoundingClientRect();
          const st=getComputedStyle(name), ctx=document.createElement('canvas').getContext('2d');
          ctx.font=st.font;const ink=ctx.measureText(name.textContent);
          const inkBottom=nr.top+(parseFloat(st.lineHeight)-ink.fontBoundingBoxAscent-ink.fontBoundingBoxDescent)/2+
            ink.fontBoundingBoxAscent+ink.actualBoundingBoxDescent;
          const visibleTop=r.top+min*r.height/c.height, visibleBottom=r.top+(max+1)*r.height/c.height;
          const above=visibleTop-(${width === 390} ? inkBottom : topbar.bottom),below=next.top-visibleBottom;
          const oldDisplay=notice.style.display;notice.style.display='none';
          const belowWithoutNotice=notice.nextElementSibling.getBoundingClientRect().top-visibleBottom;
          notice.style.display=oldDisplay;
          scene.seek(time);if(playing)scene.play();
          return {above,below,belowWithoutNotice,lineHeight:parseFloat(st.lineHeight),
            clear:r.top>=topbar.bottom && r.bottom<=next.top};
        })()`);
        expect(margins.clear).toBe(true);
        expect(margins.lineHeight).toBeCloseTo((width === 390 ? 26 : 32) * 1.2, 1);
        expect(Math.abs(margins.above - margins.below)).toBeLessThan(3);
        expect(Math.abs(margins.above - margins.belowWithoutNotice)).toBeLessThan(3);
        console.log('Marges visibles au repos', width, theme, JSON.stringify(margins));
        expect(mobile.samples.some((s) => s.phase && s.oldOpacity > 0.05 && s.oldOpacity < .95)).toBe(true);
        expect(mobile.samples.filter(s=>['おはよう','صباح الخير'].includes(s.word)).every(s=>s.textOnly && (!s.phase || s.duration==='0.325s'))).toBe(true);
        expect(mobile.samples.filter(s=>['おはよう','صباح الخير'].includes(s.next)).every(s=>s.nextTextOnly && !s.nextVisible)).toBe(true);
        for (const sample of mobile.samples.filter((s) => !s.next)) expect(Math.abs(sample.gap-sample.space)).toBeLessThan(1);
        for (const sample of mobile.samples) {
          expect(sample.nextCount).toBeLessThanOrEqual(1);
          expect(sample.newOpacity).toBe(0);
          for (const key of ['nameX', 'nameY', 'sceneX', 'sceneY', 'wordY', 'wordHeight', 'textY', 'textHeight'] as const) {
            expect(Math.abs(sample[key]-mobile.samples[0]![key])).toBeLessThanOrEqual(1);
          }
          if (sample.oldOpacity > 0.02) expect(sample.oldRight).toBeLessThanOrEqual(sample.nameX + 0.5);
          if (sample.next && sample.newOpacity > 0.02) expect(sample.newRight).toBeLessThanOrEqual(sample.nameX + 0.5);
        }
        if (width === 390) expect(new Set(mobile.samples.filter((s) => !s.next).map((s) => s.word)).size).toBe(6);
        console.log('Géométrie', width, theme, JSON.stringify({
          slot: mobile.samples[0]!.width, slotHeight: mobile.samples[0]!.wordHeight,
          fontSize: mobile.samples[0]!.fontSize, gap: mobile.samples[0]!.gap,
          sceneWidth: mobile.samples[0]!.sceneWidth,
        }));
        await shot(`dragon-motion-actif-${width}-${theme}.png`);
        if (process.env.DRAGON_MOTION_SHOTS && [1325, 390].includes(width) && theme === 'dark') {
          await evaluate(`(() => {
            const el=document.querySelector('knight-dragon-animation'), current=document.querySelector('.greeting-word-current');
            const next=document.querySelector('.greeting-word-next');
            document.activeElement.blur();
            window.headerCapture={current, text:current.textContent, currentStyle:current.getAttribute('style'), next, nextStyle:next?.getAttribute('style')};
            current.textContent='Bonjour';current.style.animation='none';current.style.opacity='1';
            if(next){next.style.animation='none';next.style.opacity='0'}
            el.scene.pause();el.scene.seek(0);
          })()`);
          await shot(`dragon-header-final-${width}.png`);
          await evaluate(`(() => {
            const c=window.headerCapture;
            c.current.textContent=c.text;
            if(c.currentStyle===null)c.current.removeAttribute('style');else c.current.setAttribute('style',c.currentStyle);
            if(c.next){if(c.nextStyle===null)c.next.removeAttribute('style');else c.next.setAttribute('style',c.nextStyle)}
            document.querySelector('knight-dragon-animation').scene.play();
          })()`);
        }
      }
      for (const greeting of ['おはよう','صباح الخير']) {
        if (await evaluate('document.querySelector(".greeting-word-current").textContent')===greeting) {
          await waitFor(() => evaluate(`document.querySelector(".greeting-word-current").textContent!==${JSON.stringify(greeting)}`));
        }
        await waitFor(() => evaluate(`document.querySelector(".greeting-word-current").textContent===${JSON.stringify(greeting)} && !document.querySelector(".greeting-word").dataset.greetingPhase`),14000);
        const wordBefore = await evaluate<string>('document.querySelector(".greeting-word-current").textContent');
        for (const width of [1325,390]) {
          await send('Emulation.setDeviceMetricsOverride', {width,height:844,deviceScaleFactor:1,mobile:false});
          for (const theme of ['dark','light']) {
            await evaluate(`document.querySelector("#app").dataset.theme=${JSON.stringify(theme)}; document.activeElement.blur()`);
            const solid = await evaluate<{text:string;animation:string;next:boolean;inside:boolean;font:string;dir:string}>(`(() => {
              const el=document.querySelector('.greeting-word-current'),r=el.getBoundingClientRect(),slot=el.parentElement.getBoundingClientRect(),s=getComputedStyle(el);
              return {text:el.textContent,animation:s.animationName,next:!!document.querySelector('.greeting-word-next'),
                inside:r.left>=slot.left && r.right<=slot.right && r.left>=0 && r.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth,
                font:s.fontSize,dir:el.dir};
            })()`);
            expect(solid.text).toBe(greeting); expect(solid.animation).toBe('none'); expect(solid.next).toBe(false);
            expect(solid.inside).toBe(true); expect(solid.font).toBe(width===390 ? '26px':'32px');
            expect(solid.dir).toBe(greeting==='صباح الخير' ? 'rtl':'ltr');
            const suffix=greeting==='صباح الخير' ? '-ar':'';
            await shot(`animation-greetings-multilingual${suffix}${width===390 ? '-mobile':''}${theme==='light' ? '-light':''}.png`);
          }
        }
        await evaluate('motionFixture.refreshAzure()');
        expect(await evaluate('document.querySelector(".greeting-word-current").textContent')).toBe(wordBefore);
        const solidFrames=await evaluate<Run>('sampleMotion(300,false)');
        expect(solidFrames.samples.some(s=>s.word===greeting)).toBe(true);
        expect(solidFrames.samples.every(s=>s.textOnly && s.nextTextOnly && (!s.phase || s.duration==='0.325s') && !s.nextVisible)).toBe(true);
        expect(solidFrames.samples.every(s=>s.sameBattle)).toBe(true);
      }
      type Capture = {total:number;width:number;pair:string;stage:string;data:string};
      const comparisons: Capture[] = [], finalCycle: Capture[] = [];
      const captureGreeting = async (total:number,width:number,pair:string,stage:string, output:Capture[]) => {
        await send('Emulation.setDeviceMetricsOverride', {width,height:844,deviceScaleFactor:1,mobile:false});
        const clip=await evaluate<{x:number;y:number;width:number;height:number;scale:number}>(`(() => {
          const r=document.querySelector('.overview-heading').getBoundingClientRect(),x=Math.max(0,r.left-8),y=Math.max(0,r.top-8);
          return {x,y,width:Math.min(innerWidth-x,r.width+16),height:Math.min(innerHeight-y,r.height+16),scale:1};
        })()`);
        const image=await send('Page.captureScreenshot',{format:'png',clip}) as {data:string};
        output.push({total,width,pair,stage,data:image.data});
      };
      const timings: Array<{total:number;pair:string;out:number;inside:number;oldAtChange:number;newAtChange:number;newText:string}> = [];
      for (const total of [650,500,400]) {
        await waitFor(() => evaluate('!document.querySelector(".greeting-word").dataset.greetingPhase'));
        await evaluate(`motionFixture.setTiming(${total}); document.querySelector("#app").dataset.theme="dark"`);
        for (const [from,to] of [['Bonjour','Hello'],['Hola','Ciao'],['Ciao','صباح الخير']]) {
          await waitFor(() => evaluate(`(() => {
            const w=document.querySelector('.greeting-word');
            return w.dataset.greetingPhase==='out' && w.querySelector('.greeting-word-current').textContent===${JSON.stringify(from)}
              && w.querySelector('.greeting-word-next')?.textContent===${JSON.stringify(to)};
          })()`),14000);
          await evaluate(`(() => {
            const w=document.querySelector('.greeting-word'),c=w.querySelector('.greeting-word-current');
            window.timingBoundary=null;
            window.timingOut=c.getAnimations()[0];window.timingOut.pause();window.timingOut.currentTime=${total/4};
            c.addEventListener('animationend',()=> {
              window.timingOldAtChange=Number(getComputedStyle(c).opacity);
            },{once:true});
            // Après le listener de production sur le parent : le nouveau texte est déjà promu.
            w.addEventListener('animationend',()=> {
              const current=w.querySelector('.greeting-word-current');
              window.timingIn=current.getAnimations()[0];window.timingIn.pause();window.timingIn.currentTime=0;
              window.timingBoundary={out:window.timingOut.effect.getTiming().duration,
                inside:window.timingIn.effect.getTiming().duration,oldAtChange:window.timingOldAtChange,
                newAtChange:Number(getComputedStyle(current).opacity),newText:current.textContent};
            },{once:true});
          })()`);
          expect(await evaluate('Number(getComputedStyle(document.querySelector(".greeting-word-current")).opacity)')).toBeCloseTo(.5,2);
          expect(await evaluate('getComputedStyle(document.querySelector(".greeting-word-next")).display')).toBe('none');
          for (const width of [1325,390]) await captureGreeting(total,width,`${from} → ${to}`,'Sortie — ancien texte',comparisons);
          await evaluate(`window.timingOut.currentTime=${total/2};window.timingOut.play()`);
          await waitFor(() => evaluate('!!window.timingBoundary'));
          const boundary=await evaluate<Omit<typeof timings[number],'total'|'pair'>>('timingBoundary');
          timings.push({total,pair:`${from} → ${to}`,...boundary});
          expect(boundary.out).toBe(total/2);expect(boundary.inside).toBe(total/2);
          expect(boundary.oldAtChange).toBe(0);expect(boundary.newAtChange).toBe(0);expect(boundary.newText).toBe(to);
          expect(await evaluate('document.querySelector(".greeting-word-next")')).toBe(null);
          await evaluate(`window.timingIn.currentTime=${total/4}`);
          expect(await evaluate('Number(getComputedStyle(document.querySelector(".greeting-word-current")).opacity)')).toBeCloseTo(.5,2);
          expect(await evaluate('document.querySelector(".greeting-word-current").childNodes.length')).toBe(1);
          for (const width of [1325,390]) await captureGreeting(total,width,`${from} → ${to}`,'Entrée — nouveau texte entier',comparisons);
          await evaluate(`window.timingIn.currentTime=${total/2};window.timingIn.play()`);
          await waitFor(() => evaluate('!document.querySelector(".greeting-word").dataset.greetingPhase'));
        }
      }
      process.stdout.write('Comparaison séquentielle (ms, changement à opacité zéro) : '+JSON.stringify(timings)+'\n');
      await evaluate('motionFixture.setTiming(650)');
      for (const greeting of ['Bonjour','Hello','おはよう','Hola','Ciao','صباح الخير']) {
        await waitFor(() => evaluate(`document.querySelector(".greeting-word-current").textContent===${JSON.stringify(greeting)}
          && !document.querySelector(".greeting-word").dataset.greetingPhase`),14000);
        for (const width of [1325,390]) await captureGreeting(650,width,greeting,'Texte entier visible',finalCycle);
      }
      const montage = async (captures:Capture[],width:number,name:string,cycle=false) => {
        if (!process.env.DRAGON_MOTION_SHOTS) return;
        const items=captures.filter(c=>c.width===width), tileWidth=width===390 ? 350:760;
        const data=await evaluate<string>(`(async () => {
          const items=${JSON.stringify(items)},canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
          const columns=3,tileWidth=${tileWidth},tileHeight=${width===390 ? 240:190};
          canvas.width=columns*tileWidth;canvas.height=${cycle ? 2:6}*tileHeight;
          ctx.fillStyle='#0e1a2a';ctx.fillRect(0,0,canvas.width,canvas.height);
          for(let i=0;i<items.length;i++){
            const item=items[i],column=${cycle ? 'i%3':'[650,500,400].indexOf(item.total)'},row=${cycle ? 'Math.floor(i/3)':'i%6'};
            const x=column*tileWidth,y=row*tileHeight;
            ctx.fillStyle='#f0f5fc';ctx.font='bold 15px sans-serif';
            ctx.fillText(item.total+' ms ('+item.total/2+'/'+item.total/2+') — '+item.pair,x+12,y+22,tileWidth-24);
            ctx.font='13px sans-serif';ctx.fillText(item.stage,x+12,y+42,tileWidth-24);
            const image=new Image();image.src='data:image/png;base64,'+item.data;await image.decode();
            const scale=Math.min((tileWidth-24)/image.width,(tileHeight-60)/image.height);
            ctx.drawImage(image,x+12,y+54,image.width*scale,image.height*scale);
          }
          return canvas.toDataURL('image/png').split(',')[1];
        })()`);
        writeFileSync(join(process.env.DRAGON_MOTION_SHOTS,name),Buffer.from(data,'base64'));
      };
      await montage(comparisons,1325,'animation-greetings-timing-comparison.png');
      await montage(comparisons,390,'animation-greetings-timing-comparison-mobile.png');
      await montage(finalCycle,1325,'animation-greetings-cycle-final.png',true);
      await montage(finalCycle,390,'animation-greetings-cycle-final-mobile.png',true);
      await evaluate(`featureFixture.displayName = 'AlexandrineSupercalifragilisticexpialidociousExtraordinaire Exemple'`);
      await evaluate('motionFixture.refreshAzure()');
      const longName = await evaluate<{inside:boolean;sceneBelow:boolean;aligned:boolean;name:string;button:boolean}>(`(() => {
        const text=document.querySelector('.greeting-text').getBoundingClientRect(), scene=document.querySelector('.greeting-scene').getBoundingClientRect();
        const name=document.querySelector('.greeting-name'), nr=name.getBoundingClientRect(), button=document.querySelector('.refresh-button').getBoundingClientRect();
        return {inside:document.documentElement.scrollWidth<=innerWidth && nr.left>=0 && nr.right<=innerWidth && scene.right<=innerWidth,
          sceneBelow:scene.top>=text.bottom-1,aligned:Math.abs(scene.left-text.left)<1,name:name.textContent,
          button:button.left>=0 && button.right<=innerWidth && button.bottom<=innerHeight};
      })()`);
      expect(longName).toEqual({inside:true,sceneBelow:true,aligned:true,name:'Slayer AlexandrineSupercalifragilisticexpialidociousExtraordinaire',button:true});
      await evaluate(`featureFixture.displayName = 'Camille Exemple'`);
      await evaluate('motionFixture.refreshAzure()');
      const clickPoint = await evaluate<{x:number;y:number}>(`(() => {
        const heading = document.querySelector('.overview-heading h1');
        heading.addEventListener('click', () => { window.battleClickThrough = true; }, {once:true});
        const rect = document.querySelector('knight-dragon-animation').getBoundingClientRect();
        return {x:rect.left+rect.width/2,y:rect.top+rect.height/2};
      })()`);
      await send('Input.dispatchMouseEvent', {type:'mousePressed', button:'left', clickCount:1, ...clickPoint});
      await send('Input.dispatchMouseEvent', {type:'mouseReleased', button:'left', clickCount:1, ...clickPoint});
      expect(await evaluate('window.battleClickThrough')).toBe(true);
      await evaluate("document.querySelector('[aria-label=\"Paramètres\"]').click()");
      await waitFor(() => evaluate('!document.querySelector(\'[aria-label="Animations"]\').disabled && !document.querySelector("#windows-animation-switch").disabled'));
      expect(await evaluate('document.querySelector(\'[aria-label="Paramètres"]\').getAttribute("aria-current")')).toBe('page');
      expect(await evaluate('Array.from(document.querySelectorAll(".rail .nav-item.active")).map(el=>el.getAttribute("aria-label"))')).toEqual(['Paramètres']);
      expect(await evaluate('Array.from(document.querySelectorAll(".rail [aria-current=page]")).map(el=>el.getAttribute("aria-label"))')).toEqual(['Paramètres']);
      expect(await evaluate('document.querySelector(\'[aria-label="Calendrier"]\').classList.contains("active")')).toBe(false);
      await send('Input.dispatchMouseEvent', {type:'mouseMoved', x:300, y:30});
      for (const width of [1920, 1325, 1000, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await evaluate(`document.querySelector('#app').dataset.theme=${JSON.stringify(theme)}`);
          expect(await evaluate('document.documentElement.scrollWidth <= innerWidth')).toBe(true);
          expect(await evaluate('document.querySelector("#app-animation-status").textContent')).toBe('');
          expect(await evaluate('document.querySelector(\'[aria-label="Animations"]\').getAttribute("aria-describedby")')).toContain('app-animation-status');
          expect(await evaluate('document.querySelector("#windows-animation-scope").textContent')).toBe('Affecte toutes les applications de ce poste.');
          expect(await evaluate('document.querySelectorAll(".settings-animations-card").length')).toBe(1);
          expect(await evaluate('document.querySelectorAll(".settings-animation-row").length')).toBe(2);
          expect(await evaluate('document.querySelector(".settings-animations-card .motion-notice")')).toBe(null);
          if ([1325, 390].includes(width)) await shot(`animation-settings-${width}-${theme}.png`);
        }
      }
      await evaluate('document.querySelector("#app").dataset.theme="dark"');
      const escape = async () => {
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      };
      const tab = async (shift = false) => {
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 });
      };
      for (const width of [1325,390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark','light']) {
          await evaluate(`document.querySelector("#app").dataset.theme=${JSON.stringify(theme)}`);
          for (const flag of [false,true]) {
            if (await evaluate('featureFixture.enabled') !== flag) {
              await evaluate('document.querySelector("#app-animation-switch").click()');
              await waitFor(() => evaluate(`featureFixture.enabled===${flag} && !document.querySelector("#app-animation-switch").disabled`));
            }
            for (const reduce of [false,true]) {
              await send('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion',value:reduce ? 'reduce':'no-preference' }] });
              await waitFor(() => evaluate(`document.documentElement.dataset.motion==='${flag && !reduce ? 'on':'off'}'`));
              await evaluate('document.activeElement.blur()');
              const before = await evaluate<{x:number;y:number;width:number;height:number;put:number;post:number}>(`(() => {
                const r=document.querySelector('#windows-animation-switch').closest('.ui-switch').getBoundingClientRect();
                return {x:r.x,y:r.y,width:r.width,height:r.height,put:featureFixture.calls.filter(c=>c==='PUT').length,post:featureFixture.windowsCalls.filter(c=>c==='POST').length};
              })()`);
              await send('Input.dispatchMouseEvent', { type:'mouseMoved',x:before.x+12,y:before.y+12 });
              await evaluate('new Promise(resolve=>setTimeout(resolve,180))');
              const hovered = await evaluate<{inside:boolean;stable:boolean;border:boolean;focusRoom:boolean;duration:string}>(`(() => {
                const c=document.querySelector('#windows-animation-switch'), wrap=c.closest('.ui-switch'),r=wrap.getBoundingClientRect(),s=getComputedStyle(wrap),cr=c.getBoundingClientRect();
                const probe=document.createElement('span');probe.style.color='var(--action)';document.querySelector('#app').appendChild(probe);
                const expected=getComputedStyle(probe).color;probe.remove();
                return {inside:r.left>=0 && r.right<=innerWidth && document.documentElement.scrollWidth<=innerWidth,
                  stable:r.x===${before.x} && r.y===${before.y} && r.width===${before.width} && r.height===${before.height},
                  border:s.borderColor===expected && getComputedStyle(c).borderColor===expected,
                  focusRoom:cr.left-6>=r.left && cr.right+6<=r.right && cr.top-6>=r.top && cr.bottom+6<=r.bottom,duration:s.transitionDuration};
              })()`);
              expect(hovered.inside && hovered.stable && hovered.border && hovered.focusRoom).toBe(true);
              expect(hovered.duration).toBe(flag && !reduce ? '0.16s' : '0s');
              expect(await evaluate('featureFixture.calls.filter(c=>c==="PUT").length')).toBe(before.put);
              expect(await evaluate('featureFixture.windowsCalls.filter(c=>c==="POST").length')).toBe(before.post);
              expect(await evaluate('document.querySelector("#windows-animation-switch").getAttribute("aria-checked")')).toBe('false');
              expect(await evaluate('document.querySelector("#app-animation-switch").checked')).toBe(flag);
              if (theme==='dark' && flag && !reduce) await shot(width===1325 ? 'animation-settings-switch-hover.png' : 'animation-settings-switch-hover-mobile.png');
              await evaluate('document.querySelector("#app-animation-switch").focus()');
              await tab();
              expect(await evaluate('document.activeElement.id')).toBe('windows-animation-switch');
              expect(await evaluate('getComputedStyle(document.activeElement).outlineStyle')).toBe('solid');
              await tab(true);
              expect(await evaluate('document.activeElement.id')).toBe('app-animation-switch');
              expect(await evaluate('getComputedStyle(document.activeElement).outlineWidth')).toBe('3px');
            }
          }
        }
      }
      await evaluate('motionFixture.navigate("features")');
      await waitFor(() => evaluate('document.querySelectorAll(".features-card .ui-switch").length===3'));
      expect(await evaluate('document.querySelector("h1").textContent')).toBe('IA Feature flags');
      expect(await evaluate('document.querySelector(".nav-item[aria-current=page]").getAttribute("aria-label")')).toBe('IA Feature flags');
      for (const width of [1325,390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor:1,mobile:false });
        for (const theme of ['dark','light']) {
          await evaluate(`document.querySelector("#app").dataset.theme=${JSON.stringify(theme)}`);
          expect(await evaluate('document.documentElement.scrollWidth<=innerWidth')).toBe(true);
          expect(await evaluate('Array.from(document.querySelectorAll(".features-card [role=switch]")).every(c=>c.classList.contains("ui-switch-control") && !!c.closest(".ui-switch"))')).toBe(true);
          const p = await evaluate<{x:number;y:number}>(`(() => {const r=document.querySelector('.features-card .ui-switch').getBoundingClientRect();return {x:r.left+12,y:r.top+12}})()`);
          await send('Input.dispatchMouseEvent', {type:'mouseMoved',...p});
          const control = await evaluate<{x:number;y:number}>(`(() => {const r=document.querySelector('.features-card .ui-switch-control').getBoundingClientRect();return {x:r.left+22,y:r.top+13}})()`);
          await send('Input.dispatchMouseEvent', {type:'mouseMoved',...control});
          expect(await evaluate('document.querySelector(".features-card .ui-switch").getBoundingClientRect().right<=innerWidth')).toBe(true);
          if (theme==='dark') await shot(width===1325 ? 'features-renamed.png' : 'features-renamed-mobile.png');
        }
      }
      await evaluate('motionFixture.navigate("settings")');
      await waitFor(() => evaluate('!document.querySelector("#app-animation-switch").disabled && !document.querySelector("#windows-animation-switch").disabled'));
      await evaluate('document.querySelector("#app").dataset.theme="dark"');
      const centers: Array<{width:number;flag:boolean;reduce:boolean;dx:number;dy:number;inside:boolean;scroll:boolean;backdrop:boolean}> = [];
      for (const width of [1920, 1325, 1000, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
        for (const flag of [false, true]) {
          if (await evaluate('featureFixture.enabled') !== flag) {
            await evaluate('document.querySelector(\'[aria-label="Animations"]\').click()');
            await waitFor(() => evaluate(`featureFixture.enabled === ${flag} && !document.querySelector('[aria-label="Animations"]').disabled`));
          }
          for (const reduce of [false, true]) {
            await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
            await waitFor(() => evaluate(`document.documentElement.dataset.motion === '${flag && !reduce ? 'on' : 'off'}'`));
            await evaluate('document.querySelector("#windows-animation-switch").click()');
            expect(await evaluate('document.querySelector("#windows-animation-switch").getAttribute("aria-checked")')).toBe('false');
            const bounds = await evaluate<{dx:number;dy:number;inside:boolean;scroll:boolean;backdrop:boolean}>(`(() => {
              const el=document.querySelector('dialog[open]'), r=el.getBoundingClientRect(), b=getComputedStyle(el,'::backdrop');
              return {dx:Math.abs((r.left+r.right)/2-innerWidth/2),dy:Math.abs((r.top+r.bottom)/2-innerHeight/2),
                inside:r.left>=16 && r.right<=innerWidth-16 && r.top>=16 && r.bottom<=innerHeight-16,
                scroll:el.scrollWidth<=el.clientWidth && document.documentElement.scrollWidth<=innerWidth,
                backdrop:b.position==='fixed' && ['top','right','bottom','left'].every(k=>b[k]==='0px') && b.backgroundColor==='rgba(0, 0, 0, 0.65)'};
            })()`);
            centers.push({width,flag,reduce,...bounds});
            expect(bounds.dx).toBeLessThanOrEqual(2); expect(bounds.dy).toBeLessThanOrEqual(2);
            expect(bounds.inside && bounds.scroll && bounds.backdrop).toBe(true);
            expect(await evaluate('document.activeElement.textContent')).toBe('Annuler');
            await tab(true);
            expect(await evaluate('document.activeElement.textContent')).toBe('Confirmer l’activation Windows');
            await tab();
            expect(await evaluate('document.activeElement.textContent')).toBe('Annuler');
            for (let n=0;n<4;n++) {
              await tab();
              expect(await evaluate('document.querySelector("dialog[open]").contains(document.activeElement)')).toBe(true);
            }
            // Le top layer et son backdrop rendent le rail inerte.
            const point = await evaluate<{x:number;y:number}>(`(() => {const r=document.querySelector('[aria-label="Overview"]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
            await send('Input.dispatchMouseEvent', {type:'mousePressed', button:'left', clickCount:1,...point});
            await send('Input.dispatchMouseEvent', {type:'mouseReleased', button:'left', clickCount:1,...point});
            expect(await evaluate('motionFixture.state.activeNav')).toBe('settings');
            if (flag && reduce && [1325,390].includes(width)) {
              await send('Input.dispatchMouseEvent', {type:'mouseMoved',x:width-20,y:820});
              await shot(width === 1325 ? 'animation-settings-confirm-centered.png' : 'animation-settings-confirm-centered-mobile.png');
            }
            if (reduce) await escape();
            else await evaluate('Array.from(document.querySelectorAll("dialog[open] button")).find(b=>b.textContent==="Annuler").click()');
            await waitFor(() => evaluate('!document.querySelector("dialog")'));
            expect(await evaluate('document.activeElement.id')).toBe('windows-animation-switch');
            expect(await evaluate('document.querySelector("#windows-animation-switch").getAttribute("aria-checked")')).toBe('false');
            expect(await evaluate('featureFixture.windowsCalls.includes("POST")')).toBe(false);
          }
        }
      }
      process.stdout.write('Centrage Windows (max px par largeur, 16 combinaisons) : ' + JSON.stringify(
        [1920,1325,1000,390].map(width => ({ width,
          dx: Math.max(...centers.filter(c => c.width === width).map(c => c.dx)),
          dy: Math.max(...centers.filter(c => c.width === width).map(c => c.dy)),
        })),
      ) + '\n');
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await send('Emulation.setDeviceMetricsOverride', { width: 1325, height: 1000, deviceScaleFactor: 1, mobile: false });
      await evaluate('document.querySelector("#app").dataset.theme="dark"; document.activeElement.blur()');
      await send('Input.dispatchMouseEvent', {type:'mouseMoved', x:1200, y:800});
      expect(await evaluate('document.querySelector(".nav-item:hover") === null')).toBe(true);
      expect(await evaluate('document.querySelector(\'[aria-label="Animations"]\').checked')).toBe(true);
      expect(await evaluate('document.querySelector("#windows-animation-switch").getAttribute("aria-checked")')).toBe('false');
      await shot('animation-settings.png');
      await shot('animation-settings-compact.png');
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
      await shot('animation-settings-compact-mobile.png');
      await send('Emulation.setDeviceMetricsOverride', { width: 1325, height: 1000, deviceScaleFactor: 1, mobile: false });
      for (const target of [true,false]) {
        await evaluate('featureFixture.holdWindows=true; document.querySelector("#windows-animation-switch").focus()');
        await space();
        expect(await evaluate('document.querySelector("#windows-confirm-scope").textContent')).toContain('TOUTES');
        expect(await evaluate('document.querySelector("#windows-confirm-scope").textContent')).toContain('serveur Windows');
        await evaluate('document.querySelector("dialog[open] button[type=submit]").click()');
        await waitFor(() => evaluate('typeof featureFixture.releaseWindows === "function"'));
        expect(await evaluate('document.querySelector("#windows-animation-switch").getAttribute("aria-checked")')).toBe(String(!target));
        expect(await evaluate('document.querySelector("#windows-animation-switch").disabled')).toBe(true);
        expect(await evaluate('document.querySelector("dialog[open]").contains(document.activeElement)')).toBe(true);
        await tab();
        expect(await evaluate('document.querySelector("dialog[open]").contains(document.activeElement)')).toBe(true);
        await escape();
        expect(await evaluate('!!document.querySelector("dialog[open]")')).toBe(true);
        await evaluate('featureFixture.releaseWindows(); featureFixture.releaseWindows=null; featureFixture.holdWindows=false');
        await waitFor(() => evaluate(`!document.querySelector("dialog") && featureFixture.windowsEnabled === ${target}`));
        expect(await evaluate('document.querySelector("#windows-animation-switch").getAttribute("aria-checked")')).toBe(String(target));
        expect(await evaluate('document.activeElement.id')).toBe('windows-animation-switch');
        expect(await evaluate('document.documentElement.dataset.motion')).toBe('off');
        expect(await evaluate('document.querySelector("#windows-animation-status").textContent')).toBe('Enregistré.');
      }
      expect(await evaluate('featureFixture.windowsBodies')).toEqual([
        {enabled:true,confirmGlobalChange:true},{enabled:false,confirmGlobalChange:true},
      ]);
      await evaluate('featureFixture.windowsFailPost=true; document.querySelector("#windows-animation-switch").click()');
      await evaluate('document.querySelector("dialog[open] button[type=submit]").click()');
      await waitFor(() => evaluate('document.querySelector("dialog[open] [role=alert]").textContent.includes("Échec Windows simulé")'));
      expect(await evaluate('document.querySelector("#windows-animation-switch").hasAttribute("aria-checked")')).toBe(false);
      expect(await evaluate('document.querySelector("#windows-animation-status").textContent')).toContain('inconnu');
      await evaluate('Array.from(document.querySelectorAll("dialog[open] button")).find(b=>b.textContent==="Annuler").click()');
      await waitFor(() => evaluate('!document.querySelector("dialog")'));
      await evaluate('featureFixture.windowsFailPost=false; document.querySelector(".windows-animations-row > button").click()');
      await waitFor(() => evaluate('document.querySelector("#windows-animation-switch").getAttribute("aria-checked")==="false"'));
      await evaluate('featureFixture.windowsFailGet=true; motionFixture.navigate("settings")');
      await waitFor(() => evaluate('document.querySelector("#windows-animation-status").textContent.includes("État Windows inconnu")'));
      expect(await evaluate('document.querySelector("#windows-animation-switch").hasAttribute("aria-checked")')).toBe(false);
      expect(await evaluate('document.querySelector("#windows-animation-switch").disabled')).toBe(true);
      await evaluate('featureFixture.windowsFailGet=false; document.querySelector(".windows-animations-row > button").click()');
      await waitFor(() => evaluate('document.querySelector("#windows-animation-switch").getAttribute("aria-checked")==="false"'));
      await evaluate('featureFixture.windowsUnsupported=true; motionFixture.navigate("settings")');
      await waitFor(() => evaluate('document.querySelector("#windows-animation-status").textContent.includes("uniquement")'));
      expect(await evaluate('document.querySelector("#windows-animation-switch").hasAttribute("aria-checked")')).toBe(false);
      expect(await evaluate('document.querySelector("#windows-animation-switch").disabled')).toBe(true);
      await evaluate('featureFixture.windowsUnsupported=false; motionFixture.navigate("settings")');
      await waitFor(() => evaluate('!document.querySelector("#windows-animation-switch").disabled && !document.querySelector(\'[aria-label="Animations"]\').disabled'));
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await waitFor(() => evaluate('document.documentElement.dataset.motion === "on"'));
      await evaluate('document.querySelector(\'[aria-label="Animations"]\').focus()');
      await space();
      await waitFor(() => evaluate('featureFixture.calls.includes("PUT") && document.documentElement.dataset.motion === "off"'));
      expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Animations');
      expect(await flags.enabled('animations')).toBe(false);
      await send('Page.reload');
      await waitFor(() => evaluate('!!document.querySelector(".greeting-word") && document.documentElement.dataset.motion === "off"'));
      expect(await evaluate('featureFixture.enabled')).toBe(false);
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
      await evaluate("motionFixture.navigate('overview')");
      expect(await evaluate('document.querySelector(".greeting-word-current").textContent')).toBe('Bonjour');
      expect(await evaluate('getComputedStyle(document.querySelector(".greeting-word")).animationName')).toBe('none');
      expect(await evaluate('!!document.querySelector(".greeting-word-next")')).toBe(false);
      await waitFor(() => evaluate('!!document.querySelector("knight-dragon-animation")?.scene'));
      expect(await evaluate('document.querySelector("knight-dragon-animation").hasAttribute("paused")')).toBe(true);
      const pausedTime = await evaluate<number>('document.querySelector("knight-dragon-animation").scene.time');
      await shot('dragon-motion-desactive-390.png');
      await evaluate('new Promise(resolve => setTimeout(resolve, 5200))');
      expect(await evaluate('document.querySelector(".greeting-word-current").textContent')).toBe('Bonjour');
      expect(await evaluate<number>('document.querySelector("knight-dragon-animation").scene.time')).toBe(pausedTime);
      await evaluate("motionFixture.navigate('settings')");
      await waitFor(() => evaluate('!document.querySelector(\'[aria-label="Animations"]\').disabled'));
      await evaluate('document.querySelector(\'[aria-label="Animations"]\').click()');
      await waitFor(() => evaluate('featureFixture.enabled && document.documentElement.dataset.motion === "on"'));
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await waitFor(() => evaluate('document.documentElement.dataset.motion === "off"'));
      await evaluate("motionFixture.navigate('overview')");
      for (const width of [1325, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await evaluate(`document.querySelector('#app').dataset.theme=${JSON.stringify(theme)}`);
          expect(await evaluate('document.querySelector(".motion-notice")')).toBe(null);
          expect(await evaluate('document.body.textContent.includes("Animations suspendues")')).toBe(false);
          expect(await evaluate('document.body.textContent.includes("Pour les autoriser sous Windows 11")')).toBe(false);
          expect(await evaluate('document.documentElement.scrollWidth<=innerWidth')).toBe(true);
          await shot(`dragon-motion-reduit-${width}-${theme}.png`);
        }
      }
      // La suppression vaut aussi pour les autres vues, avec et sans réduction système.
      for (const reduce of [false, true]) {
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
        await waitFor(() => evaluate(`document.documentElement.dataset.motion === '${reduce ? 'off' : 'on'}'`));
        for (const nav of ['overview','features','settings','workitems','pullrequests']) {
          await evaluate(`motionFixture.navigate(${JSON.stringify(nav)})`);
          expect(await evaluate('document.querySelector(".motion-notice")')).toBe(null);
          expect(await evaluate('document.body.textContent.includes("Animations suspendues") || document.body.textContent.includes("Pour les autoriser sous Windows 11")')).toBe(false);
          expect(await evaluate('document.documentElement.dataset.motion')).toBe(reduce ? 'off' : 'on');
        }
      }
      await evaluate('motionFixture.navigate("overview")');
      await waitFor(() => evaluate('!!document.querySelector("knight-dragon-animation")?.scene'));
      expect(await evaluate('document.querySelector("knight-dragon-animation").hasAttribute("paused")')).toBe(true);
      expect(await evaluate('getComputedStyle(document.querySelector(".greeting-word")).animationName')).toBe('none');
      expect(await evaluate('!!document.querySelector(".greeting-word-next")')).toBe(false);
      const reducedTime = await evaluate<number>('document.querySelector("knight-dragon-animation").scene.time');
      await evaluate('new Promise(resolve => setTimeout(resolve, 5200))');
      expect(await evaluate('document.querySelector(".greeting-word-current").textContent')).toBe('Bonjour');
      expect(await evaluate<number>('document.querySelector("knight-dragon-animation").scene.time')).toBe(reducedTime);
      await evaluate("motionFixture.navigate('settings')");
      await waitFor(() => evaluate('!document.querySelector(\'[aria-label="Animations"]\').disabled'));
      expect(await evaluate('document.querySelector(".settings-animations-card .motion-notice")')).toBe(null);
      await evaluate('document.querySelector(\'[aria-label="Animations"]\').click()');
      await waitFor(() => evaluate('!featureFixture.enabled && !document.querySelector(\'[aria-label="Animations"]\').disabled'));
      expect(await evaluate('document.documentElement.dataset.motion')).toBe('off');
      await evaluate('document.querySelector(\'[aria-label="Animations"]\').click()');
      await waitFor(() => evaluate('featureFixture.enabled && !document.querySelector(\'[aria-label="Animations"]\').disabled'));
      await evaluate("motionFixture.navigate('overview')");
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
      await waitFor(() => evaluate('document.documentElement.dataset.motion === "on"'));
      expect(await evaluate('document.querySelector(".motion-notice")')).toBe(null);
      await waitFor(() => evaluate('document.querySelector("knight-dragon-animation")?.scene?.playing === true'));
      const resumedTime = await evaluate<number>('document.querySelector("knight-dragon-animation").scene.time');
      await waitFor(() => evaluate(`document.querySelector("knight-dragon-animation").scene.time > ${resumedTime} + 0.2`));
      expect(consoleErrors).toEqual([]);
      // Force une URL absente sur la prochaine scène, sans modifier les sprites copiés.
      await evaluate(`(() => {
        window.removedBattle = document.querySelector('knight-dragon-animation');
        motionFixture.navigate('settings');
        const create = document.createElement.bind(document);
        document.createElement = function(name, ...args) {
          const el = create(name, ...args);
          if (name === 'knight-dragon-animation') el.setAttribute('assets', '/images-absentes');
          return el;
        };
        motionFixture.navigate('overview');
      })()`);
      await waitFor(() => evaluate('removedBattle.scene === null'));
      await waitFor(() => evaluate('document.querySelector("#toast-region")?.textContent.includes("Animation indisponible")'));
      await waitFor(() => evaluate(`(() => {
        const alert = document.querySelector('#toast-region [role="alert"]');
        return alert && getComputedStyle(alert).opacity === '1' && alert.getBoundingClientRect().width > 0;
      })()`));
      expect(consoleErrors.some((text) => text.includes('Impossible de charger les images'))).toBe(true);
      await shot('dragon-animation-image-absente.png');
    } finally {
      socket?.close(); browser.kill();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 270000);
});

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 10000): Promise<void> {
  for (let attempt = 0; attempt < timeoutMs / 100; attempt++) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Délai du navigateur local dépassé');
}
