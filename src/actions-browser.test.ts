import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { describe, expect, it } from 'vitest';

// Régression de hit-testing : le pseudo-élément du lien de PR couvre toute la ligne.
// Aucun serveur de l'application ni service externe n'est utilisé.
const browserPath = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
].find(existsSync);

describe.skipIf(!browserPath)('actions de PR dans un navigateur local', () => {
  it('atteint le vrai bouton et les commandes sans activer le lien étendu', async () => {
    const root = process.cwd();
    const app = readFileSync(join(root, 'public/app.js'), 'utf8')
      .replace(/^import \{ Terminal \}.*\r?\n/m, 'const Terminal = class {};\n')
      .replace(/^import \{ FitAddon \}.*\r?\n/m, 'const FitAddon = class {};\n')
      .replace(/\r?\ninit\(\);\s*$/, '\nwindow.fixture = { state, renderOverview, renderRowActions, renderNoteButton, renderSubtaskCreator, get noteIndicators() { return noteIndicators; } };');
    const html = `<!doctype html><html lang="fr"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="app"></div><div id="toast-region"></div><script>
      window.repoFixture = {
        repository: {id:'alpha',name:'depot-fictif',project:'Projet local',url:'https://fstq.visualstudio.com/Code/_git/alpha'},
        calls: [], fail: false,
        association(confirmed = false, ids = ['alpha']) {
          const match = {repository:this.repository,source:confirmed?'user':'copilot',reason:'Correspondance locale.'};
          return {reason:'Correspondance locale.',accepted:!confirmed,confirmed,matches:ids.length?[match]:[],suggestions:[match]};
        },
        data(item) { return {status:'completed',total:1,processed:1,copilotCalls:1,cacheHits:0,warnings:[],azureConnectionRevision:null,autoRepositoryDetection:true,items:{501:item}}; },
      };
      window.fetch = async (url, options = {}) => {
        let data;
        if (String(url).endsWith('/confirmation')) {
          const ids = JSON.parse(options.body).repositoryIds;
          repoFixture.calls.push(ids);
          if (repoFixture.hold) await new Promise(resolve => { repoFixture.release = resolve; });
          if (repoFixture.fail) { repoFixture.fail = false; return new Response(JSON.stringify({error:'Enregistrement indisponible'}),{status:409,headers:{'Content-Type':'application/json'}}); }
          data = repoFixture.data(repoFixture.association(ids !== null, ids || ['alpha']));
        } else if (String(url).includes('/repositories')) data = repoFixture.data(repoFixture.association());
        else if (String(url).includes('/copilot/estimates')) data = {azureConnectionRevision:null,estimates:{}};
        else data = String(url).includes('calendar') ? {range:{currentWeek:'2026-12-07',today:'2026-12-10'},entries:[]} : {counts:{42:2,43:1},notes:[]};
        return new Response(JSON.stringify(data), {status:200,headers:{'Content-Type':'application/json'}});
      };
      </script><script type="module" src="/app.js"></script></body></html>`;
    const files: Record<string, [string | Buffer, string]> = {
      '/': [html, 'text/html'],
      '/app.js': [app, 'text/javascript'],
      '/style.css': [readFileSync(join(root, 'public/style.css')), 'text/css'],
      '/work-items.js': [readFileSync(join(root, 'public/work-items.js')), 'text/javascript'],
      '/assets/fonts/ibm-plex-sans-latin.woff2': [readFileSync(join(root, 'public/assets/fonts/ibm-plex-sans-latin.woff2')), 'font/woff2'],
      '/assets/fonts/ibm-plex-mono-700-latin.woff2': [readFileSync(join(root, 'public/assets/fonts/ibm-plex-mono-700-latin.woff2')), 'font/woff2'],
    };
    const server: Server = createServer((req, res) => {
      const file = files[req.url ?? ''];
      if (!file) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': file[1] }); res.end(file[0]);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Serveur de fixture indisponible');
    const base = `http://127.0.0.1:${address.port}`;
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/(KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|PASS)$/i.test(name)));
    const browser: ChildProcess = spawn(browserPath!, [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking', '--disable-extensions', '--proxy-server=127.0.0.1:9',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--remote-debugging-port=0',
      `--user-data-dir=${mkdtempSync(join(tmpdir(), 'dragon-test-'))}`, base,
    ], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    let socket: WebSocket | undefined;
    try {
      let endpoint = '';
      browser.stderr!.on('data', (data: Buffer) => { endpoint ||= String(data).match(/DevTools listening on (ws:\/\/\S+)/)?.[1] ?? ''; });
      await viWait(() => !!endpoint);
      const port = new URL(endpoint).port;
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as Array<{ type: string; url: string; webSocketDebuggerUrl: string }>;
      const page = pages.find((item) => item.type === 'page' && item.url.startsWith(base));
      if (!page) throw new Error('Page de fixture introuvable');
      socket = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise<void>((resolve, reject) => { socket!.once('open', resolve); socket!.once('error', reject); });
      let id = 0;
      const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
      socket.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        const request = pending.get(message.id);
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
      await viWait(async () => !!(await evaluate('window.fixture')));
      await evaluate('document.fonts.ready');
      await evaluate(`(() => {
        fixture.state.setupNoticeDismissed = true;
        fixture.state.azure = {workItems:[], pullRequests:[
          {id:42,title:'PR locale',project:'Projet',repository:'Dépôt',url:'#pr42',commentCount:0},
          {id:43,title:'PR à réviser',project:'Projet',repository:'Dépôt',url:'#pr43',commentCount:0,createdByMe:false,reviewRequested:true}
        ],errors:[]};
        fixture.renderOverview({refresh:false});
        window.linkClicks=0;
        document.querySelectorAll('.pr-title-link').forEach(a=>a.addEventListener('click',e=>{window.linkClicks++;e.preventDefault()}));
      })()`);
      await viWait(() => evaluate('document.querySelector(\'button[aria-label="Notes pour PR locale · 2 notes"]\') !== null'));
      const click = async (selector: string) => {
        await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',inline:'center',behavior:'instant'})`);
        await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        let box = await evaluate<{ x: number; y: number }>(`(() => {const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...box });
        box = await evaluate<{ x: number; y: number }>(`(() => {const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...box });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...box, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...box, button: 'left', clickCount: 1 });
      };
      const point = async (x: number, y: number, press = false) => {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        if (press) {
          await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
          await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        }
      };
      const sectorPoint = (index: number) => evaluate<{ x: number; y: number }>(`(() => {
        const p = document.querySelector('.row-actions-panel:not([hidden])'), r = p.getBoundingClientRect();
        const a = (-90 + ${index} * 360 / p.querySelectorAll('.row-actions-slot').length) * Math.PI / 180;
        return {x:r.left+r.width/2+r.width*.38*Math.cos(a),y:r.top+r.height/2+r.height*.38*Math.sin(a)};
      })()`);
      const trigger = 'button[aria-label="Actions pour la PR !42"]';
      await evaluate(`document.querySelector(${JSON.stringify(trigger)}).scrollIntoView({block:'center',inline:'center',behavior:'instant'})`);
      const originalPR = await evaluate<{x:number;y:number}>(`(() => {
        const r=document.querySelector(${JSON.stringify(trigger)}).getBoundingClientRect();
        return {x:r.left+r.width/2,y:r.top+r.height/2};
      })()`);
      await point(originalPR.x, originalPR.y);
      await new Promise((resolve) => setTimeout(resolve, 350));
      expect(await evaluate(`document.querySelector(${JSON.stringify(trigger)}).getAttribute('aria-expanded')`)).toBe('true');
      expect(await evaluate('window.linkClicks')).toBe(0);
      {
        const p = await sectorPoint(1);
        for (let step=1;step<=12;step++) await point(originalPR.x+(p.x-originalPR.x)*step/12, originalPR.y+(p.y-originalPR.y)*step/12);
        await new Promise((resolve) => setTimeout(resolve, 350));
        expect(await evaluate(`document.querySelector(${JSON.stringify(trigger)}).getAttribute('aria-expanded')`)).toBe('true');
        await point(p.x, p.y, true);
      }
      expect(await evaluate('!!document.querySelector(".notes-dialog[open]")')).toBe(true);
      expect(await evaluate('window.linkClicks')).toBe(0);
      await evaluate('document.querySelector(".notes-dialog").close()');
      await viWait(() => evaluate('document.activeElement.getAttribute("aria-label") === "Actions pour la PR !42"'));
      await click('.pr-title-link');
      expect(await evaluate('window.linkClicks')).toBe(1);
      await click('button[aria-label="Actions pour la PR !43"]');
      expect(await evaluate(`(() => {const t=document.querySelector('button[aria-label="Actions pour la PR !43"]');return document.getElementById(t.getAttribute('aria-controls')).querySelectorAll('[role=menuitem]').length})()`)).toBe(1);
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Actions pour la PR !43');

      // Les vrais créateurs d'action doivent produire deux pictogrammes distincts.
      for (const width of [1325, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await evaluate(`(() => {
            document.getElementById('app').dataset.theme = ${JSON.stringify(theme)};
            const item = {id: 501, title: 'Tâche locale'};
            const creator = fixture.renderSubtaskCreator(item);
            const owner = fixture.renderRowActions('tâche locale', [creator.button, fixture.renderNoteButton('workitem', item)]);
            owner.id = 'icons-fixture';
            Object.assign(owner.style, {position:'fixed', left:'45%', top:'45%'});
            document.getElementById('app').appendChild(owner);
            owner.querySelector('.row-actions-trigger').click();
          })()`);
          expect(await evaluate(`(() => {
            const panel = document.querySelector('.row-actions-panel:not([hidden])');
            const task = panel.querySelector('[data-action-icon="subtaskAdd"] svg');
            const note = panel.querySelector('.note-button svg');
            const visible = svg => {
              const rect = svg.getBoundingClientRect();
              return rect.width === 24 && rect.height === 24 && getComputedStyle(svg).visibility === 'visible';
            };
            return {
              distinct: task.innerHTML !== note.innerHTML,
              hierarchyPlus: !!task.querySelector('path[d="M16 13v4M14 15h4"]'),
              noteLines: note.querySelectorAll('line').length,
              visible: visible(task) && visible(note),
            };
          })()`)).toEqual({ distinct: true, hierarchyPlus: true, noteLines: 3, visible: true });
          await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Actions pour tâche locale');
          await evaluate("document.getElementById('icons-fixture').remove()");
        }
      }

      // Trajets natifs depuis le bouton FERMÉ : aucun .click() pour ouvrir.
      // Le portail déplace ce bouton; son ancien rectangle n'est pas la roue.
      const pausePastClose = () => new Promise((resolve) => setTimeout(resolve, 350));
      for (const width of [1325, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await evaluate(`document.getElementById('app').dataset.theme = ${JSON.stringify(theme)}`);
          for (const edge of [false, true]) {
            for (const count of [1, 2]) {
              await point(1, 400);
              await evaluate(`(() => {
                window.hoverHits = [];
                const buttons = ['Ajouter une sous-tâche', 'Note'].slice(0, ${count}).map((text, i) => {
                  const b = Object.assign(document.createElement('button'), {textContent:text});
                  b.addEventListener('click', () => window.hoverHits.push(i)); return b;
                });
                const owner = fixture.renderRowActions('trajet local', buttons);
                owner.id = 'hover-fixture';
                Object.assign(owner.style, {position:'fixed', zIndex:'5', ...${edge} ? {right:'2px',top:'2px'} : {left:'45%',top:'45%'}});
                document.getElementById('app').appendChild(owner);
                document.activeElement?.blur();
                if (${edge}) owner.querySelector('button').focus();
              })()`);
              const original = await evaluate<{left:number;right:number;top:number;bottom:number;x:number;y:number}>(`(() => {
                const r=document.querySelector('#hover-fixture button').getBoundingClientRect();
                return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,x:r.left+r.width/2,y:r.top+r.height/2};
              })()`);
              expect(await evaluate('document.querySelector("#hover-fixture button").getAttribute("aria-expanded")')).toBe('false');
              await point(original.x, original.y);
              await pausePastClose();
              const wheel = await evaluate<{x:number;y:number;radius:number;hub:number}>(`(() => {
                const p=document.querySelector('.row-actions-panel:not([hidden])'),r=p.getBoundingClientRect();
                return {x:r.left+r.width/2,y:r.top+r.height/2,radius:r.width/2,hub:p.querySelector('.row-actions-trigger').getBoundingClientRect().width};
              })()`);
              expect(wheel.radius * 2).toBeLessThan(190);
              expect(wheel.hub / (wheel.radius * 2)).toBeGreaterThan(.44);
              expect(wheel.hub / (wheel.radius * 2)).toBeLessThan(.5);
              if (edge) expect(wheel.x).toBeLessThan(original.x - 20);
              let previous = {x:original.x,y:original.y};
              const travel = async (target: {x:number;y:number}) => {
                for (let step=1;step<=12;step++) {
                  await point(previous.x+(target.x-previous.x)*step/12, previous.y+(target.y-previous.y)*step/12);
                }
                previous = target;
              };
              await travel(wheel);
              // Extrémités latérales hors du rectangle original, dans les deux secteurs.
              for (const side of [-1, 1]) {
                for (const index of Array.from({length:count}, (_, i) => i)) {
                  const target = {x:wheel.x+side*wheel.radius*.94,y:wheel.y+(index===0?-8:8)};
                  expect(target.x < original.left || target.x > original.right || target.y < original.top || target.y > original.bottom).toBe(true);
                  await travel(target);
                  await pausePastClose();
                  expect(await evaluate('!!document.querySelector(".row-actions-panel:not([hidden])")')).toBe(true);
                  expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent'))
                    .toBe(['Ajouter une sous-tâche','Note'][index]);
                  expect(await evaluate(`(() => {
                    const panel = document.querySelector('.row-actions-panel:not([hidden])');
                    const hub = panel.querySelector('.row-actions-trigger'), label = hub.querySelector('.row-actions-trigger-label');
                    const icon = panel.querySelectorAll('.row-actions-slot svg')[${index}];
                    const p = panel.getBoundingClientRect(), h = hub.getBoundingClientRect();
                    const l = label.getBoundingClientRect(), s = icon.getBoundingClientRect();
                    return p.left >= 0 && p.top >= 0 && p.right <= innerWidth && p.bottom <= innerHeight
                      && l.left >= h.left && l.right <= h.right && l.top >= h.top && l.bottom <= h.bottom
                      && label.scrollWidth <= label.clientWidth && label.scrollHeight <= label.clientHeight
                      && s.width >= 22 && s.height >= 22
                      && [s.left, s.right].every(x => [s.top, s.bottom].every(y => Math.hypot(x - (p.left + p.width / 2), y - (p.top + p.height / 2)) <= p.width / 2));
                  })()`)).toBe(true);
                  expect(await evaluate(`document.elementFromPoint(${target.x},${target.y})?.closest('[role=menuitem]')?.getAttribute('aria-label')`))
                    .toBe(['Ajouter une sous-tâche','Note'][index]);
                  await travel(wheel);
                  expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent')).toBe('Actions');
                  expect(await evaluate('document.querySelectorAll(".row-actions-panel:not([hidden]) [data-active=true]").length')).toBe(0);
                }
              }
              // Les séparations appartiennent aussi au disque (pas aux secteurs clippés).
              await travel({x:wheel.x+wheel.radius*.96,y:wheel.y});
              await pausePastClose();
              expect(await evaluate('!!document.querySelector(".row-actions-panel:not([hidden])")')).toBe(true);
              await point(1, 400);
              await pausePastClose();
              expect(await evaluate('!!document.querySelector(".row-actions-panel:not([hidden])")')).toBe(false);
              // Réouverture par survol original, puis véritable clic sur le secteur.
              await point(original.x, original.y);
              await travel(wheel);
              const target = {x:wheel.x+wheel.radius*.94,y:wheel.y+(count===2?8:-8)};
              await travel(target);
              await pausePastClose();
              await point(target.x,target.y,true);
              expect(await evaluate('window.hoverHits')).toEqual([count-1]);
              expect(await evaluate('window.linkClicks')).toBe(1);
              await evaluate('document.getElementById("hover-fixture").remove()');
            }
          }
        }
      }

      // Le dialogue précédent a chargé une liste vide; rétablir les comptes de fixture.
      await evaluate(`fixture.noteIndicators.filter(e => e.subject === 'pullrequest' && (e.id === 42 || e.id === 43)).forEach(e => e.update(e.id === 42 ? 2 : 1))`);
      for (const width of [1920, 1325, 1000, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await evaluate(`document.getElementById('app').dataset.theme = ${JSON.stringify(theme)}`);
          for (const pr of [42, 43]) {
            const selector = `button[aria-label="Actions pour la PR !${pr}"]`;
            await point(1, 1);
            await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            expect(await evaluate(`(() => {
              const t = document.querySelector(${JSON.stringify(selector)}), b = t.querySelector('.note-badge');
              return { pr: ${pr}, expanded: t.getAttribute('aria-expanded'), count: b.textContent, hidden: b.hidden, display: getComputedStyle(b).display };
            })()`)).toEqual({ pr, expanded: 'false', count: pr === 42 ? '2' : '1', hidden: false, display: 'block' });
            await click(selector);
            const geometry = await evaluate<{ fits: boolean; hit: boolean; labels: boolean; count: number }>(`(() => {
              const t = document.querySelector(${JSON.stringify(selector)});
              const p = document.getElementById(t.getAttribute('aria-controls'));
              const r = t.getBoundingClientRect(), box = p.getBoundingClientRect();
              const slots = [...p.querySelectorAll('.row-actions-slot')];
              return {
                fits: box.left >= 8 && box.top >= 8 && box.right <= innerWidth - 8 && box.bottom <= innerHeight - 8,
                hit: t.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
                labels: t.scrollWidth <= t.clientWidth && t.scrollHeight <= t.clientHeight,
                count: slots.length
              };
            })()`);
            expect(geometry).toEqual({ fits: true, hit: true, labels: true, count: pr === 42 ? 2 : 1 });
            expect(await evaluate(`(() => {
              const t = document.querySelector(${JSON.stringify(selector)}), p = document.getElementById(t.getAttribute('aria-controls'));
              const b = p.querySelector('.note-button .note-badge'), icon = p.querySelector('.note-button svg');
              const r = b.getBoundingClientRect(), i = icon.getBoundingClientRect(), hub = t.getBoundingClientRect(), wheel = p.getBoundingClientRect();
              return {
                centerHidden: getComputedStyle(t.querySelector('.note-badge')).display === 'none',
                count: b.textContent, visible: getComputedStyle(b).display !== 'none',
                accessible: p.querySelector('.note-button').getAttribute('aria-label'),
                beside: r.left >= i.left && r.left <= i.right && Math.abs((r.top+r.bottom-i.top-i.bottom)/2) < 1,
                clearHub: r.bottom <= hub.top || r.top >= hub.bottom || r.right <= hub.left || r.left >= hub.right,
                unclipped: [r.left+1,r.right-1].every(x => [r.top+1,r.bottom-1].every(y =>
                  Math.hypot(x-wheel.left-wheel.width/2,y-wheel.top-wheel.height/2) < wheel.width/2 &&
                  document.elementFromPoint(x,y)?.closest('.note-button') === b.parentElement))
              };
            })()`)).toEqual({
              centerHidden: true, count: pr === 42 ? '2' : '1', visible: true,
              accessible: pr === 42 ? 'Notes pour PR locale · 2 notes' : 'Notes pour PR à réviser · 1 note',
              beside: true, clearHub: true, unclipped: true,
            });
            expect(await evaluate(`(() => {
              const p = document.querySelector('.row-actions-panel:not([hidden])');
              const glass = getComputedStyle(p);
              const translucent = /\\/ 0\\./.test(glass.backgroundColor);
              const blurred = glass.backdropFilter !== 'none';
              const sheet = document.querySelector('link[rel="stylesheet"]').sheet;
              const index = [...sheet.cssRules].findIndex(r => r.conditionText?.includes('backdrop-filter'));
              const rule = sheet.cssRules[index].cssText;
              sheet.deleteRule(index);
              try {
                const fallback = getComputedStyle(p);
                return { translucent, blurred, opaqueFallback: /^rgb\\(/.test(fallback.backgroundColor) && fallback.backdropFilter === 'none' };
              } finally { sheet.insertRule(rule, index); }
            })()`)).toEqual({ translucent: true, blurred: true, opaqueFallback: true });
            if (process.env.DRAGON_ACTIONS_SHOTS) {
              const image = await send('Page.captureScreenshot', { format: 'png' }) as { data: string };
              writeFileSync(join(process.env.DRAGON_ACTIONS_SHOTS, `actions-${width}-${theme}-${pr}.png`), Buffer.from(image.data, 'base64'));
            }
            const nearCorner = await evaluate<{ x: number; y: number }>(`(() => {
              const r = document.querySelector('.row-actions-panel:not([hidden])').getBoundingClientRect();
              return {x:r.left+5,y:r.top+5};
            })()`);
            await point(nearCorner.x, nearCorner.y);
            expect(await evaluate('window.linkClicks')).toBe(1);
            await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
          }
        }
      }
        // Fixtures locales : chaque secteur doit recevoir les clics loin de son icône,
        // y compris juste de part et d'autre des séparations.
        for (const width of [1325, 390]) {
          await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
          for (const theme of ['dark', 'light']) {
            await evaluate(`document.getElementById('app').dataset.theme = ${JSON.stringify(theme)}`);
            for (const count of [1, 2, 3]) {
              await evaluate(`(() => {
                window.sectorHits = [];
                const labels = ['Première commande très longue', 'Deuxième commande', 'Troisième commande'];
                const buttons = labels.slice(0, ${count}).map((text, i) => {
                  const b = document.createElement('button'); b.textContent = text;
                  b.addEventListener('click', () => window.sectorHits.push(i)); return b;
                });
                const owner = fixture.renderRowActions('fixture secteurs', buttons);
                owner.id = 'sector-fixture';
                Object.assign(owner.style, { position:'fixed', left:'45%', top:'45%', zIndex:'5' });
                document.getElementById('app').appendChild(owner);
              })()`);
              await evaluate(`document.querySelector('#sector-fixture .row-actions-trigger').click()`);
              expect(await evaluate('window.sectorHits.length')).toBe(0);
              await point(1, 1);
              await send('Input.dispatchKeyEvent', { type:'keyDown', key:'End', code:'End', windowsVirtualKeyCode:35 });
              expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent'))
                .toBe(['Première commande très longue', 'Deuxième commande', 'Troisième commande'][count - 1]);
              await evaluate('document.querySelector(".row-actions-trigger.is-centered").focus()');
              expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent')).toBe('Actions');
              const center = await evaluate<{ x:number; y:number }>(`(() => {
                const r = document.querySelector('.row-actions-trigger.is-centered').getBoundingClientRect();
                return {x:r.left+r.width/2,y:r.top+r.height/2};
              })()`);
              await point(center.x, center.y, true);
              expect(await evaluate('window.sectorHits')).toEqual([]);
              expect(await evaluate('document.querySelector(".row-actions-panel:not([hidden])") === null')).toBe(true);
              await evaluate(`document.querySelector('#sector-fixture .row-actions-trigger').click()`);
              await evaluate('document.querySelector(".row-actions-trigger.is-centered").focus()');
              expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent')).toBe('Actions');
              const corner = await evaluate<{x:number;y:number}>(`(() => {const r=document.querySelector('.row-actions-panel:not([hidden])').getBoundingClientRect();return {x:r.left+2,y:r.top+2}})()`);
              await point(corner.x, corner.y, true);
              expect(await evaluate('window.sectorHits')).toEqual([]);
              expect(await evaluate('document.querySelector(".row-actions-panel:not([hidden])") === null')).toBe(true);
              await evaluate(`document.querySelector('#sector-fixture .row-actions-trigger').click()`);
              for (let i = 0; i < count; i++) {
                const p = await sectorPoint(i);
                await point(p.x, p.y);
                expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent'))
                  .toBe(['Première commande très longue', 'Deuxième commande', 'Troisième commande'][i]);
                // Entrer au centre annule aussi le focus précédent, sans action.
                await point(center.x, center.y);
                expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent')).toBe('Actions');
                expect(await evaluate('document.querySelectorAll(".row-actions-panel:not([hidden]) [data-active=true]").length')).toBe(0);
                await point(p.x, p.y);
                expect(await evaluate(`(() => {
                  const panel = document.querySelector('.row-actions-panel:not([hidden])'), r = panel.getBoundingClientRect();
                  const slot = panel.querySelectorAll('.row-actions-slot')[${i}];
                  const sweep = 360 / ${count}, start = -90 - sweep / 2 + ${i} * sweep;
                  return [2, sweep/2, sweep-2].every(offset => [r.width*.29, r.width*.46].every(radius => {
                    const a = (start+offset)*Math.PI/180;
                    return document.elementFromPoint(r.left+r.width/2+radius*Math.cos(a),r.top+r.height/2+radius*Math.sin(a))?.closest('[role=menuitem]') === slot.querySelector('button');
                  })) && [[2,2],[r.width-2,2],[2,r.height-2],[r.width-2,r.height-2]].every(([x,y]) =>
                    !document.elementFromPoint(r.left+x,r.top+y)?.closest('.row-actions-panel'));
                })()`)).toBe(true);
                expect(await evaluate(`(() => {
                  const t=document.querySelector('.row-actions-trigger.is-centered'),r=t.getBoundingClientRect();
                  const p=t.parentElement.getBoundingClientRect();
                  const label=t.querySelector('.row-actions-trigger-label'), l=label.getBoundingClientRect();
                  return r.width===r.height && p.width===p.height && Math.abs(r.left+r.width/2-p.left-p.width/2)<1
                    && t.scrollHeight<=t.clientHeight && t.scrollWidth<=t.clientWidth
                    && l.left>=r.left && l.right<=r.right && l.top>=r.top && l.bottom<=r.bottom
                    && label.scrollHeight<=label.clientHeight && label.scrollWidth<=label.clientWidth;
                })()`)).toBe(true);
                if (process.env.DRAGON_ACTIONS_SHOTS) {
                  const image = await send('Page.captureScreenshot', { format: 'png' }) as { data: string };
                  writeFileSync(join(process.env.DRAGON_ACTIONS_SHOTS, `sectors-${width}-${theme}-${count}-${i}.png`), Buffer.from(image.data, 'base64'));
                }
                const edgePoint = await evaluate<{x:number;y:number}>(`(() => {
                  const r=document.querySelector('.row-actions-panel:not([hidden])').getBoundingClientRect();
                  const a=(-90-180/${count}+${i}*360/${count}+2)*Math.PI/180;
                  return {x:r.left+r.width/2+r.width*.46*Math.cos(a),y:r.top+r.height/2+r.height*.46*Math.sin(a)};
                })()`);
                await point(edgePoint.x, edgePoint.y, true);
                expect(await evaluate('window.sectorHits')).toEqual(Array.from({ length: i + 1 }, (_, n) => n));
                if (i + 1 < count) await evaluate(`document.querySelector('#sector-fixture .row-actions-trigger').click()`);
              }
              const touchCenter = await evaluate<{x:number;y:number}>(`(() => {const r=document.querySelector('#sector-fixture .row-actions-trigger').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
              await send('Emulation.setTouchEmulationEnabled', {enabled:true,maxTouchPoints:1});
              await send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{...touchCenter,id:0}]});
              await send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
              await viWait(() => evaluate('document.querySelector(\'button[aria-label="Actions pour fixture secteurs"]\').getAttribute("aria-expanded") === "true"'));
              expect(await evaluate('document.querySelector(\'button[aria-label="Actions pour fixture secteurs"]\').getAttribute("aria-expanded")')).toBe('true');
              expect(await evaluate('window.sectorHits.length')).toBe(count);
              await send('Input.dispatchKeyEvent', {type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
              await send('Emulation.setTouchEmulationEnabled', {enabled:false});
              await evaluate("document.getElementById('sector-fixture').remove()");
            }
          }
        }
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await click('button[aria-label="Actions pour la PR !42"]');
      expect(await evaluate('getComputedStyle(document.querySelector(".row-actions-panel:not([hidden]) .row-actions-slot button")).transitionDuration')).toBe('0s');
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      expect(await evaluate('document.querySelector(".row-actions-panel:not([hidden])") === null')).toBe(true);
      await send('Emulation.setEmulatedMedia', { features: [] });
      await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
        // Aux bords supérieur et inférieur, une ou deux actions restent dans le viewport.
        for (const edge of ['top', 'bottom']) {
        for (const count of [1, 2]) {
        await evaluate(`(() => {
          const buttons = ['Ajouter une sous-tâche', 'Note'].slice(0, ${count}).map(text => Object.assign(document.createElement('button'), { textContent: text }));
          const owner = fixture.renderRowActions('bord local', buttons);
          owner.id = 'edge-fixture';
          Object.assign(owner.style, { position: 'fixed', right: '2px', ${edge}: '2px', zIndex: '5' });
          document.getElementById('app').appendChild(owner);
        })()`);
        for (const theme of ['dark', 'light']) {
        await evaluate(`document.getElementById('app').dataset.theme = ${JSON.stringify(theme)}`);
        await evaluate(`(() => { const t = document.querySelector('button[aria-label="Actions pour bord local"]'); if (t.getAttribute('aria-expanded') !== 'true') t.click(); })()`);
        expect(await evaluate(`(() => {
          const p = document.querySelector('.row-actions-panel:not([hidden])');
          const r = p.getBoundingClientRect();
          return r.left >= 8 && r.top >= 8 && r.right <= innerWidth - 8 && r.bottom <= innerHeight - 8;
        })()`)).toBe(true);
        if (process.env.DRAGON_ACTIONS_SHOTS) {
          const image = await send('Page.captureScreenshot', { format: 'png' }) as { data: string };
          writeFileSync(join(process.env.DRAGON_ACTIONS_SHOTS, `actions-edge-390-${edge}-${count}-${theme}.png`), Buffer.from(image.data, 'base64'));
        }
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        }
        await evaluate("document.getElementById('edge-fixture').remove()");
        }
        }

        // Une fenêtre très basse déclenche le repli défilant, qui reste navigable au clavier.
        await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 100, deviceScaleFactor: 1, mobile: false });
        await evaluate(`(() => {
          const buttons = ['Une commande très longue', 'Une autre commande très longue', 'Encore une commande très longue'].map(text => Object.assign(document.createElement('button'), { textContent: text }));
          buttons.push(fixture.renderNoteButton('pullrequest', {id: 44, title: 'PR compacte'}));
          const owner = fixture.renderRowActions('espace réduit', buttons);
          fixture.noteIndicators.at(-1).update(2);
          owner.id = 'compact-fixture';
          Object.assign(owner.style, { position: 'fixed', right: '2px', bottom: '2px', zIndex: '5' });
          document.getElementById('app').appendChild(owner);
        })()`);
        await click('#compact-fixture .row-actions-trigger');
        await send('Input.dispatchKeyEvent', {type:'keyDown',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});
        expect(await evaluate(`(() => {
          const t = document.querySelector('#compact-fixture button'), p = document.getElementById(t.getAttribute('aria-controls'));
          return { compact: p.classList.contains('is-compact'), scroll: p.scrollHeight > p.clientHeight, focus: p.contains(document.activeElement) };
        })()`)).toEqual({ compact: true, scroll: true, focus: true });
        expect(await evaluate(`(() => {
          const t = document.querySelector('#compact-fixture button'), p = document.getElementById(t.getAttribute('aria-controls'));
          const b = p.querySelector('.note-button .note-badge');
          return { centerHidden: getComputedStyle(t.querySelector('.note-badge')).display === 'none',
            badge: b.textContent, visible: getComputedStyle(b).display !== 'none',
            position: getComputedStyle(b).position, label: b.parentElement.getAttribute('aria-label') };
        })()`)).toEqual({ centerHidden: true, badge: '2', visible: true, position: 'static', label: 'Notes pour PR compacte · 2 notes' });
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
        expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Notes pour PR compacte · 2 notes');
        await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Actions pour espace réduit');
        await evaluate("document.getElementById('compact-fixture').remove()");
        await send('Emulation.setDeviceMetricsOverride', {width:390,height:800,deviceScaleFactor:1,mobile:false});
        for (const count of [2, 9]) {
          await evaluate(`(() => {
            const buttons=Array.from({length:${count}},(_,i)=>Object.assign(document.createElement('button'),{textContent:${count}===2 ? 'Commande avec un libellé exceptionnellement long à conserver intégralement, sans déborder ni masquer son nom complet dans le menu' : 'Commande '+(i+1)}));
            const owner=fixture.renderRowActions('repli local',buttons);
            owner.id='long-fixture';
            Object.assign(owner.style,{position:'fixed',left:'45%',top:'45%',zIndex:'5'});
            document.getElementById('app').appendChild(owner);
            owner.querySelector('button').click();
          })()`);
          expect(await evaluate(`(() => {const t=document.querySelector('#long-fixture button'),p=document.getElementById(t.getAttribute('aria-controls'));return p.classList.contains('is-compact') && p.scrollWidth<=p.clientWidth && p.contains(document.activeElement)})()`)).toBe(true);
          await send('Input.dispatchKeyEvent', {type:'keyDown',key:'End',code:'End',windowsVirtualKeyCode:35});
          expect(await evaluate('document.activeElement.getAttribute("role")')).toBe('menuitem');
          await send('Input.dispatchKeyEvent', {type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
          await evaluate("document.getElementById('long-fixture').remove()");
        }

      // Parcours réel de la liste des tâches, avec uniquement des réponses locales.
      const key = async (name: string, code: number) => {
        const keyCode = name === ' ' ? 'Space' : name;
        await send('Input.dispatchKeyEvent', { type:'keyDown', key:name, code:keyCode, windowsVirtualKeyCode:code,
          ...(name === 'Enter' ? {text:'\r'} : name === ' ' ? {text:' '} : {}) });
        await send('Input.dispatchKeyEvent', { type:'keyUp', key:name, code:keyCode, windowsVirtualKeyCode:code });
      };
      const shot = async (name: string) => {
        if (!process.env.DRAGON_ACTIONS_SHOTS) return;
        const image = await send('Page.captureScreenshot', { format:'png' }) as {data:string};
        writeFileSync(join(process.env.DRAGON_ACTIONS_SHOTS, name), Buffer.from(image.data, 'base64'));
      };
      for (const width of [1325, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height:800, deviceScaleFactor:1, mobile:false });
        for (const theme of ['dark', 'light']) {
          await point(1, 1);
          await evaluate(`(() => {
            document.getElementById('app').dataset.theme = ${JSON.stringify(theme)};
            fixture.state.azureLoadedAt = (fixture.state.azureLoadedAt || Date.now()) + 1;
            fixture.state.azure = {accountKey:'fixture-locale',contextParents:[],pullRequests:[],errors:[],
              workItems:[{id:501,title:'Tâche locale avec dépôt',type:'Task',state:'Active',project:'Projet local',
                url:'https://fstq.visualstudio.com/Code/_workitems/edit/501',changedDate:'2026-12-10T00:00:00Z'}]};
            repoFixture.calls = [];
            fixture.renderOverview({focus:'workitems',refresh:false});
          })()`);
          await viWait(() => evaluate('document.querySelector(".repository-links")?.textContent.includes("Détecté automatiquement · Copilot")'));
          expect(await evaluate(`(() => {
            const cell=document.querySelector('.repository-links'), a=cell.querySelector('a');
            return {status:cell.textContent.includes('Détecté automatiquement · Copilot'),href:a?.getAttribute('href'),
              buttons:cell.querySelectorAll('button').length};
          })()`)).toEqual({status:true,href:'https://fstq.visualstudio.com/Code/_git/alpha',buttons:0});
          const taskTrigger = 'button[aria-label="Actions pour #501"]';
          await evaluate(`document.querySelector('.repository-links').scrollIntoView({block:'center',inline:'center',behavior:'instant'})`);
          await shot(`repository-${width}-${theme}-row.png`);
          await click(taskTrigger);
          expect(await evaluate(`(() => {
            const p=document.querySelector('.row-actions-panel:not([hidden])');
            return [...p.querySelectorAll('[role=menuitem]')].map(b=>({label:b.getAttribute('data-action-label')||b.getAttribute('aria-label'),disabled:b.disabled}));
          })()`)).toEqual([
            {label:'Créer une sous-tâche pour #501',disabled:false},
            {label:'Notes pour Tâche locale avec dépôt · 0 notes',disabled:false},
            {label:'Configurer le dépôt',disabled:false},
            {label:'Annuler la validation',disabled:true},
          ]);
          expect(await evaluate(`(() => {
            const p=document.querySelector('.row-actions-panel:not([hidden])'),r=p.getBoundingClientRect();
            return {wheel:r.width,hub:p.querySelector('.row-actions-trigger').getBoundingClientRect().width,
              icons:[...p.querySelectorAll('.row-actions-slot svg')].map(s=>s.getBoundingClientRect().width)};
          })()`)).toEqual({wheel:156,hub:72,icons:[24,24,24,24]});
          const wheel = await evaluate<{x:number;y:number}>(`(() => {const r=document.querySelector('.row-actions-panel:not([hidden])').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
          const configPoint = await sectorPoint(2);
          for (let step=1;step<=12;step++) await point(wheel.x+(configPoint.x-wheel.x)*step/12,wheel.y+(configPoint.y-wheel.y)*step/12);
          await new Promise((resolve) => setTimeout(resolve,350));
          expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent')).toBe('Configurer le dépôt');
          await point(wheel.x,wheel.y);
          expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent')).toBe('Actions');
          await shot(`repository-${width}-${theme}-menu.png`);
          await point(1,1);
          await evaluate(`document.querySelector(${JSON.stringify(taskTrigger)}).focus()`);
          await key('End',35);
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Configurer le dépôt');
          await key('ArrowRight',39);
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Créer une sous-tâche pour #501');
          await key('End',35);
          await key('Enter',13);
          await viWait(() => evaluate('!!document.querySelector("dialog[open][aria-labelledby^=repository-settings]")'));
          expect(await evaluate('document.activeElement.matches("dialog[open] input[type=checkbox]")')).toBe(true);
          expect(await evaluate('document.querySelector("dialog[open] input[type=checkbox]").checked')).toBe(true);
          expect(await evaluate(`(() => {
            const d=document.querySelector('dialog[open]'), r=d.getBoundingClientRect();
            return r.left>=0 && r.right<=innerWidth && d.scrollWidth<=d.clientWidth &&
              [...d.querySelectorAll('.row button')].every(b=>b.scrollWidth<=b.clientWidth && b.scrollHeight<=b.clientHeight);
          })()`)).toBe(true);
          await key('Tab',9);
          expect(await evaluate('document.activeElement.textContent')).toBe('Enregistrer la sélection');
          await shot(`repository-${width}-${theme}-dialog.png`);
          await evaluate('repoFixture.fail = true; repoFixture.hold = true');
          await click('dialog[open] .primary');
          await viWait(() => evaluate('typeof repoFixture.release === "function"'));
          expect(await evaluate('[...document.querySelectorAll("dialog[open] input, dialog[open] button")].every(e=>e.disabled)')).toBe(true);
          expect(await evaluate('document.querySelector("dialog[open]").contains(document.activeElement)')).toBe(true);
          await evaluate('repoFixture.hold = false; repoFixture.release(); delete repoFixture.release');
          await viWait(() => evaluate('document.querySelector("dialog[open] [role=alert]").textContent.includes("Enregistrement indisponible")'));
          expect(await evaluate('document.querySelector("dialog[open] input[type=checkbox]").checked')).toBe(true);
          expect(await evaluate('document.activeElement.closest("dialog[open]") !== null')).toBe(true);
          await shot(`repository-${width}-${theme}-error.png`);
          await evaluate(`Array.from(document.querySelectorAll('dialog[open] button')).find(b=>b.textContent==='Aucun de ces dépôts').focus()`);
          await key('Enter',13);
          await viWait(() => evaluate('!document.querySelector("dialog[open][aria-labelledby^=repository-settings]")'));
          expect(await evaluate('repoFixture.calls')).toEqual([['alpha'],[]]);
          await viWait(() => evaluate(`document.activeElement === document.querySelector(${JSON.stringify(taskTrigger)})`));
          expect(await evaluate('document.querySelector(".repository-links").textContent')).toContain('Aucun dépôt (validé par toi)');
          await click(taskTrigger);
          await key('End',35);
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Annuler la validation');
          await key('ArrowLeft',37);
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Configurer le dépôt');
          await key('Enter',13);
          await viWait(() => evaluate('!!document.querySelector("dialog[open][aria-labelledby^=repository-settings]")'));
          expect(await evaluate('document.activeElement.checked')).toBe(false);
          await key(' ',32);
          await click('dialog[open] .primary');
          await viWait(() => evaluate('!document.querySelector("dialog[open][aria-labelledby^=repository-settings]")'));
          await viWait(() => evaluate(`document.activeElement === document.querySelector(${JSON.stringify(taskTrigger)})`));
          expect(await evaluate('repoFixture.calls')).toEqual([['alpha'],[],['alpha']]);
          expect(await evaluate('document.querySelector(".repository-links").textContent')).toContain('Validé par toi');
          await click(taskTrigger);
          await key('End',35);
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Annuler la validation');
          await key('Enter',13);
          await viWait(() => evaluate('document.querySelector(".repository-links").textContent.includes("Détecté automatiquement · Copilot")'));
          expect(await evaluate('repoFixture.calls')).toEqual([['alpha'],[],['alpha'],null]);
        }
      }
    } finally {
      socket?.close();
      browser.kill();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 180000);
});

async function viWait(predicate: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Délai de démarrage du navigateur dépassé');
}
