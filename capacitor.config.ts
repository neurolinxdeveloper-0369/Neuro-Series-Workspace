import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'in.neurolinx.neuroseries',
  appName: 'Neuro Touch',
  webDir: 'dist',
  bundledWebRuntime: false,
  server: {
    androidScheme: 'https',
    // Pairing HTTP uses a native, AP-bound request; remote pages do not gain
    // access to the app's native JavaScript bridges through in-app navigation.
    cleartext: false,
    allowNavigation: []
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 3000,
      launchAutoHide: true,
      backgroundColor: '#eaf5fa',
      androidSplashResourceName: 'splash',
      androidScaleType: 'CENTER_INSIDE',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true,
    },
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#eaf5fa'
    }
  }
};

export default config;
