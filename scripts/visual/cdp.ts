/**
 * Minimal Chrome DevTools Protocol client for the visual harness (no dependencies): launches the local Chromium
 * headless with a throw-away profile, speaks CDP over Node's global `WebSocket`, and wraps one tab in a small `Page`.
 *
 * Chromium binary: env `CHROME_PATH`, default `~/.cache/ms-playwright/chromium-1217/chrome-linux64/chrome`.
 * Chrome is started in its own process group and always killed with `Chrome.close()` (also on process exit).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_CHROME = join(homedir(), '.cache/ms-playwright/chromium-1217/chrome-linux64/chrome');

type Json = Record<string, unknown>;

interface Pending {
  resolve: (value: Json) => void;
  reject: (error: Error) => void;
  method: string;
}

export class CdpError extends Error {}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class Chrome {
  readonly profileDir: string;
  private readonly proc: ChildProcess;
  private ws!: WebSocket;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners: { method: string; sessionId: string | undefined; handler: (params: Json) => void }[] = [];
  private closed = false;

  private constructor(proc: ChildProcess, profileDir: string) {
    this.proc = proc;
    this.profileDir = profileDir;
  }

  static async launch(options: { binary?: string } = {}): Promise<Chrome> {
    const binary = options.binary ?? process.env.CHROME_PATH ?? DEFAULT_CHROME;
    if (!existsSync(binary)) {
      throw new Error(
        `Chromium not found at ${binary}. Set CHROME_PATH or install it (npx playwright install chromium).`,
      );
    }
    const profileDir = mkdtempSync(join(tmpdir(), 'fc-visual-chrome-'));
    const proc = spawn(
      binary,
      [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-sync',
        '--mute-audio',
        '--hide-scrollbars',
        '--force-color-profile=srgb',
        '--font-render-hinting=none',
        '--disable-lcd-text',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--disable-features=Translate,MediaRouter,OptimizationHints',
        // Deterministic rendering (the flags headless Chrome's own virtual-time mode uses): a frame is only drawn
        // after every compositor stage ran, which is what screenshots under a stopped clock wait for.
        '--run-all-compositor-stages-before-draw',
        '--disable-new-content-rendering-timeout',
        '--disable-threaded-animation',
        '--disable-threaded-scrolling',
        '--disable-checker-imaging',
        'about:blank',
      ],
      { stdio: 'ignore', detached: true },
    );
    const chrome = new Chrome(proc, profileDir);
    process.once('exit', () => chrome.killSync());
    try {
      await chrome.connect();
    } catch (error) {
      await chrome.close();
      throw error;
    }
    return chrome;
  }

  private async connect(): Promise<void> {
    const portFile = join(this.profileDir, 'DevToolsActivePort');
    const deadline = Date.now() + 20_000;
    while (!existsSync(portFile)) {
      if (this.proc.exitCode !== null) throw new Error(`Chromium exited early (code ${this.proc.exitCode})`);
      if (Date.now() > deadline) throw new Error('Chromium did not publish its DevTools port within 20 s');
      await sleep(50);
    }
    const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
    this.ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    await new Promise<void>((resolve, reject) => {
      this.ws.onopen = () => resolve();
      this.ws.onerror = () => reject(new Error('Cannot open the DevTools WebSocket'));
    });
    this.ws.onmessage = (event) => this.dispatch(JSON.parse(String(event.data)) as Json);
    this.ws.onclose = () => {
      for (const { reject, method } of this.pending.values()) reject(new CdpError(`${method}: connection closed`));
      this.pending.clear();
    };
  }

  private dispatch(message: Json): void {
    if (typeof message.id === 'number') {
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new CdpError(`${pending.method}: ${JSON.stringify(message.error)}`));
      else pending.resolve((message.result ?? {}) as Json);
      return;
    }
    const method = message.method as string;
    const sessionId = message.sessionId as string | undefined;
    for (const listener of [...this.listeners]) {
      if (listener.method === method && listener.sessionId === sessionId) listener.handler((message.params ?? {}) as Json);
    }
  }

  /** Sends a command; rejects after `timeoutMs` (default 30 s) so a stuck page can never hang the run. */
  send<T = Json>(method: string, params: Json = {}, sessionId?: string, timeoutMs = 30_000): Promise<T> {
    if (this.closed) return Promise.reject(new CdpError(`${method}: Chrome is closed`));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new CdpError(`${method}: no answer within ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
        method,
      });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  /** Subscribes to an event of a session; returns the unsubscribe function. */
  on(method: string, sessionId: string | undefined, handler: (params: Json) => void): () => void {
    const listener = { method, sessionId, handler };
    this.listeners.push(listener);
    return () => {
      const index = this.listeners.indexOf(listener);
      if (index >= 0) this.listeners.splice(index, 1);
    };
  }

  async newPage(): Promise<Page> {
    const { targetId } = await this.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await this.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });
    const page = new Page(this, sessionId, targetId);
    await page.init();
    return page;
  }

  private killSync(): void {
    if (this.proc.pid === undefined) return;
    try {
      process.kill(-this.proc.pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }

  /** Closes the browser, kills its whole process group and removes the profile. Safe to call twice. */
  async close(): Promise<void> {
    if (this.closed) return;
    try {
      await Promise.race([this.send('Browser.close'), sleep(2000)]);
    } catch {
      // Falls through to the kill below.
    }
    this.closed = true;
    try {
      this.ws?.close();
    } catch {
      // Nothing to close.
    }
    this.killSync();
    rmSync(this.profileDir, { recursive: true, force: true });
  }
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the page complained about while it was open (console errors, uncaught exceptions, failed requests). */
export type Complaint = { kind: 'console' | 'exception' | 'request'; text: string };

export class Page {
  readonly chrome: Chrome;
  readonly sessionId: string;
  readonly targetId: string;
  complaints: Complaint[] = [];
  private pageScript: string | null = null;

  constructor(chrome: Chrome, sessionId: string, targetId: string) {
    this.chrome = chrome;
    this.sessionId = sessionId;
    this.targetId = targetId;
  }

  /** Closes the tab. */
  async close(): Promise<void> {
    await this.chrome.send('Target.closeTarget', { targetId: this.targetId }).catch(() => undefined);
  }

  /**
   * Advances the page's virtual clock by `ms` and resolves when the budget is used. Time does not pass while a
   * network fetch is pending (`pauseIfNetworkFetchesPending`), so a late image never makes an animation jump.
   */
  async advance(ms: number): Promise<void> {
    if (ms <= 0) return;
    const spent = this.waitFor('Emulation.virtualTimeBudgetExpired', 20_000);
    await this.send('Emulation.setVirtualTimePolicy', { policy: 'pauseIfNetworkFetchesPending', budget: ms });
    await spent;
  }

  /**
   * A screenshot under a stopped virtual clock. Chromium sometimes waits for a frame that only comes when time moves,
   * so a stalled capture is retried after a small clock step.
   */
  async screenshotStepping(clip?: Rect): Promise<Buffer> {
    const params: Json = { format: 'png', fromSurface: true, captureBeyondViewport: true };
    if (clip) params.clip = { ...clip, scale: 1 };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        const { data } = await this.chrome.send<{ data: string }>('Page.captureScreenshot', params, this.sessionId, 6_000);
        return Buffer.from(data, 'base64');
      } catch (error) {
        if (attempt === 4) throw error;
        await this.advance(16);
      }
    }
    throw new Error('unreachable');
  }

  /** Stops (true) or releases (false) the page's virtual clock: timers, animations and rAF only move by `advance`. */
  async setVirtualTime(stopped: boolean): Promise<void> {
    await this.send('Emulation.setVirtualTimePolicy', stopped ? { policy: 'pause' } : { policy: 'advance' });
  }

  send<T = Json>(method: string, params: Json = {}): Promise<T> {
    return this.chrome.send<T>(method, params, this.sessionId);
  }

  on(method: string, handler: (params: Json) => void): () => void {
    return this.chrome.on(method, this.sessionId, handler);
  }

  async init(): Promise<void> {
    await Promise.all([
      this.send('Page.enable'),
      this.send('Runtime.enable'),
      this.send('Network.enable'),
      this.send('DOM.enable'),
      this.send('CSS.enable'),
      this.send('Log.enable'),
    ]);
    // A tab that is not in front can stop producing frames (a screenshot then never answers): keep this one up.
    await this.send('Target.activateTarget', { targetId: this.targetId }).catch(() => undefined);
    await this.send('Page.bringToFront').catch(() => undefined);
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
    // The same UTC clock and English locale for every run, whatever the machine is set to.
    await this.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
    await this.send('Emulation.setLocaleOverride', { locale: 'en-GB' }).catch(() => undefined);
    this.on('Runtime.exceptionThrown', (params) => {
      const details = params.exceptionDetails as { text?: string; exception?: { description?: string } };
      this.complaints.push({ kind: 'exception', text: details.exception?.description ?? details.text ?? 'exception' });
    });
    this.on('Runtime.consoleAPICalled', (params) => {
      if (params.type !== 'error' && params.type !== 'warning') return;
      const args = (params.args as { value?: unknown; description?: string }[]).map((a) => String(a.value ?? a.description ?? ''));
      this.complaints.push({ kind: 'console', text: `${String(params.type)}: ${args.join(' ')}` });
    });
    this.on('Log.entryAdded', (params) => {
      const entry = params.entry as { level: string; text: string; url?: string };
      if (entry.level === 'error') this.complaints.push({ kind: 'console', text: `${entry.text}${entry.url ? ` (${entry.url})` : ''}` });
    });
    this.on('Network.responseReceived', (params) => {
      const response = params.response as { status: number; url: string };
      if (response.status >= 400) this.complaints.push({ kind: 'request', text: `HTTP ${response.status} ${response.url}` });
    });
    this.on('Network.loadingFailed', (params) => {
      if (params.canceled) return;
      this.complaints.push({ kind: 'request', text: `failed: ${String(params.errorText)}` });
    });
  }

  async setViewport(width: number, height: number, deviceScaleFactor: number, mobile: boolean): Promise<void> {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile, scale: 1 });
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
  }

  async setReducedMotion(reduce: boolean): Promise<void> {
    await this.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }],
    });
  }

  async setLanguage(languages: string): Promise<void> {
    await this.send('Emulation.setUserAgentOverride', { userAgent: await this.userAgent(), acceptLanguage: languages });
  }

  private ua: string | null = null;
  private async userAgent(): Promise<string> {
    if (this.ua === null) {
      const { userAgent } = await this.chrome.send<{ userAgent: string }>('Browser.getVersion');
      this.ua = userAgent.replace('HeadlessChrome', 'Chrome');
    }
    return this.ua;
  }

  async clearCookies(): Promise<void> {
    await this.send('Network.clearBrowserCookies');
  }

  async setCookies(cookies: Record<string, string>, origin: string): Promise<void> {
    for (const [name, value] of Object.entries(cookies)) {
      await this.send('Network.setCookie', { name, value, url: origin, path: '/', httpOnly: true, sameSite: 'Lax' });
    }
  }

  /**
   * Fixes the page's clock: `Date` starts at `iso` on every navigation and then ticks in real time. Needed because
   * the countdowns of the app read `Date.now()` and the fixture lives in the future of the machine's clock.
   */
  async setClock(iso: string | null): Promise<void> {
    if (this.pageScript !== null) {
      await this.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.pageScript });
      this.pageScript = null;
    }
    if (iso === null) return;
    const source = `(() => {
      const Native = Date;
      const offset = ${JSON.stringify(Date.parse(iso))} - Native.now();
      class FixedDate extends Native {
        constructor(...args) { if (args.length === 0) super(Native.now() + offset); else super(...args); }
        static now() { return Native.now() + offset; }
      }
      globalThis.Date = FixedDate;
    })();`;
    const { identifier } = await this.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source });
    this.pageScript = identifier;
  }

  /** Navigates and resolves on the `load` event. Throws on a network error or a non-HTML failure. */
  async goto(url: string, timeoutMs = 30_000): Promise<void> {
    const loaded = this.waitFor('Page.loadEventFired', timeoutMs);
    const { errorText } = await this.send<{ errorText?: string }>('Page.navigate', { url });
    if (errorText) throw new Error(`Navigation to ${url} failed: ${errorText}`);
    await loaded;
  }

  waitFor(method: string, timeoutMs: number): Promise<Json> {
    return new Promise<Json>((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`Timed out waiting for ${method}`));
      }, timeoutMs);
      const off = this.on(method, (params) => {
        clearTimeout(timer);
        off();
        resolve(params);
      });
    });
  }

  /** Evaluates `fn(arg)` in the page (the function is serialized: it cannot close over anything). */
  async evaluate<T = unknown, A = undefined>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<T> {
    const expression = `(${fn.toString()})(${JSON.stringify(arg ?? null)})`;
    const result = await this.send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
    );
    if (result.exceptionDetails) {
      throw new Error(`page evaluation failed: ${result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`);
    }
    return result.result.value as T;
  }

  /** Screenshot as PNG bytes. `clip` is in CSS pixels of the document; it may extend below the viewport. */
  async screenshot(clip?: Rect): Promise<Buffer> {
    const params: Json = { format: 'png', fromSurface: true, captureBeyondViewport: true };
    if (clip) params.clip = { ...clip, scale: 1 };
    const { data } = await this.send<{ data: string }>('Page.captureScreenshot', params);
    return Buffer.from(data, 'base64');
  }

  async mouseMove(x: number, y: number): Promise<void> {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', pointerType: 'mouse' });
  }

  async click(x: number, y: number): Promise<void> {
    await this.mouseMove(x, y);
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
  }

  async press(key: string): Promise<void> {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key });
  }
}

export { sleep };
