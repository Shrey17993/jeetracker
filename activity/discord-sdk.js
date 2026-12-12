/*
 * Minimal Discord Embedded App SDK client for this Activity.
 * Implements the official v1 handshake plus AUTHORIZE and AUTHENTICATE RPCs.
 * Protocol based on @discord/embedded-app-sdk v2.5.0 (MIT).
 */
const OPCODE = Object.freeze({ HANDSHAKE: 0, FRAME: 1, CLOSE: 2, HELLO: 3 });
const SDK_VERSION = '2.5.0';
const ALLOWED_ORIGINS = new Set([
  typeof window !== 'undefined' ? window.location.origin : '',
  'https://discord.com',
  'https://discordapp.com',
  'https://ptb.discord.com',
  'https://ptb.discordapp.com',
  'https://canary.discord.com',
  'https://canary.discordapp.com',
  'https://staging.discord.co',
  'http://localhost:3333',
  'https://pax.discord.com',
  'null'
]);

export class DiscordSDK {
  constructor(clientId, configuration = {}) {
    if (typeof window === 'undefined') throw new Error('Discord Activity requires a browser window.');
    if (!clientId) throw new Error('Discord application client ID is missing.');

    const params = new URLSearchParams(window.location.search);
    this.frameId = params.get('frame_id');
    this.instanceId = params.get('instance_id');
    this.platform = params.get('platform');
    if (!this.frameId) throw new Error('Discord launch parameter frame_id is missing.');
    if (!this.instanceId) throw new Error('Discord launch parameter instance_id is missing.');
    if (!['desktop', 'mobile'].includes(this.platform)) {
      throw new Error('Discord launch parameter platform is missing or invalid.');
    }

    this.clientId = clientId;
    this.configuration = configuration;
    this.source = window.parent.opener ?? window.parent;
    this.sourceOrigin = document.referrer || '*';
    this.isReady = false;
    this.pending = new Map();
    this.readyResolve = null;
    this.readyPromise = new Promise(resolve => { this.readyResolve = resolve; });

    this.commands = {
      authorize: args => this.sendCommand('AUTHORIZE', args),
      authenticate: args => this.sendCommand('AUTHENTICATE', args),
      openExternalLink: args => this.sendCommand('OPEN_EXTERNAL_LINK', args)
    };

    this.handleMessage = event => {
      if (!ALLOWED_ORIGINS.has(event.origin)) return;
      if (!Array.isArray(event.data)) return;
      const [opcode, payload] = event.data;
      if (opcode !== OPCODE.FRAME || !payload || typeof payload !== 'object') return;

      if (payload.cmd === 'DISPATCH' && payload.evt === 'READY') {
        if (!this.isReady) {
          this.isReady = true;
          this.readyResolve(payload.data || {});
        }
        return;
      }

      if (payload.evt === 'ERROR' && payload.nonce) {
        const pending = this.pending.get(payload.nonce);
        if (pending) {
          this.pending.delete(payload.nonce);
          pending.reject(new Error(payload.data?.message || 'Discord RPC error (' + (payload.data?.code ?? 'unknown') + ').'));
        }
        return;
      }

      if (payload.nonce && this.pending.has(payload.nonce)) {
        const pending = this.pending.get(payload.nonce);
        this.pending.delete(payload.nonce);
        if (payload.cmd !== pending.command) {
          pending.reject(new Error('Discord returned an unexpected RPC response.'));
        } else {
          pending.resolve(payload.data);
        }
      }
    };

    window.addEventListener('message', this.handleMessage);

    const handshake = {
      v: 1,
      encoding: 'json',
      client_id: this.clientId,
      frame_id: this.frameId
    };
    if (this.platform === 'desktop') handshake.sdk_version = SDK_VERSION;
    this.source.postMessage([OPCODE.HANDSHAKE, handshake], this.sourceOrigin);
  }

  ready() {
    return this.isReady ? Promise.resolve() : this.readyPromise;
  }

  sendCommand(command, args) {
    if (!this.isReady) return Promise.reject(new Error('Discord is not ready.'));
    const nonce = typeof crypto?.randomUUID === 'function'
      ? crypto.randomUUID()
      : Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        const pending = this.pending.get(nonce);
        if (!pending) return;
        this.pending.delete(nonce);
        reject(new Error('Discord did not respond to the ' + command + ' command. Close and reopen the Activity, then try again.'));
      }, 90000);
      this.pending.set(nonce, {
        command,
        resolve: value => { clearTimeout(timeout); resolve(value); },
        reject: error => { clearTimeout(timeout); reject(error); }
      });
      try {
        this.source.postMessage([OPCODE.FRAME, { cmd: command, args, nonce }], this.sourceOrigin);
      } catch (error) {
        clearTimeout(timeout);
        this.pending.delete(nonce);
        reject(error);
      }
    });
  }

  close(code = 1000, message = '') {
    window.removeEventListener('message', this.handleMessage);
    const nonce = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : String(Date.now());
    this.source?.postMessage([OPCODE.CLOSE, { code, message, nonce }], this.sourceOrigin);
  }
}
