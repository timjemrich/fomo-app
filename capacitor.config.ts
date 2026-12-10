import type { CapacitorConfig } from '@capacitor/cli';

// Bundle ID: the app's permanent name on Apple's side. It can be changed here and in Xcode up until the first upload, never after.
// Test builds load their screens from the live site, so a change published to the site shows up in the app without a new build.
// For the App Store build, run with FOMO_BUNDLED=1 so the app carries its own screens and does not depend on the site.
const bundled = process.env.FOMO_BUNDLED === '1';
const config: CapacitorConfig = {
  appId: 'app.joinfomo.ios',
  appName: 'FOMO',
  webDir: 'dist',
  ios: { contentInset: 'never', backgroundColor: '#F4EFE4' },
  ...(bundled ? {} : { server: { url: 'https://fomo-app-black.vercel.app', allowNavigation: ['fomo-app-black.vercel.app', '*.supabase.co'] } }),
};
export default config;
