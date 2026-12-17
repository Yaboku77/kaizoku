import React, { useEffect, useState } from 'react';
import { StatusBar } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts, Shojumaru_400Regular } from '@expo-google-fonts/shojumaru';
import * as SplashScreenNative from 'expo-splash-screen';
import SplashScreen from './src/components/SplashScreen';
import GlobalNotificationPopup from './src/components/GlobalNotificationPopup';
import AppUpdatePopup from './src/components/AppUpdatePopup';
import { UnifiedProfileMenu } from './src/components/UnifiedProfileMenu';
import { YouTubePlayerOverlay } from './src/components/YouTubePlayerOverlay';
import { AuthProvider } from './src/context/AuthContext';
import { KaizokuBridgeProvider } from './src/context/kaizokuBridgeContext';
import { KaizokuWebHost } from './src/screens/kaizokuWebHost';

SplashScreenNative.preventAutoHideAsync().catch(() => { });

class PlayerErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch() {
    // Isolate overlay render faults so WebView shell remains usable
  }
  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [splashMinDone, setSplashMinDone] = useState(false);
  const [webReady, setWebReady] = useState(false);
  const [fontsLoaded, fontError] = useFonts({
    Shojumaru: Shojumaru_400Regular,
  });

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreenNative.hideAsync().catch(() => { });
      const minTimer = setTimeout(() => setSplashMinDone(true), 1450);
      const maxTimer = setTimeout(() => setShowSplash(false), 3200);
      return () => {
        clearTimeout(minTimer);
        clearTimeout(maxTimer);
      };
    }
  }, [fontsLoaded, fontError]);

  useEffect(() => {
    if (splashMinDone && webReady) {
      setShowSplash(false);
    }
  }, [splashMinDone, webReady]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#000' }}>
      <SafeAreaProvider>
        <StatusBar translucent backgroundColor="transparent" barStyle="light-content" />
        <AuthProvider>
          <KaizokuBridgeProvider>
            <KaizokuWebHost onWebReady={() => setWebReady(true)} />
            <PlayerErrorBoundary>
              <YouTubePlayerOverlay />
            </PlayerErrorBoundary>
            <UnifiedProfileMenu />
            <GlobalNotificationPopup />
            <AppUpdatePopup />
            <SplashScreen visible={showSplash} />
          </KaizokuBridgeProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
