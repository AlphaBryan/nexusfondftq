import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { describe, expect, it } from 'vitest';
import { FEATURES } from './feature-flags.js';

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
      .replace(/\r?\ninit\(\);\s*$/, '\nwindow.fixture = { state, openCalendarForm, openPullRequestCompletion, renderOverview, renderRowActions, renderNoteButton, renderSubtaskCreator, renderDeploymentControl, renderMissionTile, resetStatistics, applyStatistics, renderStatistics, applyFeatureMotion, setHistory(data) { pullRequestHistory = {data, error:null, loadedAt:Date.now(), request:null, week:0}; }, get noteIndicators() { return noteIndicators; } };');
    const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="app"></div><div id="toast-region"></div><script>
      window.repoFixture = {
        repository: {id:'alpha',name:'depot-fictif',project:'Projet local',url:'https://fstq.visualstudio.com/Code/_git/alpha'},
        calls: [], fail: false,
        association(confirmed = false, ids = ['alpha']) {
          const match = {repository:this.repository,source:confirmed?'user':'copilot',reason:'Correspondance locale.'};
          return {reason:'Correspondance locale.',accepted:!confirmed,confirmed,matches:ids.length?[match]:[],suggestions:[match]};
        },
        data(item) { return {status:'completed',total:1,processed:1,copilotCalls:1,cacheHits:0,warnings:[],azureConnectionRevision:null,autoRepositoryDetection:true,items:{501:item}}; },
      };
      window.featureFixture = { enabled: false, calls: [] };
      window.calendarFixture = { calls: [] };
      window.linkedFixture = { fail: false, calls: 0 };
      window.deploymentFixture = { job: null, calls: [] };
      window.completionFixture = { prepareCalls: 0 };
      window.fetch = async (url, options = {}) => {
        let data;
        if (String(url).endsWith('/api/azure/pull-requests/91/prepare') && options.method === 'POST') {
          completionFixture.prepareCalls++;
          data = {azureConnectionRevision:'fixture-revision',pullRequest:{
            id:91,title:'Fusion d’essai visuelle',sourceRefName:'refs/heads/feature/'+'é'.repeat(80),
            targetRefName:'refs/heads/main',sourceCommit:'a'.repeat(40)
          }};
        } else if (String(url) === '/api/calendar/locale' && options.method === 'PUT') {
          calendarFixture.calls.push(JSON.parse(options.body));
          data = {};
        } else if (String(url) === '/api/features') {
          featureFixture.calls.push(options.method || 'GET');
          if (options.method === 'PUT') {
            const body = JSON.parse(options.body);
            if (typeof body.autoRepositoryDetection === 'boolean') featureFixture.enabled = body.autoRepositoryDetection;
            if (typeof body.autoRecentDeployment === 'boolean') featureFixture.autoRecentDeployment = body.autoRecentDeployment;
            if (body.autoDeploymentEnvironment) featureFixture.environment = body.autoDeploymentEnvironment;
          }
          const features = ${JSON.stringify([...FEATURES])};
          if (!features.some(f => f.id === 'autoRecentDeployment')) features.push({id:'autoRecentDeployment',name:'Vérification automatique des MR récentes',description:'Vérifie les PR récentes.',default:false});
          features.sort((a,b) => (a.id === 'autoRepositoryDetection' ? -1 : b.id === 'autoRepositoryDetection' ? 1 : 0));
          data = {azureConnectionRevision:'fixture-revision',autoDeploymentEnvironment:featureFixture.environment || null,features:(featureFixture.single ? features.slice(0,1) : features).map(f => ({
            ...f, enabled:f.id === 'autoRepositoryDetection' ? featureFixture.enabled : f.id === 'autoRecentDeployment' ? !!featureFixture.autoRecentDeployment : f.default,
          }))};
        } else if (String(url).includes('/workitems/501/pullrequests?')) {
          linkedFixture.calls++;
          if (linkedFixture.fail) { linkedFixture.fail = false; return new Response(JSON.stringify({error:'Accès refusé'}),{status:403,headers:{'Content-Type':'application/json'}}); }
          data = {azureConnectionRevision:null,pullRequests:Array.from({length:18},(_,i)=>({id:i+1,title:'Titre très long '.repeat(15),project:'Projet local',repository:'Dépôt local',status:i%2?'abandoned':'completed',url:'https://fstq.visualstudio.com/Code/_git/repo/pullrequest/'+(i+1)}))};
        } else if (String(url).endsWith('/confirmation')) {
          const ids = JSON.parse(options.body).repositoryIds;
          repoFixture.calls.push(ids);
          if (repoFixture.hold) await new Promise(resolve => { repoFixture.release = resolve; });
          if (repoFixture.fail) { repoFixture.fail = false; return new Response(JSON.stringify({error:'Enregistrement indisponible'}),{status:409,headers:{'Content-Type':'application/json'}}); }
          data = repoFixture.data(repoFixture.association(ids !== null, ids || ['alpha']));
        } else if (String(url).includes('/repositories')) data = repoFixture.data(repoFixture.association());
        else if (String(url).includes('/copilot/pullrequests/10/deploiement')) {
          if (options.method === 'POST') {
            const body = JSON.parse(options.body);
            deploymentFixture.calls.push({url,body});
            if (String(url).endsWith('/permission')) {
              const {permission, ...job} = deploymentFixture.job;
              deploymentFixture.job = job;
            } else {
              deploymentFixture.job = {id:'deployment-job',status:'running',environment:body.environment,output:'',html:'',log:[]};
            }
          }
          data = {job:deploymentFixture.job};
        } else if (String(url).includes('/copilot/deployments?')) {
          const ids = new URL(url, location.origin).searchParams.get('ids').split(',');
          data = {azureConnectionRevision:fixture.state.azureConnectionRevision,deployments:Object.fromEntries(ids.map(id=>[id,null]))};
        }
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
      '/switch.js': [readFileSync(join(root, 'public/switch.js')), 'text/javascript'],
      '/assets/fonts/ibm-plex-sans-latin.woff2': [readFileSync(join(root, 'public/assets/fonts/ibm-plex-sans-latin.woff2')), 'font/woff2'],
      '/assets/fonts/ibm-plex-mono-700-latin.woff2': [readFileSync(join(root, 'public/assets/fonts/ibm-plex-mono-700-latin.woff2')), 'font/woff2'],
    };
    for (const name of ['element.js', 'engine.js', 'sprites.js', 'battle.js']) {
      files[`/knight-dragon/${name}`] = [readFileSync(join(root, 'public/knight-dragon', name)), 'text/javascript'];
    }
    for (const name of ['knight.png', 'dragon.png', 'fx-fire.png', 'fx-slash.png', 'fx-impact.png', 'fx-dust.png', 'fx-ember.png']) {
      files[`/knight-dragon/assets/${name}`] = [readFileSync(join(root, 'public/knight-dragon/assets', name)), 'image/png'];
    }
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
      // Messages signalés, reproduits avec des données locales : aucune lecture Azure.
      const copyBefore = [
        'Approbation requise : développeur principal',
        '« Marie » doit approuver',
        '2 approbations requises',
        'Approbation requise : intégrateur applicatif et développeur principal',
      ];
      const copyAfter = [
        '1 développeur principal doit approuver',
        '« Marie » doit approuver',
        '2 réviseurs doivent approuver',
        '1 développeur principal et 1 intégrateur applicatif doivent approuver',
      ];
      await evaluate('window.copyPreviousMotion=document.documentElement.getAttribute("data-motion");document.documentElement.dataset.motion="off"');
      for (const width of [1325,390]) {
        await send('Emulation.setDeviceMetricsOverride', {width,height:844,deviceScaleFactor:1,mobile:false});
        for (const theme of ['dark','light']) {
          await evaluate(`(() => {
            document.querySelector('#app').dataset.theme=${JSON.stringify(theme)};
            const base={title:'Exemple local',project:'Projet local',repository:'Dépôt local',url:'#local',
              createdByMe:true,commentCount:0,approvalCount:0,mergeStatus:'succeeded',isDraft:false,policyStatus:'blocked',
              checksAvailable:true,checks:[],pipelinesAvailable:true,pipelines:[],
              unresolvedThreadsAvailable:true,unresolvedThreadCount:0};
            const policy={minimumApproverCount:1,requiredReviewerIds:['group']};
            const group={id:'group',displayName:'[fstq]\\\\Développeurs principaux',isContainer:true,vote:0};
            const blocker=[{kind:'requiredReviewers',status:'blocked'}];
            const withVotes={approvalCount:2,reviewerVotes:{approved:1,suggestions:1,waitingForAuthor:0,rejected:0,noVote:2}};
            fixture.state.setupNoticeDismissed=true;
            fixture.state.azure={workItems:[],errors:[],pullRequests:[
              {...base,...withVotes,id:36475,title:'Message fourni pour PR 36475',policyBlockers:blocker,requiredReviewerPolicies:[policy],
                requiredReviewers:[group]},
              {...base,id:90001,title:'Exemple simulé — personne',policyBlockers:blocker,requiredReviewerPolicies:[policy],
                requiredReviewers:[{id:'group',displayName:'Marie',isContainer:false,vote:0}]},
              {...base,id:90002,title:'Exemple simulé — approbations',approvalCount:1,requiredApprovals:3,
                policyBlockers:[{kind:'approvals',status:'blocked'}]},
              {...base,...withVotes,id:90003,title:'Exemple simulé — deux rôles',policyBlockers:blocker,
                requiredReviewerPolicies:[policy,{minimumApproverCount:1,requiredReviewerIds:['other']}],
                requiredReviewers:[group,{...group,id:'other',displayName:'[fstq]\\\\Intégrateur applicatif'}]}
            ]};
            fixture.renderOverview({refresh:false});
            window.copyStatuses=[...document.querySelectorAll('.pr-active .pr-review-row')]
              .map(row=>row.querySelector('.pr-status-text'));
            window.copyAfterMarkup=copyStatuses.map(status=>status.innerHTML);
            window.copyTitles=copyStatuses.map(status=>status.title);
            const label=document.createElement('p');label.className='sub';label.id='copy-comparison-caption';
            label.textContent='Après — exemples locaux; PR 36475 selon le message fourni, autres PR simulées.';
            document.querySelector('.main').prepend(label);
          })()`);
          expect(await evaluate('copyStatuses.map(status=>status.textContent)')).toEqual(copyAfter);
          expect(await evaluate('copyStatuses.every(status=>status.getAttribute("aria-label")===status.title && status.tabIndex===0)')).toBe(true);
          expect(await evaluate('copyStatuses.every(status=>status.title.startsWith(status.textContent))')).toBe(true);
          await send('Input.dispatchKeyEvent', {type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
          await send('Input.dispatchKeyEvent', {type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
          await evaluate('copyStatuses[0].focus()');
          expect(await evaluate('getComputedStyle(document.activeElement).outlineStyle')).toBe('solid');
          expect(await evaluate('document.documentElement.scrollWidth<=innerWidth')).toBe(true);
          await evaluate('document.activeElement.blur();window.scrollTo(0,0)');
          await send('Input.dispatchMouseEvent', {type:'mouseMoved',x:1,y:1});
          for (const stage of ['before','after']) {
            await evaluate(`(() => {
              const before=${stage === 'before'};
              copyStatuses.forEach((status,index)=>{
                if(before) status.textContent=${JSON.stringify(copyBefore)}[index];
                else status.innerHTML=copyAfterMarkup[index];
                const text=before ? ${JSON.stringify(copyBefore)}[index] : copyTitles[index];
                status.title=text;status.setAttribute('aria-label',text);
              });
              document.querySelector('#copy-comparison-caption').textContent=before
                ? 'Avant — textes antérieurs reconstitués sur des exemples locaux.'
                : 'Après — exemples locaux; PR 36475 selon le message fourni, autres PR simulées.';
            })()`);
            expect(await evaluate('copyStatuses.map(status=>status.textContent)')).toEqual(stage === 'before' ? copyBefore : copyAfter);
            if (process.env.DRAGON_PR_COPY_SHOTS) {
              const metrics=await send('Page.getLayoutMetrics') as {cssContentSize:{height:number}};
              const image=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,
                clip:{x:0,y:0,width,height:Math.ceil(metrics.cssContentSize.height),scale:1}}) as {data:string};
              writeFileSync(join(process.env.DRAGON_PR_COPY_SHOTS,`pr-missing-${stage}-${width}-${theme}.png`),Buffer.from(image.data,'base64'));
            }
          }
        }
      }
      await evaluate(`(() => {
        if(copyPreviousMotion===null) document.documentElement.removeAttribute('data-motion');
        else document.documentElement.setAttribute('data-motion',copyPreviousMotion);
      })()`);
      // Même tuile et même grille que Stats, avec données locales et sans connexion Azure.
      for (const width of [1920, 1325, 1000, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await evaluate(`(() => {
            const app = document.querySelector('#app');
            app.dataset.theme = ${JSON.stringify(theme)};
            app.innerHTML = '<div class="shell"><aside class="rail"></aside><main class="main"><div class="stats-page"><div class="tiles stats-tiles"></div></div></main></div>';
            const grid = app.querySelector('.stats-tiles');
            grid.appendChild(fixture.renderMissionTile(33));
            for (let i = 0; i < 4; i++) { const tile = document.createElement('div'); tile.className = 'tile'; tile.textContent = 'Autre indicateur'; grid.appendChild(tile); }
          })()`);
          await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
          await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
          const state = await evaluate<{ focused: boolean; visible: boolean; inside: boolean; outline: string; text: string }>(`(() => {
            const tile = document.querySelector('.stats-mission-tile'), tip = document.querySelector('#stats-mission-tip');
            const r = tip.getBoundingClientRect();
            return { focused: document.activeElement === tile, visible: !tip.hidden && getComputedStyle(tip).display !== 'none',
              inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
              outline: getComputedStyle(tile).outlineStyle, text: tip.textContent };
          })()`);
          expect(state).toMatchObject({ focused: true, visible: true, inside: true, outline: 'solid' });
          expect(state.text).toContain('qui ne sont plus dans ta cour');
          await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
          expect(await evaluate('document.querySelector("#stats-mission-tip").hidden')).toBe(true);
          await evaluate('document.activeElement.blur()');
          const box = await evaluate<{ x: number; y: number }>(`(() => { const r = document.querySelector('.stats-mission-tile').getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2}; })()`);
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...box });
          expect(await evaluate('document.querySelector("#stats-mission-tip").hidden')).toBe(false);
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
        }
      }
      await send('Emulation.clearDeviceMetricsOverride');
      await evaluate("document.querySelector('#app').dataset.theme = 'dark'");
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
      const initialMenu = await evaluate<{ width: number; height: number; fits: boolean }>(`(() => {
        const t=document.querySelector(${JSON.stringify(trigger)}), p=document.getElementById(t.getAttribute('aria-controls')), r=p.getBoundingClientRect();
        return {width:r.width,height:r.height,fits:r.left>=8&&r.top>=8&&r.right<=innerWidth-8&&r.bottom<=innerHeight-8};
      })()`);
      expect(initialMenu.fits).toBe(true);
      expect(initialMenu.width).toBeLessThanOrEqual(360);
      expect(initialMenu.height).toBeGreaterThan(0);
      const initialCompact = await evaluate(`document.getElementById(document.querySelector(${JSON.stringify(trigger)}).getAttribute('aria-controls')).classList.contains('is-compact')`);
      if (initialCompact) await click('.row-actions-panel:not([hidden]) .note-button');
      else {
        const target = await evaluate<{ x: number; y: number }>(`(() => {
          const p=document.querySelector('.row-actions-panel:not([hidden])'), buttons=[...p.querySelectorAll('.row-actions-slot')];
          const index=buttons.findIndex(slot=>slot.querySelector('.note-button')), a=(-90+index*360/buttons.length)*Math.PI/180, r=p.getBoundingClientRect();
          return {x:r.left+r.width/2+r.width*.38*Math.cos(a),y:r.top+r.height/2+r.height*.38*Math.sin(a)};
        })()`);
        await point(target.x, target.y, true);
      }
      expect(await evaluate('!!document.querySelector(".notes-dialog[open]")')).toBe(true);
      expect(await evaluate('window.linkClicks')).toBe(0);
      await evaluate('document.querySelector(".notes-dialog").close()');
      await viWait(() => evaluate('document.activeElement.getAttribute("aria-label") === "Actions pour la PR !42"'));
      await click('.pr-title-link');
      expect(await evaluate('window.linkClicks')).toBe(1);
      await click('button[aria-label="Actions pour la PR !43"]');
      expect(await evaluate(`(() => {const t=document.querySelector('button[aria-label="Actions pour la PR !43"]');return document.getElementById(t.getAttribute('aria-controls')).querySelectorAll('[role=menuitem]').length})()`)).toBe(2);
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Actions pour la PR !43');

      // Les vrais créateurs d'action doivent produire deux pictogrammes distincts.
      for (const width of [1325, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await point(1, 1);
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
          await evaluate(`(() => {
            const host=document.createElement('div'); host.id='deployment-icons-fixture';
            Object.assign(host.style,{position:'fixed',left:'45%',top:'45%'});
            host.append(...fixture.renderDeploymentControl('pullrequests',{id:10,title:'PR locale'},true));
            document.getElementById('app').appendChild(host);
            host.querySelector('.row-actions-trigger').click();
          })()`);
          expect(await evaluate(`(() => {
            const panel=document.querySelector('.row-actions-panel:not([hidden])');
            const probe=document.createElement('span'); probe.style.color='var(--brand-orange)';
            panel.appendChild(probe);
            const matches=getComputedStyle(panel.querySelector('.deployment-icon svg')).color === getComputedStyle(probe).color;
            probe.remove(); return matches;
          })()`)).toBe(true);
          await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
          await evaluate("document.getElementById('deployment-icons-fixture').remove()");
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
        await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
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
            await evaluate(`(() => {
              const trigger = document.querySelector(${JSON.stringify(selector)});
              Object.assign(trigger.parentElement.style, { position:'fixed', right:'8px', bottom:'8px', left:'auto', top:'auto', zIndex:'1001' });
            })()`);
            await click(selector);
            const geometry = await evaluate<{ fits: boolean; labels: boolean; compact: boolean; count: number; width: number; height: number; bottomInset: number; viewportWidth: number }>(`(() => {
              const t = document.querySelector(${JSON.stringify(selector)});
              const p = document.getElementById(t.getAttribute('aria-controls'));
              const box = p.getBoundingClientRect();
              const slots = [...p.querySelectorAll('.row-actions-slot')];
              return {
                fits: box.left >= 8 && box.top >= 8 && box.right <= innerWidth - 8 && box.bottom <= innerHeight - 8,
                labels: t.scrollWidth <= t.clientWidth && t.scrollHeight <= t.clientHeight,
                compact: p.classList.contains('is-compact'),
                count: slots.length,
                width: box.width,
                height: box.height,
                bottomInset: innerHeight - box.bottom,
                viewportWidth: innerWidth
              };
            })()`);
            expect(geometry).toMatchObject({ fits: true, labels: true, compact: false, count: pr === 42 ? 3 : 2, bottomInset: 8 });
            expect(geometry.width).toBe(156);
            expect(geometry.height).toBe(156);
            expect(geometry.width).toBeLessThanOrEqual(Math.min(360, geometry.viewportWidth - 16) + 1);
            expect(await evaluate(`(() => {
              const t = document.querySelector(${JSON.stringify(selector)}), p = document.getElementById(t.getAttribute('aria-controls'));
              const b = p.querySelector('.note-button .note-badge'), icon = p.querySelector('.note-button svg');
              const r = b.getBoundingClientRect(), iconRect = icon.getBoundingClientRect();
              const button = p.querySelector('.note-button').getBoundingClientRect();
              const hub = t.getBoundingClientRect(), wheel = p.getBoundingClientRect();
              const badgeCenter = {x:r.left+r.width/2,y:r.top+r.height/2};
              const iconCenter = {x:iconRect.left+iconRect.width/2,y:iconRect.top+iconRect.height/2};
              const corners = [[r.left,r.top],[r.right,r.top],[r.left,r.bottom],[r.right,r.bottom]];
              const hubOverlap = !(r.right <= hub.left || r.left >= hub.right || r.bottom <= hub.top || r.top >= hub.bottom);
              return {
                count: b.textContent, visible: getComputedStyle(b).display !== 'none',
                accessible: p.querySelector('.note-button').getAttribute('aria-label'),
                separatedFromIcon: Math.hypot(badgeCenter.x-iconCenter.x,badgeCenter.y-iconCenter.y) >= (r.width+iconRect.width)/2,
                outsideHub: !hubOverlap,
                insideCircle: corners.every(([x,y])=>Math.hypot(x-wheel.left-wheel.width/2,y-wheel.top-wheel.height/2)<=wheel.width/2),
                insideButton: r.left >= button.left && r.right <= button.right && r.top >= button.top && r.bottom <= button.bottom
              };
            })()`)).toEqual({
              count: pr === 42 ? '2' : '1', visible: true,
              accessible: pr === 42 ? 'Notes pour PR locale · 2 notes' : 'Notes pour PR à réviser · 1 note',
              separatedFromIcon: true, outsideHub: true, insideCircle: true, insideButton: true,
            });
            expect(await evaluate(`(() => {
              const t = document.querySelector(${JSON.stringify(selector)});
              const p = document.getElementById(t.getAttribute('aria-controls'));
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
            await send('Input.dispatchKeyEvent', { type:'keyDown', key:'ArrowDown', code:'ArrowDown', windowsVirtualKeyCode:40 });
            expect(await evaluate(`(() => {
              const t=document.querySelector(${JSON.stringify(selector)}), p=document.getElementById(t.getAttribute('aria-controls'));
              return p.contains(document.activeElement) && document.activeElement.getAttribute('role')==='menuitem';
            })()`)).toBe(true);
            if (process.env.DRAGON_ACTIONS_SHOTS) {
              const image = await send('Page.captureScreenshot', { format: 'png' }) as { data: string };
              writeFileSync(join(process.env.DRAGON_ACTIONS_SHOTS, `actions-${width}-${theme}-${pr}.png`), Buffer.from(image.data, 'base64'));
            }
            const nearCorner = await evaluate<{ x: number; y: number }>(`(() => {
              const t = document.querySelector(${JSON.stringify(selector)});
              const r = document.getElementById(t.getAttribute('aria-controls')).getBoundingClientRect();
              return {x:r.left+5,y:r.top+5};
            })()`);
            await point(nearCorner.x, nearCorner.y);
            expect(await evaluate('window.linkClicks')).toBe(1);
            await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
            await evaluate(`(() => {
              const trigger=document.querySelector(${JSON.stringify(selector)});
              Object.assign(trigger.parentElement.style, {position:'',right:'',bottom:'',left:'',top:'',zIndex:''});
            })()`);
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
              await point(1, 1);
              await evaluate(`(() => {
                window.sectorHits = [];
                const labels = ['A', 'B', 'C'];
                const buttons = labels.slice(0, ${count}).map((text, i) => {
                  const b = document.createElement('button'); b.textContent = text;
                  b.addEventListener('click', () => window.sectorHits.push(i)); return b;
                });
                const owner = fixture.renderRowActions('fixture secteurs', buttons);
                owner.id = 'sector-fixture';
                Object.assign(owner.style, { position:'fixed', left:'45%', top:'45%', zIndex:'5' });
                document.getElementById('app').appendChild(owner);
              })()`);
              await evaluate(`document.querySelector('button[aria-label="Actions pour fixture secteurs"]').click()`);
              expect(await evaluate('window.sectorHits.length')).toBe(0);
              await send('Input.dispatchKeyEvent', { type:'keyDown', key:'End', code:'End', windowsVirtualKeyCode:35 });
              const radialState = await evaluate<{ centered: boolean; expanded: string | null; compact: boolean; label: string | null }>(`(() => {
                const trigger = document.querySelector('#sector-fixture .row-actions-trigger, .row-actions-trigger.is-centered');
                const panel = trigger && document.getElementById(trigger.getAttribute('aria-controls'));
                return {
                  centered: !!document.querySelector('.row-actions-trigger.is-centered'),
                  expanded: trigger?.getAttribute('aria-expanded') ?? null,
                  compact: !!panel?.classList.contains('is-compact'),
                  label: trigger?.querySelector('.row-actions-trigger-label')?.textContent ?? null
                };
              })()`);
              expect(radialState.centered).toBe(true);
              expect(radialState.label).toBe(['A', 'B', 'C'][count - 1]);
              await evaluate('document.querySelector(".row-actions-trigger.is-centered").focus()');
              expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent')).toBe('Actions');
              const center = await evaluate<{ x:number; y:number }>(`(() => {
                const r = document.querySelector('.row-actions-trigger.is-centered').getBoundingClientRect();
                return {x:r.left+r.width/2,y:r.top+r.height/2};
              })()`);
              await point(center.x, center.y, true);
              expect(await evaluate('window.sectorHits')).toEqual([]);
              expect(await evaluate('document.querySelector(".row-actions-panel:not([hidden])") === null')).toBe(true);
              await evaluate(`document.querySelector('button[aria-label="Actions pour fixture secteurs"]').click()`);
              await evaluate('document.querySelector(".row-actions-trigger.is-centered").focus()');
              expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent')).toBe('Actions');
              for (let i = 0; i < count; i++) {
                const p = await sectorPoint(i);
                await point(p.x, p.y);
                expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent'))
                  .toBe(['A', 'B', 'C'][i]);
                // Entrer au centre annule aussi le focus précédent, sans action.
                await point(center.x, center.y);
                expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent')).toBe('Actions');
                expect(await evaluate('document.querySelectorAll(".row-actions-panel:not([hidden]) [data-active=true]").length')).toBe(0);
                await point(p.x, p.y);
                const sectorTargeting = await evaluate<{ points: boolean; corners: boolean }>(`(() => {
                  const panel = document.querySelector('.row-actions-panel:not([hidden])'), r = panel.getBoundingClientRect();
                  const slot = panel.querySelectorAll('.row-actions-slot')[${i}];
                  const sweep = 360 / ${count}, start = -90 - sweep / 2 + ${i} * sweep;
                  const points = [2, sweep/2, sweep-2].every(offset => [r.width*.29, r.width*.46].every(radius => {
                    const a = (start+offset)*Math.PI/180;
                    return document.elementFromPoint(r.left+r.width/2+radius*Math.cos(a),r.top+r.height/2+radius*Math.sin(a))?.closest('[role=menuitem]') === slot.querySelector('button');
                  }));
                  const corners = [[2,2],[r.width-2,2],[2,r.height-2],[r.width-2,r.height-2]].every(([x,y]) =>
                    !document.elementFromPoint(r.left+x,r.top+y)?.closest('[role=menuitem]'));
                  return { points, corners };
                })()`);
                expect(sectorTargeting).toEqual({ points: true, corners: true });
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
                if (i + 1 < count) await evaluate(`document.querySelector('button[aria-label="Actions pour fixture secteurs"]').click()`);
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
        expect(await evaluate(`(() => {
          const button = document.createElement('button');
          button.textContent = 'Action';
          const owner = fixture.renderRowActions('mouvement réduit', [button]);
          owner.id = 'reduced-motion-fixture';
          document.getElementById('app').appendChild(owner);
          const duration = getComputedStyle(owner.querySelector('.row-actions-slot button')).transitionDuration;
          owner.remove();
          return duration;
        })()`)).toBe('0s');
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
            window.longMenuId=owner.querySelector('.row-actions-trigger').getAttribute('aria-controls');
            window.longMenuScrollBefore={x:scrollX,y:scrollY};
            document.getElementById('app').appendChild(owner);
          })()`);
          await click('#long-fixture .row-actions-trigger');
          await viWait(() => evaluate(`(() => {
            const p=document.getElementById(window.longMenuId);
            return !!p && !p.hidden && p.classList.contains('is-compact') && p.contains(document.activeElement);
          })()`));
          const longMenu = await evaluate<{ compact: boolean; widthFits: boolean; focused: boolean; visible: boolean; scrollStable: boolean }>(`(() => {
            const p=document.getElementById(window.longMenuId);
            return {
              compact:p.classList.contains('is-compact'),
              widthFits:p.scrollWidth<=p.clientWidth,
              focused:p.contains(document.activeElement),
              visible:!p.hidden,
              scrollStable:scrollX===window.longMenuScrollBefore.x && scrollY===window.longMenuScrollBefore.y
            };
          })()`);
          expect(longMenu).toEqual({ compact: true, widthFits: true, focused: true, visible: true, scrollStable: true });
          expect(await evaluate('document.activeElement.getAttribute("role")')).toBe('menuitem');
          await send('Input.dispatchKeyEvent', {type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Actions pour repli local');
          await send('Input.dispatchKeyEvent', {type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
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
      const featureGeometry = async () => evaluate<{
        columns: number; rows: number; equalWidths: boolean; equalHeights: boolean; contained: boolean;
      }>(`(() => {
        const cards=[...document.querySelectorAll('.feature-entry')], boxes=cards.map(c=>c.getBoundingClientRect());
        const contained=cards.every((card,i) => {
          const r=boxes[i], description=card.querySelector('.ui-switch-description');
          const range=document.createRange(); range.selectNodeContents(description);
          const text=range.getBoundingClientRect(), style=getComputedStyle(description);
          return card.scrollWidth<=card.clientWidth && card.scrollHeight<=card.clientHeight
            && description.scrollWidth<=description.clientWidth && description.scrollHeight<=description.clientHeight
            && style.textOverflow!=='ellipsis' && style.webkitLineClamp==='none'
            && text.left>=r.left-1 && text.right<=r.right+1 && text.bottom<=r.bottom+1
            && [...card.querySelectorAll('.ui-switch, .feature-configuration, .feature-configuration button')].every(child=>{
              const b=child.getBoundingClientRect();
              return b.left>=r.left-1 && b.right<=r.right+1 && b.bottom<=r.bottom+1;
            });
        });
        return {columns:new Set(boxes.map(r=>Math.round(r.left))).size, rows:new Set(boxes.map(r=>Math.round(r.top))).size,
          equalWidths:boxes.every(r=>Math.abs(r.width-boxes[0].width)<1),
          equalHeights:boxes.every(r=>Math.abs(r.height-boxes[0].height)<1), contained};
      })()`);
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
            {label:'PR liées',disabled:false},
            {label:'Configurer le dépôt',disabled:false},
          ]);
          expect(await evaluate(`(() => {
            const p=document.querySelector('.row-actions-panel:not([hidden])'),r=p.getBoundingClientRect();
            return {wheel:r.width,hub:p.querySelector('.row-actions-trigger').getBoundingClientRect().width,
              icons:[...p.querySelectorAll('.row-actions-slot svg')].map(s=>s.getBoundingClientRect().width)};
          })()`)).toEqual({wheel:156,hub:72,icons:[24,24,24,24]});
          // Mesurer les couleurs calculées et les fonds réellement composés du menu,
          // sur les trois surfaces de thème possibles derrière son panneau translucide.
          const iconColors = () => evaluate<Array<{color:string; expected:string; contrast:number}>>(`(() => {
            const panel=document.querySelector('.row-actions-panel:not([hidden])');
            const theme=getComputedStyle(document.querySelector('#app'));
            const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d');
            canvas.width=canvas.height=1;
            const pixel=(...layers) => {
              ctx.clearRect(0,0,1,1);
              for (const layer of layers) { ctx.fillStyle=layer; ctx.fillRect(0,0,1,1); }
              return [...ctx.getImageData(0,0,1,1).data].slice(0,3);
            };
            const luminance=rgb => rgb.map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
              .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
            const ratio=(a,b) => {const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
            return [...panel.querySelectorAll('.row-actions-slot button')].map((button,i)=>{
              const fg=pixel(getComputedStyle(button.querySelector('svg')).color);
              const expected=pixel(theme.getPropertyValue(['--blue','--amber','--green','--brand-orange'][i]).trim());
              const backgrounds=['--ground','--raised','--raised-2'].map(surface=>pixel(
                theme.getPropertyValue(surface).trim(),getComputedStyle(panel).backgroundColor,getComputedStyle(button).backgroundColor));
              return {color:fg.join(','),expected:expected.join(','),contrast:Math.min(...backgrounds.map(bg=>ratio(fg,bg)))};
            });
          })()`);
          const checkColors = (colors: Array<{color:string; expected:string; contrast:number}>) => {
            expect(new Set(colors.map(item => item.color)).size).toBe(4);
            for (const item of colors) {
              expect(item.color).toBe(item.expected);
              expect(item.contrast).toBeGreaterThanOrEqual(3);
            }
          };
          await point(1,1);
          await new Promise((resolve) => setTimeout(resolve,150));
          checkColors(await iconColors());
          for (let i=0; i<4; i++) {
            const target = await sectorPoint(i);
            await point(target.x,target.y);
            await new Promise((resolve) => setTimeout(resolve,150));
            expect(await evaluate(`document.querySelectorAll('.row-actions-slot button')[${i}].dataset.active`)).toBe('true');
            checkColors(await iconColors());
          }
          await point(1,1);
          await evaluate(`document.querySelector(${JSON.stringify(taskTrigger)}).focus()`);
          for (let i=0; i<4; i++) {
            await key(i === 0 ? 'Home' : 'ArrowRight',i === 0 ? 36 : 39);
            await new Promise((resolve) => setTimeout(resolve,150));
            expect(await evaluate(`document.activeElement === document.querySelectorAll('.row-actions-slot button')[${i}]`)).toBe(true);
            checkColors(await iconColors());
          }
          const wheel = await evaluate<{x:number;y:number}>(`(() => {const r=document.querySelector('.row-actions-panel:not([hidden])').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
          const configPoint = await sectorPoint(3);
          for (let step=1;step<=12;step++) await point(wheel.x+(configPoint.x-wheel.x)*step/12,wheel.y+(configPoint.y-wheel.y)*step/12);
          await new Promise((resolve) => setTimeout(resolve,350));
          expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent')).toBe('Configurer le dépôt');
          await point(wheel.x,wheel.y);
          expect(await evaluate('document.querySelector(".row-actions-trigger.is-centered .row-actions-trigger-label").textContent')).toBe('Actions');
          await shot(`repository-${width}-${theme}-menu.png`);
          await point(1,1);
          await evaluate(`document.querySelector(${JSON.stringify(taskTrigger)}).focus()`);
          await key('Home',36);
          await key('ArrowRight',39);
          await key('ArrowRight',39);
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('PR liées à l’élément #501');
          await evaluate('linkedFixture.fail = true');
          await key('Enter',13);
          await viWait(() => evaluate('document.querySelector(".linked-pr-dialog [role=alert]")?.textContent.includes("Accès refusé")'));
          await click('.linked-pr-dialog .linked-pr-content button');
          await viWait(() => evaluate('document.querySelectorAll(".linked-pr-list li").length === 18'));
          expect(await evaluate('document.activeElement.textContent')).toBe('Fermer');
          expect(await evaluate(`(() => {
            const d=document.querySelector('.linked-pr-dialog'), r=d.getBoundingClientRect();
            return r.left>=0 && r.right<=innerWidth && d.scrollWidth<=d.clientWidth &&
              d.querySelector('a').target==='_blank' && d.querySelector('a').rel.includes('noopener');
          })()`)).toBe(true);
          expect(await evaluate('getComputedStyle(document.querySelector(".linked-pr-dialog")).backgroundColor'))
            .toBe(theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(25, 42, 62)');
          if (process.env.DRAGON_LINKED_PR_SHOTS) {
            const image = await send('Page.captureScreenshot', { format:'png' }) as {data:string};
            writeFileSync(join(process.env.DRAGON_LINKED_PR_SHOTS, `linked-pr-${width}-${theme}.png`), Buffer.from(image.data, 'base64'));
          }
          await key('Tab',9);
          expect(await evaluate('document.querySelector(".linked-pr-dialog").contains(document.activeElement)')).toBe(true);
          await key('Escape',27);
          await viWait(() => evaluate('!document.querySelector(".linked-pr-dialog")'));
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Actions pour #501');
          await click(taskTrigger);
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
          expect(await evaluate(`[...document.querySelectorAll('dialog[open] button')].some(b=>b.textContent==='Annuler la validation')`)).toBe(false);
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
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Configurer le dépôt');
          await key('Enter',13);
          await viWait(() => evaluate('!!document.querySelector("dialog[open][aria-labelledby^=repository-settings]")'));
          expect(await evaluate('document.activeElement.checked')).toBe(false);
          expect(await evaluate(`[...document.querySelectorAll('dialog[open] button')].filter(b=>b.textContent==='Annuler la validation').length`)).toBe(1);
          await shot(`repository-${width}-${theme}-confirmed.png`);
          await key(' ',32);
          await click('dialog[open] .primary');
          await viWait(() => evaluate('!document.querySelector("dialog[open][aria-labelledby^=repository-settings]")'));
          await viWait(() => evaluate(`document.activeElement === document.querySelector(${JSON.stringify(taskTrigger)})`));
          expect(await evaluate('repoFixture.calls')).toEqual([['alpha'],[],['alpha']]);
          expect(await evaluate('document.querySelector(".repository-links").textContent')).toContain('Validé par toi');
          await click(taskTrigger);
          await key('End',35);
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Configurer le dépôt');
          await key('Enter',13);
          await viWait(() => evaluate('!!document.querySelector("dialog[open][aria-labelledby^=repository-settings]")'));
          await evaluate(`Array.from(document.querySelectorAll('dialog[open] button')).find(b=>b.textContent==='Annuler la validation').focus()`);
          await evaluate('repoFixture.fail = true; repoFixture.hold = true');
          await key('Enter',13);
          await viWait(() => evaluate('typeof repoFixture.release === "function"'));
          await key('Escape',27);
          expect(await evaluate('!!document.querySelector("dialog[open][aria-labelledby^=repository-settings]")')).toBe(true);
          expect(await evaluate('document.querySelector("dialog[open]").contains(document.activeElement)')).toBe(true);
          await evaluate('repoFixture.hold = false; repoFixture.release(); delete repoFixture.release');
          await viWait(() => evaluate('document.querySelector("dialog[open] [role=alert]").textContent.includes("Enregistrement indisponible")'));
          expect(await evaluate('document.activeElement.textContent')).toBe('Annuler la validation');
          await key('Enter',13);
          await viWait(() => evaluate('document.querySelector(".repository-links").textContent.includes("Détecté automatiquement · Copilot")'));
          await viWait(() => evaluate(`document.activeElement === document.querySelector(${JSON.stringify(taskTrigger)})`));
          expect(await evaluate('repoFixture.calls')).toEqual([['alpha'],[],['alpha'],null,null]);
        }
      }
      // Même navigation et mêmes bascules en rail complet et compact, sans backend.
      for (const width of [1325, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await evaluate(`(() => {
            document.getElementById('app').dataset.theme = ${JSON.stringify(theme)};
            fixture.state.azureConnectionRevision = ${JSON.stringify(`deployment-${width}-${theme}`)};
            fixture.state.azure = {accountKey:'deployment-fixture',workItems:[],contextParents:[],errors:[],pullRequests:[]};
            deploymentFixture.job = null; deploymentFixture.calls = [];
            const now = new Date();
            fixture.setHistory({startDate:now.toISOString(),endDate:now.toISOString(),errors:[],pullRequests:[
              {id:10,title:'PR terminée avec un titre long '.repeat(8),status:'completed',creationDate:now.toISOString(),
                project:'Projet',repository:'Dépôt',url:'#pr10'}
            ]});
            fixture.renderOverview({focus:'pullrequests',refresh:false});
          })()`);
          await evaluate('document.querySelector(\'button[aria-label="Actions pour la PR !10"]\').focus()');
          await key('Enter', 13);
          await evaluate('document.querySelector(".deployment-icon").click()');
          await viWait(() => evaluate('!!document.querySelector(".deployment-dialog[open]")'));
          await viWait(() => evaluate('!document.querySelector(".deployment-environment-form button").disabled'));
          expect(await evaluate('fixture.state.activeNav')).toBe('pullrequests');
          expect(await evaluate('document.querySelector(".pr-history") !== null')).toBe(true);
          expect(await evaluate(`(() => {
            const dialog=document.querySelector('.deployment-dialog'), r=dialog.getBoundingClientRect();
            return r.left>=0 && r.right<=innerWidth && dialog.scrollWidth<=dialog.clientWidth;
          })()`)).toBe(true);
          if (process.env.DRAGON_DEPLOYMENT_SHOTS) {
            const image = await send('Page.captureScreenshot', { format:'png' }) as {data:string};
            writeFileSync(join(process.env.DRAGON_DEPLOYMENT_SHOTS, `deployment-environment-${width}-${theme}.png`), Buffer.from(image.data, 'base64'));
          }
          await evaluate('document.querySelector("#deployment-environment").value = "TI MIG"');
          await click('.deployment-environment-form button');
          await viWait(() => evaluate('!document.querySelector(".deployment-dialog[open]") && deploymentFixture.calls.length === 1'));
          expect(await evaluate('fixture.state.activeNav')).toBe('pullrequests');
          expect(await evaluate('deploymentFixture.calls[0].body.environment')).toBe('TI MIG');
          await evaluate(`deploymentFixture.job.permission = {id:'permission-local',details:'Lecture du document local '.repeat(100),sessionScope:'read'}`);
          await viWait(() => evaluate('!!document.querySelector(".deployment-dialog[open] .implementation-question")'));
          expect(await evaluate('document.activeElement.textContent')).toBe('Autoriser une fois');
          expect(await evaluate(`(() => {
            const dialog=document.querySelector('.deployment-dialog'), r=dialog.getBoundingClientRect();
            const close=dialog.lastElementChild.getBoundingClientRect();
            return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight && dialog.scrollWidth<=dialog.clientWidth && close.bottom<=innerHeight;
          })()`)).toBe(true);
          if (process.env.DRAGON_DEPLOYMENT_SHOTS) {
            const image = await send('Page.captureScreenshot', { format:'png' }) as {data:string};
            writeFileSync(join(process.env.DRAGON_DEPLOYMENT_SHOTS, `deployment-permission-${width}-${theme}.png`), Buffer.from(image.data, 'base64'));
          }
          await key('Escape', 27);
          await viWait(() => evaluate('!document.querySelector(".deployment-dialog")'));
          expect(await evaluate('Math.abs(document.querySelector(".deployment-notification").getBoundingClientRect().right-(document.documentElement.clientWidth-16))<2')).toBe(true);
          await new Promise(resolve => setTimeout(resolve, 1150));
          expect(await evaluate('document.querySelector(".deployment-dialog") === null')).toBe(true);
          expect(await evaluate('deploymentFixture.calls.length')).toBe(1);
          await click('.deployment-notification button');
          await viWait(() => evaluate('!!document.querySelector(".deployment-dialog[open]")'));
          await evaluate(`document.querySelectorAll('.deployment-dialog button')[1].focus()`);
          expect(await evaluate('document.activeElement.textContent')).toBe('Autoriser cette lecture pour ce traitement');
          await key('Enter', 13);
          await viWait(() => evaluate('!document.querySelector(".deployment-dialog") && deploymentFixture.calls.length === 2'));
          expect(await evaluate('deploymentFixture.calls[1].body')).toEqual({id:'permission-local',allowed:true,remember:true});
          await evaluate(`deploymentFixture.job = {...deploymentFixture.job,status:'completed',deploymentVerdict:'unknown',html:'<p>Preuve indisponible : résultat à confirmer.</p>'}`);
          await viWait(() => evaluate('document.querySelector(".deployment-notification").textContent.includes("Vérification terminée.")'));
          await click('.deployment-notification button');
          await viWait(() => evaluate('!!document.querySelector(".deployment-dialog[open]")'));
          expect(await evaluate('document.querySelector(".deployment-dialog").textContent.includes("Preuve indisponible")')).toBe(true);
          expect(await evaluate('deploymentFixture.calls.length')).toBe(2);
          await key('Escape', 27);
          await viWait(() => evaluate('!document.querySelector(".deployment-dialog")'));
          await click('.deployment-notification .toast-close');
        }
      }
      for (const width of [1920, 1325, 1000, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await evaluate(`document.getElementById('app').setAttribute('data-theme', '${theme}')`);
          await evaluate(`document.querySelector('.nav-item[aria-label="IA Feature flags"]').focus()`);
          await key('Enter', 13);
          await viWait(() => evaluate('!!document.querySelector(".features-card [role=switch]")'));
          await evaluate('window.scrollTo(0, 0)');
          expect(await evaluate('document.querySelector("h1").textContent')).toBe('IA Feature flags');
          expect(await evaluate('document.querySelector(".features-card strong").textContent')).toBe('Détection automatique des dépôts');
          expect((await evaluate<string[]>(`[...document.querySelectorAll('.ui-switch strong')].map(el => el.textContent).sort()`)))
            .toEqual(FEATURES.filter(feature => feature.id !== 'animations').map((feature) => feature.name).sort());
          expect(await evaluate(`(() => {
            return !document.querySelector('[aria-label="Animations"]') && [...document.querySelectorAll('.ui-switch-control')].every(input => input.closest('.ui-switch'));
          })()`)).toBe(true);
          expect(await evaluate('document.querySelector(".nav-item[aria-current=page]").getAttribute("aria-label")')).toBe('IA Feature flags');
          expect(await evaluate(`(() => {
            const nav=document.querySelector('.nav-item[aria-label="IA Feature flags"]');
            return nav.querySelector('svg') !== null && getComputedStyle(nav.querySelector('.label')).display === ${JSON.stringify(width < 700 ? 'none' : 'block')};
          })()`)).toBe(true);
          expect(await evaluate(`(() => {
            const main=document.querySelector('main'), switches=[...main.querySelectorAll('[role=switch]')];
            return document.documentElement.scrollWidth <= innerWidth && switches.every(s => {
              const r=s.getBoundingClientRect();
              return r.width>=44 && r.left>=0 && r.right<=innerWidth && s.getAttribute('aria-label');
            });
          })()`)).toBe(true);
          expect(await evaluate(`(() => {
            const options=[...document.querySelectorAll('.ui-switch')];
            return options.length === ${FEATURES.filter(feature => feature.id !== 'animations').length} && options.every(option => {
              const label=option.querySelector('strong').getBoundingClientRect(), control=option.querySelector('input').getBoundingClientRect();
              return label.right <= control.left && Math.abs(label.top-control.top) < 8 && option.scrollWidth <= option.clientWidth;
            });
          })()`)).toBe(true);
          const featureSurface = await evaluate(`(() => {
            const cards=[...document.querySelectorAll('.feature-entry')];
            const first=cards[0].getBoundingClientRect(), main=document.querySelector('.features-list').getBoundingClientRect();
            if (Math.abs(first.left-main.left)>1 || (innerWidth===1920 && first.width<main.width*.45)) throw new Error('Grille de fonctionnalités comprimée');
            for (const card of cards) {
              const r=card.getBoundingClientRect();
              if (!card.matches('.card') || card.scrollWidth>card.clientWidth) throw new Error('Case absente ou débordante');
              for (const child of card.querySelectorAll('.ui-switch, .feature-configuration')) {
                const c=child.getBoundingClientRect();
                if (c.left<r.left || c.right>r.right || c.bottom>r.bottom) throw new Error('Contrôle hors de sa case');
              }
            }
            const s=getComputedStyle(cards[0]);
            return [s.backgroundColor,s.borderTop,s.borderRadius,s.padding];
          })()`);
          const before = await evaluate<boolean>('document.querySelector(".features-card [role=switch]").checked');
          await evaluate('document.querySelector(".features-card [role=switch]").focus()');
          await key(' ', 32);
          await viWait(() => evaluate('document.querySelector(".features-card [role=status]").textContent === "Enregistré."'));
          expect(await evaluate('document.activeElement.matches(".features-card [role=switch]")')).toBe(true);
          expect(await evaluate('document.activeElement.checked')).toBe(!before);
          expect(await evaluate('getComputedStyle(document.activeElement).outlineStyle')).not.toBe('none');
          await shot(`feature-flags-${width}-${theme}.png`);
          await evaluate(`document.querySelector('[aria-label="Vérification automatique des MR récentes"]').focus()`);
          await key(' ', 32);
          await viWait(() => evaluate('!!document.querySelector(".auto-deployment-dialog[open]")'));
          expect(await evaluate(`(() => {
            const d=document.querySelector('.auto-deployment-dialog'), r=d.getBoundingClientRect();
            return document.activeElement.id === 'auto-deployment-environment' && r.left >= 0 && r.right <= innerWidth
              && d.querySelector('select').value === '' && !document.querySelector('[aria-label="Vérification automatique des MR récentes"]').checked;
          })()`)).toBe(true);
          await shot(`feature-flags-dialog-${width}-${theme}.png`);
          await key('Escape', 27);
          await viWait(() => evaluate('!document.querySelector(".auto-deployment-dialog")'));
          expect(await evaluate('document.activeElement.getAttribute("aria-label")')).toBe('Vérification automatique des MR récentes');
          await key(' ', 32);
          await viWait(() => evaluate('!!document.querySelector(".auto-deployment-dialog[open]")'));
          await evaluate('document.querySelector("#auto-deployment-environment").value = "TI MIG"');
          await key('Tab', 9);
          await key('Tab', 9);
          expect(await evaluate('document.activeElement.textContent')).toBe('Confirmer');
          await key('Enter', 13);
          await viWait(() => evaluate('!document.querySelector(".auto-deployment-dialog") && document.querySelector(\'[aria-label="Vérification automatique des MR récentes"]\').checked'));
          expect(await evaluate(`(() => {
            const card=document.querySelector('[aria-label="Vérification automatique des MR récentes"]').closest('.feature-entry');
            const config=card.querySelector('.feature-configuration'), button=config.querySelector('button'), r=card.getBoundingClientRect(), b=button.getBoundingClientRect();
            return {environment:config.textContent.includes('Environnement choisi : TI MIG'),
              inside:b.left>=r.left && b.right<=r.right && b.bottom<=r.bottom, usable:b.width>=44 && b.height>=24};
          })()`)).toEqual({environment:true,inside:true,usable:true});
          const geometry = await featureGeometry();
          expect(geometry.contained).toBe(true);
          expect(geometry.equalWidths).toBe(true);
          if (geometry.columns > 1) expect(geometry.equalHeights).toBe(true);
          if (width === 390) expect(geometry.columns).toBe(1);
          if (width === 1920) {
            // Deux colonnes et quatre cartes : toutes les rangées gardent une hauteur commune.
            await evaluate('document.querySelector(".features-list").style.width = "1100px"');
            const twoRows = await featureGeometry();
            expect(twoRows).toEqual({columns:2,rows:2,equalWidths:true,equalHeights:true,contained:true});
            await evaluate('document.querySelector(".features-list").style.width = ""');
          }
          await shot(`feature-flags-configured-${width}-${theme}.png`);
          await key('Tab', 9);
          expect(await evaluate('document.activeElement.textContent')).toBe('Modifier l’environnement');
          await key('Enter', 13);
          await viWait(() => evaluate('!!document.querySelector(".auto-deployment-dialog[open]")'));
          expect(await evaluate('document.querySelector("#auto-deployment-environment").value')).toBe('TI MIG');
          await key('Escape', 27);
          await viWait(() => evaluate('!document.querySelector(".auto-deployment-dialog")'));
          await key(' ', 32);
          await viWait(() => evaluate(`(() => {
            const control=document.querySelector('[aria-label="Vérification automatique des MR récentes"]');
            return !control.checked && !control.disabled && document.querySelector('.features-card [role=status]').textContent === 'Enregistré.';
          })()`));
          // Une longue description reste entière ; seule une grille multicolonne étire ses pairs.
          const otherHeight = await evaluate<number>('document.querySelectorAll(".feature-entry")[0].getBoundingClientRect().height');
          await evaluate(`(() => {
            const description=[...document.querySelectorAll('.feature-entry')].find(c=>c.textContent.includes('Investigation automatique des bugs')).querySelector('.ui-switch-description');
            description.dataset.original=description.textContent;
            description.textContent=description.textContent.repeat(6)+'motSansEspace'.repeat(60);
          })()`);
          const longGeometry = await featureGeometry();
          expect(longGeometry.contained).toBe(true);
          if (longGeometry.columns > 1) expect(longGeometry.equalHeights).toBe(true);
          else expect(await evaluate('document.querySelectorAll(".feature-entry")[0].getBoundingClientRect().height')).toBe(otherHeight);
          await evaluate(`(() => {
            const description=document.querySelector('.ui-switch-description[data-original]');
            description.textContent=description.dataset.original; delete description.dataset.original;
          })()`);
          await evaluate('document.querySelector(\'.nav-item[aria-label="Connexions"]\').focus()');
          await key('Enter', 13);
          expect(await evaluate('document.querySelector(".features-card") === null')).toBe(true);
          expect(await evaluate('document.querySelector("h1").textContent')).toBe('Connexions');
          expect(await evaluate('document.querySelector(".nav-item[aria-current=page]").getAttribute("aria-label")')).toBe('Connexions');
          expect(await evaluate(`(() => {
            const s=getComputedStyle(document.querySelector('.connections-grid .card'));
            return [s.backgroundColor,s.borderTop,s.borderRadius,s.padding];
          })()`)).toEqual(featureSurface);
          await click('.nav-item[aria-label="IA Feature flags"]');
          await viWait(() => evaluate('!!document.querySelector(".features-card [role=switch]")'));
          expect(await evaluate('document.querySelector(".features-card [role=switch]").checked')).toBe(!before);
          await evaluate('featureFixture.single = true; document.querySelector(\'.nav-item[aria-label="IA Feature flags"]\').click()');
          await viWait(() => evaluate('document.querySelectorAll(".ui-switch").length === 1'));
          expect(await evaluate(`(() => {
            const option=document.querySelector('.ui-switch'), card=document.querySelector('.features-card');
            return card.getBoundingClientRect().width <= 840 && option.scrollWidth <= option.clientWidth;
          })()`)).toBe(true);
          await shot(`feature-flags-single-${width}-${theme}.png`);
          await evaluate('featureFixture.single = false; featureFixture.environment = null');
        }
      }
      expect(await evaluate<string[]>('featureFixture.calls')).toContain('PUT');
      for (const width of [1920, 1325, 1000, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await evaluate(`(() => {
            document.getElementById('app').dataset.theme = ${JSON.stringify(theme)};
            fixture.state.activeNav = 'pullrequests';
            fixture.state.azure = {workItems:[],contextParents:[],errors:[],pullRequests:[
              {id:42,title:'PR active locale',project:'Projet',repository:'Dépôt',url:'#active',commentCount:0}
            ]};
            const now = new Date(), monday = new Date(now);
            monday.setHours(0,0,0,0); monday.setDate(monday.getDate()-(monday.getDay()+6)%7);
            const previous = new Date(monday); previous.setDate(previous.getDate()-1);
            const start = new Date(monday); start.setDate(start.getDate()-21);
            fixture.setHistory({startDate:start.toISOString(),endDate:now.toISOString(),errors:[],pullRequests:[
              {id:10,title:'PR locale de cette semaine',status:'completed',creationDate:monday.toISOString(),project:'Projet',repository:'Dépôt',url:'#pr10'},
              {id:11,title:'PR locale du dimanche',status:'completed',creationDate:previous.toISOString(),project:'Projet',repository:'Dépôt',url:'#pr11'}
            ]});
            fixture.renderOverview({focus:'pullrequests',refresh:false});
          })()`);
          await evaluate("document.querySelector('.pr-history').scrollIntoView({block:'start'})");
          await shot(`pr-history-initial-${width}-${theme}.png`);
          const layout = await evaluate<{content:boolean;newer:boolean;older:boolean;region:number;pageWidth:number;viewport:number;buttons:Array<{width:number;left:number;right:number}>}>(`(() => {
            const section=document.querySelector('.pr-history'), buttons=section.querySelectorAll('nav button');
            const region=section.querySelector('[role=region]');
            return {content:section.textContent.includes('PR locale de cette semaine'), newer:buttons[0].disabled, older:buttons[1].disabled,
              region:region.tabIndex, pageWidth:document.documentElement.scrollWidth, viewport:innerWidth,
              buttons:[...buttons].map(b=>{const r=b.getBoundingClientRect();return {width:r.width,left:r.left,right:r.right};})};
          })()`);
          expect(layout).toMatchObject({content:true,newer:true,older:false,region:0,viewport:width});
          expect(layout.pageWidth).toBeLessThanOrEqual(width);
          for (const button of layout.buttons) {
            expect(button.width).toBeGreaterThanOrEqual(44);
            expect(button.left).toBeGreaterThanOrEqual(0);
            expect(button.right).toBeLessThanOrEqual(width);
          }
          await evaluate("document.querySelector('.pr-history h2').tabIndex=-1; document.querySelector('.pr-history h2').focus()");
          await key('Tab', 9);
          expect(await evaluate('document.activeElement.textContent')).toBe('Plus ancien');
          expect(await evaluate('getComputedStyle(document.activeElement).outlineStyle')).not.toBe('none');
          await key('Enter', 13);
          expect(await evaluate(`document.querySelector('.pr-history').textContent.includes('PR locale du dimanche')`)).toBe(true);
          expect(await evaluate(`document.activeElement.textContent === 'Plus ancien'`)).toBe(true);
          await evaluate("document.querySelector('.pr-history').scrollIntoView({block:'start'})");
          await shot(`pr-history-${width}-${theme}.png`);
        }
      }
      // En édition, le focus initial ne recherche pas une nouvelle tâche.
      // La liste explicite conserve la même mise en page qu'en création.
      for (const width of [1920, 1325, 1000, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height:800, deviceScaleFactor:1, mobile:false });
        for (const theme of ['dark', 'light']) {
          for (const editing of [true, false]) {
            await evaluate(`(() => {
              const app = document.getElementById('app');
              app.dataset.theme = ${JSON.stringify(theme)};
              app.replaceChildren();
              const opener = document.createElement('button');
              opener.id = 'calendar-fixture-opener'; opener.textContent = 'Ouvrir le formulaire';
              app.append(opener); opener.focus();
              fixture.state.calendar = {range:{start:'2026-11-30',currentWeek:'2026-12-07',today:'2026-12-10'},entries:[]};
              fixture.state.calendarWeek = 'current';
              fixture.state.calendarDate = '2026-12-09';
              fixture.state.azure = {contextParents:[],workItems:Array.from({length:24}, (_,i) => ({
                id:501+i,type:'Task',state:'Active',url:'#local-'+i,
                title:'[LA] Orchestrateur tenue de registre — Changement de paramètres et vérification des documents '+i+' '+ 'TitreSansEspace'.repeat(12),
              }))};
              fixture.state.calendarEditing = ${editing} ? {id:'locale',workItemId:501,
                title:fixture.state.azure.workItems[0].title,date:'2026-12-08',hours:2.5} : null;
              window.initialCalendarEditing = fixture.state.calendarEditing;
              fixture.state.activeNav = 'calendar-fixture';
              fixture.openCalendarForm(opener);
            })()`);
            await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
            expect(await evaluate('document.activeElement.id')).toBe('calendar-task');
            expect(await evaluate(`document.querySelector('#calendar-task').getAttribute('aria-expanded')`)).toBe(String(!editing));
            expect(await evaluate('document.querySelector("[role=listbox]").hidden')).toBe(editing);
            await shot(`calendar-initial-${editing?'edit':'create'}-${width}-${theme}.png`);
            if (editing) {
              // Jour et heures sont atteignables immédiatement, sans ouvrir la liste.
              await click('#calendar-date');
              expect(await evaluate('document.activeElement.id')).toBe('calendar-date');
              await click('#calendar-hours');
              expect(await evaluate('document.activeElement.id')).toBe('calendar-hours');
              expect(await evaluate('document.querySelector("[role=listbox]").hidden')).toBe(true);
              await evaluate('document.querySelector("#calendar-hours").value = "3"');
              await click('.calendar-actions button[type=submit]');
              await viWait(() => evaluate('!document.querySelector(".calendar-dialog")'));
              expect(await evaluate('calendarFixture.calls.at(-1)')).toEqual({
                date: '2026-12-08', title: await evaluate('initialCalendarEditing.title'),
                workItemId: 501, url: '#local-0', hours: 3,
              });
              await evaluate(`fixture.state.calendarEditing = initialCalendarEditing;
                fixture.openCalendarForm(document.getElementById('calendar-fixture-opener'))`);
              await key('ArrowDown', 40);
              expect(await evaluate(`document.querySelector('#calendar-task').getAttribute('aria-expanded')`)).toBe('true');
              expect(await evaluate(`document.querySelector('#calendar-task').hasAttribute('aria-activedescendant')`)).toBe(true);
              await key('Escape', 27);
              expect(await evaluate('document.querySelector(".calendar-dialog").open')).toBe(true);
              expect(await evaluate('document.querySelector("[role=listbox]").hidden')).toBe(true);
              expect(await evaluate(`document.querySelector('#calendar-task').getAttribute('aria-expanded')`)).toBe('false');
              expect(await evaluate(`document.querySelector('#calendar-task').hasAttribute('aria-activedescendant')`)).toBe(false);
              await key('Escape', 27);
              expect(await evaluate('!!document.querySelector(".calendar-dialog")')).toBe(false);
              expect(await evaluate('document.activeElement.id')).toBe('calendar-fixture-opener');
              await evaluate(`fixture.state.calendarEditing = initialCalendarEditing;
                fixture.openCalendarForm(document.getElementById('calendar-fixture-opener'))`);
              // Clic volontaire dans le champ déjà focalisé, sans effacer la tâche.
              await click('#calendar-task');
              expect(await evaluate(`document.querySelector('#calendar-task').getAttribute('aria-expanded')`)).toBe('true');
              expect(await evaluate('document.querySelector("#calendar-task").value')).toBe(
                `#501 — ${await evaluate('initialCalendarEditing.title')}`,
              );
            }
            const layout = await evaluate<{
              taskWidth:number; fieldsWidth:number; listWidth:number; listBottom:number; dateTop:number;
              hoursTop:number; dateBottom:number; listHeight:number; scrollHeight:number;
              gap:number; overflow:boolean; inside:boolean; value:string; hours:string; date:string;
            }>(`(() => {
              const d=document.querySelector('.calendar-dialog'), f=d.querySelector('.calendar-fields');
              const task=d.querySelector('#calendar-task'), list=d.querySelector('[role=listbox]');
              const date=d.querySelector('#calendar-date'), hours=d.querySelector('#calendar-hours');
              const r=el=>el.getBoundingClientRect(), l=r(list);
              return {taskWidth:r(task).width,fieldsWidth:r(f).width,listWidth:l.width,listBottom:l.bottom,
                dateTop:r(date).top,hoursTop:r(hours).top,dateBottom:r(date).bottom,listHeight:l.height,scrollHeight:list.scrollHeight,
                gap:l.top-r(task).bottom,overflow:d.scrollWidth>d.clientWidth || document.documentElement.scrollWidth>innerWidth,
                inside:[task,date,hours,...d.querySelectorAll('button')].every(el=>r(el).left>=r(d).left && r(el).right<=r(d).right && r(el).bottom<=innerHeight),
                value:task.value,hours:hours.value,date:date.value};
            })()`);
            expect(layout.taskWidth).toBeCloseTo(layout.fieldsWidth, 0);
            expect(layout.listWidth).toBeCloseTo(layout.taskWidth, 0);
            expect(layout.dateTop).toBeGreaterThan(layout.listBottom);
            expect(layout.gap).toBeGreaterThanOrEqual(4);
            expect(layout.gap).toBeLessThanOrEqual(8);
            expect(layout.scrollHeight).toBeGreaterThan(layout.listHeight);
            expect(layout).toMatchObject({overflow:false,inside:true,hours:editing?'2.5':'',date:editing?'2026-12-08':'2026-12-09'});
            if (width === 390) expect(layout.hoursTop).toBeGreaterThan(layout.dateBottom);
            else expect(layout.hoursTop).toBeCloseTo(layout.dateTop, 0);
            if (editing) expect(layout.value).toContain('#501 — [LA] Orchestrateur');
            expect(await evaluate('document.querySelector("#calendar-task").scrollLeft')).toBe(0);
            await shot(`calendar-${editing?'edit':'create'}-${width}-${theme}.png`);

            // Dernière suggestion atteignable au clavier et défilement interne.
            await key('ArrowUp', 38);
            expect(await evaluate(`(() => {
              const input=document.querySelector('#calendar-task'), list=document.querySelector('[role=listbox]');
              const active=document.getElementById(input.getAttribute('aria-activedescendant'));
              return document.activeElement===input && active.getAttribute('aria-selected')==='true'
                && list.scrollTop>0 && active.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom;
            })()`)).toBe(true);
            await key('Enter', 13);
            expect(await evaluate(`document.querySelector('#calendar-task').getAttribute('aria-expanded')`)).toBe('false');
            await key('Tab', 9);
            expect(await evaluate('document.activeElement.id')).toBe('calendar-date');
            // Le contrôle date natif peut avoir plusieurs segments tabulables.
            for (let segment=0; segment<5 && await evaluate('document.activeElement.id === "calendar-date"'); segment++) await key('Tab', 9);
            expect(await evaluate('document.activeElement.id')).toBe('calendar-hours');
            await key('Tab', 9);
            expect(await evaluate('document.activeElement.type')).toBe('submit');
            expect(await evaluate(`(() => {
              const task=document.querySelector('#calendar-task'), date=document.querySelector('#calendar-date');
              const gap=date.parentElement.getBoundingClientRect().top-task.getBoundingClientRect().bottom;
              return gap>=12 && gap<=16;
            })()`)).toBe(true);

            // Le clic garde le focus sur la combobox et choisit un élément réel.
            await click('#calendar-task');
            await click('.calendar-task-option');
            expect(await evaluate('document.activeElement.id')).toBe('calendar-task');
            expect(await evaluate(`document.querySelector('#calendar-task').value.startsWith('#501 — ')`)).toBe(true);
            await evaluate(`(() => {
              const input=document.querySelector('#calendar-task');
              input.value='Réunion manuelle — '+ 'TitreSansEspace'.repeat(20);
              input.dispatchEvent(new Event('input',{bubbles:true}));
            })()`);
            expect(await evaluate(`(() => {
              const l=document.querySelector('[role=listbox]');return l.scrollWidth<=l.clientWidth;
            })()`)).toBe(true);
            await key('ArrowDown', 40);
            await key('Enter', 13);
            expect(await evaluate(`document.querySelector('#calendar-task').value.startsWith('Réunion manuelle')`)).toBe(true);
            expect(await evaluate(`(() => {
              const form=document.querySelector('.calendar-dialog form'), task=document.querySelector('#calendar-task');
              const date=document.querySelector('#calendar-date'), hours=document.querySelector('#calendar-hours');
              const value=task.value; task.value=''; const required=!form.checkValidity(); task.value=value;
              hours.value='25'; const max=!form.checkValidity();
              hours.value='-1'; const min=!form.checkValidity(); hours.value='2.5';
              date.value='2026-12-11'; const future=!form.checkValidity(); date.value='2026-12-09';
              return required && min && max && future && form.checkValidity();
            })()`)).toBe(true);
            await send('Input.dispatchKeyEvent', {type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8});
            await send('Input.dispatchKeyEvent', {type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
            expect(await evaluate('document.activeElement.textContent')).toBe('Annuler');
            await key('Tab', 9);
            expect(await evaluate('document.activeElement.id')).toBe('calendar-task');
            await click('#calendar-date');
            expect(await evaluate('document.activeElement.id')).toBe('calendar-date');
            expect(await evaluate(`document.querySelector('#calendar-task').getAttribute('aria-expanded')`)).toBe('false');
            await click('#calendar-task');
            await click('.calendar-actions button[type=button]');
            expect(await evaluate('document.activeElement.id')).toBe('calendar-fixture-opener');
            expect(await evaluate('!!document.querySelector(".calendar-dialog")')).toBe(false);
          }
        }
      }
      const completionOpener = await evaluate(`(() => {
        const opener=document.createElement('button'); opener.id='pr-fixture-opener'; opener.textContent='Ouvrir la confirmation';
        document.body.appendChild(opener); return true;
      })()`);
      expect(completionOpener).toBe(true);
      const backgrounds: string[] = [];
      for (const width of [1920, 390]) {
        await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
        for (const theme of ['dark', 'light']) {
          await evaluate(`document.querySelector('#app').dataset.theme=${JSON.stringify(theme)}`);
          await evaluate(`fixture.state.azureConnectionRevision='fixture-revision';
            fixture.openPullRequestCompletion({
              id:91,status:'active',title:'Fusion d’essai visuelle',
              url:'https://fstq.visualstudio.com/Projet/_git/Catalogue/pullrequest/91'
            },document.querySelector('#pr-fixture-opener'))`);
          await viWait(() => evaluate('!!document.querySelector(".pr-completion-dialog dl")'));
          const rendered = await evaluate<{ width: number; height: number; scrollWidth: number; clientWidth: number; background: string; deleteChecked: boolean }>(`(() => {
            const dialog=document.querySelector('.pr-completion-dialog'), rect=dialog.getBoundingClientRect();
            const details=dialog.querySelector('.pr-completion-details');
            return {width:rect.width,height:rect.height,scrollWidth:details.scrollWidth,clientWidth:details.clientWidth,
              background:getComputedStyle(dialog).backgroundColor,deleteChecked:dialog.querySelector('input[type=checkbox]').checked};
          })()`);
          expect(rendered.width).toBeLessThanOrEqual(width - 24);
          expect(rendered.height).toBeLessThanOrEqual(844);
          expect(rendered.scrollWidth).toBeLessThanOrEqual(rendered.clientWidth);
          expect(rendered.deleteChecked).toBe(false);
          backgrounds.push(rendered.background);
          expect(await evaluate('document.activeElement.textContent.trim()')).toBe('Annuler');
          await key('Tab', 9);
          expect(await evaluate('document.activeElement.textContent.trim()')).toBe('Confirmer la fusion squash');
          await key('Escape', 27);
          await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
          expect(await evaluate('!document.querySelector(".pr-completion-dialog") && document.activeElement.id === "pr-fixture-opener"')).toBe(true);
        }
      }
      expect(backgrounds[0]).not.toBe(backgrounds[1]);
      expect(await evaluate('completionFixture.prepareCalls')).toBe(4);

      // Vraie révélation de badge, avec données locales et interception des animations Web.
      await evaluate(`(() => {
        const opener = document.createElement('button');
        opener.id = 'reward-fixture-opener';
        opener.textContent = 'Ouvrir les statistiques';
        document.body.appendChild(opener);
        window.rewardAnimations = [];
        window.originalRewardAnimate = Element.prototype.animate;
        Element.prototype.animate = function(...args) {
          const animation = window.originalRewardAnimate.apply(this, args);
          window.rewardAnimations.push({element:this, animation});
          return animation;
        };
        window.showLocalReward = (account, enabled) => {
          fixture.resetStatistics();
          fixture.state.azureDevOpsConnected = true;
          fixture.state.activeNav = 'statistics';
          fixture.state.azure = {workItems:[],contextParents:[],pullRequests:[],errors:[]};
          fixture.applyFeatureMotion({features:[{id:'animations',enabled}]});
          localStorage.setItem('nexus-fondftq:statistics-seen:' + account, JSON.stringify({'logic-app':0}));
          const workload = {missions:0,hours:0,pullRequests:0,reviews:0};
          fixture.applyStatistics({accountKey:account,status:'completed',warnings:[],statistics:{
            totals:{missions:3,bugs:0,hours:0,pullRequests:0,reviews:0},
            workloads:{'logic-app':workload,'azure-function':workload,microservice:workload,other:workload},
            strengths:[],recentFocus:[],weeks:[],
            badges:[{id:'logic-app',name:'Dompteur de Logic Apps',unit:'missions',tier:1,tierName:'Écuyer',value:3,next:10,thresholds:[3,10,25,50]}],
          }});
          window.rewardAnimations.length = 0;
          document.querySelector('#reward-fixture-opener').focus();
          fixture.renderStatistics();
        };
      })()`);
      for (const mode of ['disabled', 'reduced']) {
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: mode === 'reduced' ? 'reduce' : 'no-preference' }] });
        for (const width of [1325, 390]) {
          await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
          for (const theme of ['dark', 'light']) {
            const account = `reward-${mode}-${width}-${theme}`;
            await evaluate(`document.querySelector('#app').dataset.theme=${JSON.stringify(theme)}; showLocalReward(${JSON.stringify(account)}, ${mode === 'reduced'})`);
            const reveal = await evaluate<{motion:string;label:string;visible:boolean;animation:string;focused:boolean;inside:boolean}>(`(() => {
              const d=document.querySelector('.stats-reveal-dialog'), a=d.querySelector('.stats-reveal-announcement'), r=a.getBoundingClientRect();
              return {motion:document.documentElement.dataset.motion,label:a.textContent,visible:getComputedStyle(a).visibility==='visible' && getComputedStyle(a).opacity==='1',
                animation:getComputedStyle(d.querySelector('.stats-medal-coin')).animationName,
                focused:document.activeElement.textContent==='Passer',inside:r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight};
            })()`);
            expect(reveal).toMatchObject({motion:'off',visible:true,animation:'none',focused:true,inside:true});
            expect(reveal.label).toContain('Dompteur de Logic Apps');
            expect(reveal.label).toContain('Écuyer');
            await key('Enter', 13);
            expect(await evaluate('rewardAnimations.length')).toBe(0);
            await viWait(() => evaluate('!document.querySelector(".stats-reveal-dialog")'));
            expect(await evaluate(`JSON.parse(localStorage.getItem('nexus-fondftq:statistics-seen:' + ${JSON.stringify(account)}))['logic-app']`)).toBe(1);
            expect(await evaluate('!!document.querySelector(\'[data-badge-id="logic-app"]\') && document.activeElement.id === "reward-fixture-opener"')).toBe(true);
            expect(await evaluate('rewardAnimations.length')).toBe(0);
          }
        }
      }
      // Une désactivation en plein vol annule aussi l'animation Web déjà commencée.
      for (const mode of ['disabled', 'reduced']) {
        await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
        await evaluate(`showLocalReward(${JSON.stringify('reward-flight-' + mode)}, true)`);
        await key('Enter', 13);
        await viWait(() => evaluate('rewardAnimations.some(item => item.element.matches(".stats-reveal-medal") && item.animation.playState === "running")'));
        if (mode === 'disabled') await evaluate(`fixture.applyFeatureMotion({features:[{id:'animations',enabled:false}]})`);
        else await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        await viWait(() => evaluate('document.documentElement.dataset.motion === "off"'));
        expect(await evaluate('rewardAnimations.find(item => item.element.matches(".stats-reveal-medal")).animation.playState')).toBe('idle');
        await viWait(() => evaluate('!document.querySelector(".stats-reveal-dialog")'));
        expect(await evaluate(`JSON.parse(localStorage.getItem('nexus-fondftq:statistics-seen:' + ${JSON.stringify('reward-flight-' + mode)}))['logic-app']`)).toBe(1);
      }
      await evaluate('Element.prototype.animate = window.originalRewardAnimate');
    } finally {
      socket?.close();
      browser.kill();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 300000);
});

async function viWait(predicate: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Délai de démarrage du navigateur dépassé');
}
