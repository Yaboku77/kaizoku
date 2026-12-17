import React, { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurView } from 'expo-blur';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { kaizoku_RADII } from '../../theme/kaizokuTheme';
import { SlidingPill } from '../ui/SlidingPill';

export function AuthModal() {
  const { authOpen, authTab, openAuth, closeAuth, openSettings, palette, showToast } = useApp();
  const { signIn, signUp } = useAuth() as {
    signIn: (email: string, pw: string) => Promise<any>;
    signUp: (email: string, pw: string, name: string) => Promise<any>;
  };

  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const onSubmit = async () => {
    setErrorMsg(null);
    if (!email.trim() || !password) {
      setErrorMsg('Please enter email and password.');
      return;
    }
    setLoading(true);
    try {
      if (authTab === 'signin') {
        await signIn(email.trim(), password);
        showToast('Signed in successfully', 'success');
      } else {
        await signUp(email.trim(), password, displayName.trim() || email.split('@')[0]);
        showToast('Account created!', 'success');
      }
      setPassword('');
      closeAuth();
    } catch (e: any) {
      setErrorMsg(e?.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      visible={authOpen}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={closeAuth}
    >
      <View style={styles.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={closeAuth} />
        <View
          style={[
            styles.dialog,
            { backgroundColor: palette.popover, borderColor: palette.glassStroke },
          ]}
        >
          <BlurView tint={palette.blurTint} intensity={46} style={StyleSheet.absoluteFillObject} />

          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Image
                source={require('../../../kaizoku.png')}
                style={{ width: 28, height: 28, borderRadius: 8 }}
              />
              <Text style={{ color: palette.foreground, fontSize: 16, fontWeight: '800' }}>
                Kaizoku Account
              </Text>
            </View>
            <TouchableOpacity
              onPress={closeAuth}
              style={[styles.closeBtn, { backgroundColor: palette.secondary }]}
            >
              <Ionicons name="close" size={18} color={palette.foreground} />
            </TouchableOpacity>
          </View>

          <SlidingPill
            fullWidth
            value={authTab}
            onChange={(t) => {
              setErrorMsg(null);
              openAuth(t as 'signin' | 'register');
            }}
            options={[
              { key: 'signin', label: 'Sign in' },
              { key: 'register', label: 'Register' },
            ]}
            style={{ marginBottom: 16 }}
          />

          <View style={{ gap: 12 }}>
            {authTab === 'register' && (
              <View style={{ gap: 5 }}>
                <Text style={{ color: palette.mutedForeground, fontSize: 12, fontWeight: '600' }}>
                  Display Name
                </Text>
                <TextInput
                  value={displayName}
                  onChangeText={setDisplayName}
                  placeholder="e.g. Zoro"
                  placeholderTextColor={palette.mutedForeground}
                  style={[
                    styles.input,
                    {
                      color: palette.foreground,
                      backgroundColor: palette.secondary,
                      borderColor: palette.border,
                    },
                  ]}
                />
              </View>
            )}

            <View style={{ gap: 5 }}>
              <Text style={{ color: palette.mutedForeground, fontSize: 12, fontWeight: '600' }}>
                Email
              </Text>
              <TextInput
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                placeholder="you@example.com"
                placeholderTextColor={palette.mutedForeground}
                style={[
                  styles.input,
                  {
                    color: palette.foreground,
                    backgroundColor: palette.secondary,
                    borderColor: palette.border,
                  },
                ]}
              />
            </View>

            <View style={{ gap: 5 }}>
              <Text style={{ color: palette.mutedForeground, fontSize: 12, fontWeight: '600' }}>
                Password
              </Text>
              <View
                style={[
                  styles.passWrap,
                  { backgroundColor: palette.secondary, borderColor: palette.border },
                ]}
              >
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPass}
                  placeholder="••••••••"
                  placeholderTextColor={palette.mutedForeground}
                  style={{ flex: 1, color: palette.foreground, fontSize: 14, height: '100%' }}
                />
                <TouchableOpacity onPress={() => setShowPass((v) => !v)}>
                  <Ionicons
                    name={showPass ? 'eye-off-outline' : 'eye-outline'}
                    size={18}
                    color={palette.mutedForeground}
                  />
                </TouchableOpacity>
              </View>
            </View>

            {errorMsg ? (
              <Text style={{ color: palette.destructive, fontSize: 12, fontWeight: '600' }}>
                {errorMsg}
              </Text>
            ) : null}

            <TouchableOpacity
              activeOpacity={0.85}
              onPress={onSubmit}
              disabled={loading}
              style={[styles.submitBtn, { backgroundColor: palette.primary }]}
            >
              {loading ? (
                <ActivityIndicator size="small" color={palette.primaryForeground} />
              ) : (
                <Text style={{ color: palette.primaryForeground, fontSize: 14, fontWeight: '800' }}>
                  {authTab === 'signin' ? 'Sign in' : 'Create Account'}
                </Text>
              )}
            </TouchableOpacity>
          </View>

          <View style={styles.orRow}>
            <View style={[styles.orLine, { backgroundColor: palette.border }]} />
            <Text style={{ color: palette.mutedForeground, fontSize: 12 }}>or</Text>
            <View style={[styles.orLine, { backgroundColor: palette.border }]} />
          </View>

          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => {
              closeAuth();
              openSettings('accounts');
            }}
            style={styles.alBtn}
          >
            <Text style={{ color: '#fff', fontSize: 14, fontWeight: '900' }}>AL</Text>
            <Text style={{ color: '#fff', fontSize: 13.5, fontWeight: '700' }}>
              Connect AniList Account
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 18,
  },
  dialog: {
    width: '100%',
    maxWidth: 420,
    borderRadius: kaizoku_RADII.dialog,
    borderWidth: 1,
    padding: 20,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  passWrap: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  submitBtn: {
    height: 46,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  orRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginVertical: 14,
  },
  orLine: {
    flex: 1,
    height: 1,
  },
  alBtn: {
    height: 46,
    borderRadius: 999,
    backgroundColor: '#02a9ff',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});
