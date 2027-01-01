// One interface, three hosts. Pick with: npm run build:crazygames | build:poki | build:web
// CrazyGames: https://docs.crazygames.com/sdk/intro/   Poki: https://sdk.poki.com/html5/
export interface Portal {
  hasAds: boolean;
  init(): Promise<void>;
  loaded(): void;
  start(): void;
  stop(): void;
  /** Ad between runs. Resolves when play may continue. */
  midgame(): Promise<void>;
  /** Resolves true only if the player earned the reward. */
  rewarded(): Promise<boolean>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const w = window as any;
const load = (src: string) => new Promise<void>((ok, fail) => {
  const s = document.createElement('script');
  s.src = src; s.onload = () => ok(); s.onerror = () => fail(new Error('SDK blocked'));
  document.head.append(s);
});

const web: Portal = {
  hasAds: false,
  init: async () => {}, loaded() {}, start() {}, stop() {},
  midgame: async () => {}, rewarded: async () => true,
};

const crazygames: Portal = {
  hasAds: true,
  async init() {
    await load('https://sdk.crazygames.com/crazygames-sdk-v3.js');
    await w.CrazyGames.SDK.init();
    w.CrazyGames.SDK.game.loadingStart();
  },
  loaded() { w.CrazyGames.SDK.game.loadingStop(); },
  start() { w.CrazyGames.SDK.game.gameplayStart(); },
  stop() { w.CrazyGames.SDK.game.gameplayStop(); },
  midgame: () => new Promise((ok) => w.CrazyGames.SDK.ad.requestAd('midgame', { adFinished: () => ok(), adError: () => ok() })),
  rewarded: () => new Promise((ok) => w.CrazyGames.SDK.ad.requestAd('rewarded', { adFinished: () => ok(true), adError: () => ok(false) })),
};

const poki: Portal = {
  hasAds: true,
  async init() { await load('https://game-cdn.poki.com/scripts/v2/poki-sdk.js'); await w.PokiSDK.init(); },
  loaded() { w.PokiSDK.gameLoadingFinished(); },
  start() { w.PokiSDK.gameplayStart(); },
  stop() { w.PokiSDK.gameplayStop(); },
  midgame: () => w.PokiSDK.commercialBreak(),
  rewarded: () => w.PokiSDK.rewardedBreak(),
};

export async function connectPortal(): Promise<Portal> {
  const mode = import.meta.env.MODE;
  const p = mode === 'crazygames' ? crazygames : mode === 'poki' ? poki : web;
  // An ad blocker must never stop the game from running.
  try { await p.init(); return p; } catch { return web; }
}
