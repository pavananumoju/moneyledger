declare const __APP_TITLE__: string | undefined;

export const APP_VERSION = '1.2.13';

export const IS_VERCEL_HOST =
  typeof window !== 'undefined' &&
  (window.location.hostname.endsWith('.vercel.app') || import.meta.env.VITE_IS_VERCEL === '1');

export const APP_TITLE =
  (typeof __APP_TITLE__ !== 'undefined' && __APP_TITLE__ === 'MoneyLedger*') || IS_VERCEL_HOST
    ? 'MoneyLedger*'
    : 'MoneyLedger';
