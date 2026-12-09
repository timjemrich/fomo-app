import type { CapacitorConfig } from '@capacitor/cli';
// The bundle ID is a placeholder. Set the real one before the first TestFlight build; it cannot change after that.
const config: CapacitorConfig = { appId: 'app.fomo.placeholder', appName: 'FOMO', webDir: 'dist', ios: { contentInset: 'never' } };
export default config;
