import React, { useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { AmbientArtwork } from '../components/AmbientArtwork';
import {
  MobileBottomTabBar,
  MobileSearchOverlay,
  SiteHeader,
  ToastOverlay,
  useChrome,
} from '../components/SiteChrome';
import { useApp } from '../context/AppContext';
import { navigationRef } from './RootNavigation';
import { HomeScreen } from '../screens/HomeScreen';
import { TrendingScreen } from '../screens/TrendingScreen';
import { DiscoverScreen } from '../screens/DiscoverScreen';
import { ScheduleScreen } from '../screens/ScheduleScreen';
import { SearchScreen } from '../screens/SearchScreen';
import { InfoScreen } from '../screens/InfoScreen';
import {
  CommunityScreen,
  HistoryScreen,
  ProfileScreen,
} from '../screens/CommunityHistoryProfileScreens';

const Stack = createNativeStackNavigator();

export default function AppNavigator() {
  const { palette } = useApp();
  const { currentRoute, setCurrentRoute, expandMobileBar } = useChrome();

  const navTheme = {
    ...DefaultTheme,
    dark: palette.isDark,
    colors: {
      ...DefaultTheme.colors,
      primary: palette.primary,
      background: 'transparent',
      card: palette.card,
      text: palette.foreground,
      border: palette.border,
      notification: palette.destructive,
    },
  };

  const syncActiveRoute = useCallback(() => {
    try {
      const route = navigationRef.getCurrentRoute();
      if (route?.name) {
        setCurrentRoute(route.name);
        expandMobileBar();
      }
    } catch {
      // Navigator not yet mounted
    }
  }, [setCurrentRoute, expandMobileBar]);

  return (
    <View style={[styles.root, { backgroundColor: palette.background }]}>
      <AmbientArtwork />

      <NavigationContainer
        ref={navigationRef}
        theme={navTheme}
        onReady={syncActiveRoute}
        onStateChange={syncActiveRoute}
      >
        <Stack.Navigator
          initialRouteName="Home"
          screenOptions={{
            headerShown: false,
            animation: 'fade_from_bottom',
            contentStyle: { backgroundColor: 'transparent' },
          }}
        >
          <Stack.Screen name="Home" component={HomeScreen} />
          <Stack.Screen name="Trending" component={TrendingScreen} />
          <Stack.Screen name="Discover" component={DiscoverScreen} />
          <Stack.Screen name="Schedule" component={ScheduleScreen} />
          <Stack.Screen name="Community" component={CommunityScreen} />
          <Stack.Screen name="History" component={HistoryScreen} />
          <Stack.Screen name="Profile" component={ProfileScreen} />
          <Stack.Screen name="Search" component={SearchScreen} />
          <Stack.Screen name="Info" component={InfoScreen} />
        </Stack.Navigator>
      </NavigationContainer>

      <SiteHeader showBack={currentRoute !== 'Home'} />
      <MobileBottomTabBar />
      <MobileSearchOverlay />
      <ToastOverlay />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
