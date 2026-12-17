import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  updateProfile,
  reload,
} from 'firebase/auth';
import { auth } from '../firebase';

const AuthContext = createContext(null);

function serializeFirebaseUser(u) {
  if (!u || u.isAnonymous) return null;
  // Firebase v12 UserImpl stores displayName/photoURL/email on prototype getters,
  // so object spread alone can drop them across app reloads.
  const photoURL =
    u.photoURL ??
    u.reloadUserInfo?.photoUrl ??
    u.providerData?.find((p) => p?.photoURL)?.photoURL ??
    null;
  const displayName =
    u.displayName ??
    u.reloadUserInfo?.displayName ??
    u.providerData?.find((p) => p?.displayName)?.displayName ??
    null;
  return {
    ...u,
    uid: u.uid,
    email: u.email ?? null,
    displayName,
    photoURL,
    emailVerified: Boolean(u.emailVerified),
  };
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(serializeFirebaseUser(firebaseUser));
      setLoading(false);
    });
    return unsub;
  }, []);

  // ── Sign Up ──────────────────────────────────────────────────────────────
  const signUp = async (email, password, displayName) => {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    if (displayName) {
      await updateProfile(cred.user, { displayName });
    }
    const serialized = serializeFirebaseUser(cred.user);
    setUser(serialized);
    return serialized;
  };

  // ── Sign In ──────────────────────────────────────────────────────────────
  const signIn = async (email, password) => {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    const serialized = serializeFirebaseUser(cred.user);
    setUser(serialized);
    return serialized;
  };

  // ── Sign Out ─────────────────────────────────────────────────────────────
  const signOut = () => firebaseSignOut(auth);

  // ── Update Profile (name + photoURL) ─────────────────────────────────────
  // Call this after you've uploaded an avatar and got the download URL.
  const updateUserProfile = async ({ displayName, photoURL }) => {
    if (!auth.currentUser) return;
    await updateProfile(auth.currentUser, {
      ...(displayName !== undefined ? { displayName } : {}),
      ...(photoURL !== undefined ? { photoURL } : {}),
    });
    // Firebase doesn't automatically re-emit onAuthStateChanged after updateProfile,
    // so we reload the user and force a state update.
    await reload(auth.currentUser);
    setUser(serializeFirebaseUser(auth.currentUser));
  };

  return (
    <AuthContext.Provider value={{ user, loading, signIn, signUp, signOut, updateUserProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
