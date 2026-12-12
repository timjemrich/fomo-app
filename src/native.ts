// The bridge to the iPhone app's own code (ios/App/App/AppDelegate.swift): arrival detection with the app closed, and notifications.
// In a browser none of this exists and every call quietly answers null. The same is true inside an older copy of the iPhone app.
import { Capacitor, registerPlugin } from '@capacitor/core';

// location: always = can notice arrivals with the app closed; inuse = only while FOMO is open.
export interface NativeStatus { location: 'always' | 'inuse' | 'denied' | 'unset'; push: 'on' | 'denied' | 'unset'; native: boolean }
interface FomoNative {
  configure(o: { url: string; key: string; device: string }): Promise<NativeStatus>;
  status(): Promise<NativeStatus>;
  requestAlways(): Promise<NativeStatus>;
  enablePush(): Promise<NativeStatus>;
  forget(): Promise<void>;
  openSettings(): Promise<void>;
}
export const isNative = Capacitor.isNativePlatform();
const plugin = isNative ? registerPlugin<FomoNative>('Fomo') : null;
const safe = async <T,>(fn: (p: FomoNative) => Promise<T>): Promise<T | null> => { if (!plugin) return null; try { return await fn(plugin); } catch { return null; } };

export const configure = (o: { url: string; key: string; device: string }) => safe(p => p.configure(o));
export const status = () => safe(p => p.status());
export const requestAlways = () => safe(p => p.requestAlways());
export const enablePush = () => safe(p => p.enablePush());
export const forget = () => safe(p => p.forget());
export const openSettings = () => safe(p => p.openSettings());
