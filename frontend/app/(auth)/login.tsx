import React, { useState, useRef } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { signInWithEmail, signInWithGoogleCredential, signInWithAppleCredential } from '@/services/firebaseService';
import { useOAuthPrompt, isOAuthCancel } from '@/hooks/useOAuthPrompt';
import Colors from '@/constants/Colors';
import { track } from '@/services/usageEvents';
import { APPCHECK_SIGNIN_MESSAGE, isAuthAppCheckError } from '@/utils/appCheckErrors';

export default function LoginScreen() {
  const nav = useGuardedRouter();
  const insets = useSafeAreaInsets();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [appleLoading, setAppleLoading] = useState(false);
  const signingIn = useRef(false);

  const { promptGoogle, promptApple, googleReady, appleAvailable } = useOAuthPrompt();

  const handleEmailSignIn = async () => {
    if (signingIn.current) return;
    if (!email.trim() || !password) {
      Alert.alert('Missing fields', 'Please enter your email and password.');
      return;
    }
    signingIn.current = true;
    setLoading(true);
    try {
      await signInWithEmail(email.trim().toLowerCase(), password);
      // Don't reset loading — AuthNavigator will unmount this screen
    } catch (err: any) {
      const message = friendlyAuthError(err.code);
      Alert.alert('Sign-in failed', message);
      setLoading(false);
      signingIn.current = false;
    }
  };

  const handleGoogleSignIn = async () => {
    if (signingIn.current) return;
    signingIn.current = true;
    setGoogleLoading(true);
    track('signup_submitted', { method: 'google' });
    try {
      const idToken = await promptGoogle();
      await signInWithGoogleCredential(idToken);
      // Don't reset loading on success — AuthNavigator unmounts this screen.
    } catch (err) {
      if (!isOAuthCancel(err)) {
        console.error('Google sign-in error:', err);
        Alert.alert(
          'Sign-in failed',
          isAuthAppCheckError((err as { code?: string })?.code ?? '')
            ? APPCHECK_SIGNIN_MESSAGE
            : 'Google sign-in could not be completed. Please try again.',
        );
      }
      setGoogleLoading(false);
      signingIn.current = false;
    }
  };

  const handleAppleSignIn = async () => {
    if (signingIn.current) return;
    if (!appleAvailable) {
      Alert.alert('Not available', 'Apple Sign-In is only available on iOS.');
      return;
    }
    signingIn.current = true;
    setAppleLoading(true);
    track('signup_submitted', { method: 'apple' });
    try {
      const { identityToken } = await promptApple();
      await signInWithAppleCredential(identityToken);
      // Don't reset loading on success — AuthNavigator unmounts this screen.
    } catch (err) {
      if (!isOAuthCancel(err)) {
        console.error('Apple sign-in error:', err);
        Alert.alert(
          'Sign-in failed',
          isAuthAppCheckError((err as { code?: string })?.code ?? '')
            ? APPCHECK_SIGNIN_MESSAGE
            : 'Apple sign-in could not be completed. Please try again.',
        );
      }
      setAppleLoading(false);
      signingIn.current = false;
    }
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Logo / branding */}
        <View style={styles.header}>
          <Text style={styles.logo}>CASH CAGE</Text>
          <View style={styles.logoDivider} />
        </View>

        {/* Email / Password form */}
        <View style={styles.form}>
          <View style={styles.inputGroup}>
            <Text style={styles.label}>Email</Text>
            <View style={styles.inputWrapper}>
              <TextInput
                style={styles.input}
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                placeholderTextColor={Colors.dark.textMuted}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                textContentType="emailAddress"
              />
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Password</Text>
            <View style={styles.passwordRow}>
              <View style={styles.inputWrapper}>
                <TextInput
                  style={[styles.input, styles.passwordInput]}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="••••••••"
                  placeholderTextColor={Colors.dark.textMuted}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="password"
                  textContentType="password"
                  onSubmitEditing={handleEmailSignIn}
                  returnKeyType="go"
                />
              </View>
              <TouchableOpacity
                style={styles.eyeButton}
                onPress={() => setShowPassword((v) => !v)}
                activeOpacity={0.6}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={20}
                  color="#666"
                />
              </TouchableOpacity>
            </View>
          </View>

          <TouchableOpacity
            style={styles.forgotPassword}
            onPress={() => nav.push('/(auth)/forgot-password' as any)}
            activeOpacity={0.6}
          >
            <Text style={styles.forgotPasswordText}>Forgot password?</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.primaryButton, loading && styles.buttonDisabled]}
            onPress={handleEmailSignIn}
            disabled={loading}
            activeOpacity={0.8}
          >
            {loading ? (
              <ActivityIndicator color="#0A0A0A" />
            ) : (
              <Text style={styles.primaryButtonText}>Sign In</Text>
            )}
          </TouchableOpacity>
        </View>

        {/* Divider */}
        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>or</Text>
          <View style={styles.dividerLine} />
        </View>

        {/* Social sign-in */}
        <View style={styles.socialButtons}>
          <TouchableOpacity
            style={[styles.socialButton, (googleLoading || !googleReady) && styles.buttonDisabled]}
            onPress={handleGoogleSignIn}
            disabled={googleLoading || !googleReady}
            activeOpacity={0.8}
          >
            {googleLoading ? (
              <ActivityIndicator color={Colors.dark.textPrimary} size="small" />
            ) : (
              <>
                <Ionicons name="logo-google" size={20} color={Colors.dark.textPrimary} />
                <Text style={styles.socialButtonText}>Continue with Google</Text>
              </>
            )}
          </TouchableOpacity>

          {appleAvailable && (
            <TouchableOpacity
              style={[styles.socialButton, appleLoading && styles.buttonDisabled]}
              onPress={handleAppleSignIn}
              disabled={appleLoading}
              activeOpacity={0.8}
            >
              {appleLoading ? (
                <ActivityIndicator color={Colors.dark.textPrimary} size="small" />
              ) : (
                <>
                  <Ionicons name="logo-apple" size={20} color={Colors.dark.textPrimary} />
                  <Text style={styles.socialButtonText}>Continue with Apple</Text>
                </>
              )}
            </TouchableOpacity>
          )}
        </View>

        {/* Sign-up link */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>Don't have an account? </Text>
          <TouchableOpacity
            onPress={() => nav.push('/(auth)/signup' as any)}
            activeOpacity={0.6}
          >
            <Text style={styles.footerLink}>Sign up</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function friendlyAuthError(code: string): string {
  if (isAuthAppCheckError(code)) return APPCHECK_SIGNIN_MESSAGE;
  switch (code) {
    case 'auth/invalid-email':
      return 'That email address is not valid.';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Incorrect email or password.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'No network connection. Please check your internet and try again.';
    default:
      return 'Sign-in failed. Please try again.';
  }
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0A0A0A',
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingBottom: 40,
  },
  header: {
    alignItems: 'center',
    marginTop: 48,
    marginBottom: 40,
  },
  logo: {
    fontSize: 36,
    fontWeight: 'bold',
    letterSpacing: 6,
    color: Colors.dark.textPrimary,
  },
  logoDivider: {
    width: 40,
    height: 3,
    borderRadius: 2,
    backgroundColor: '#B072BB',
    marginTop: 8,
    marginBottom: 12,
    shadowColor: '#B072BB',
    shadowOffset: { width: 0, height: 0 },
    shadowRadius: 8,
    shadowOpacity: 0.7,
  },
  form: {
    gap: 16,
  },
  inputGroup: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: '#AAAAAA',
    letterSpacing: 0.5,
  },
  inputWrapper: {
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    overflow: 'hidden',
  },
  input: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    color: Colors.dark.textPrimary,
  },
  passwordRow: {
    position: 'relative',
  },
  passwordInput: {
    paddingRight: 48,
  },
  eyeButton: {
    position: 'absolute',
    right: 14,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
  },
  forgotPassword: {
    alignSelf: 'flex-end',
    marginTop: -4,
  },
  forgotPasswordText: {
    fontSize: 13,
    color: '#B072BB',
  },
  primaryButton: {
    backgroundColor: '#B072BB',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 4,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  primaryButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0A0A0A',
    letterSpacing: 0.5,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 28,
    gap: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#2A2A2A',
  },
  dividerText: {
    fontSize: 13,
    color: Colors.dark.textMuted,
  },
  socialButtons: {
    gap: 12,
  },
  socialButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    paddingVertical: 14,
  },
  socialButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.dark.textPrimary,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 36,
  },
  footerText: {
    fontSize: 14,
    color: '#888',
  },
  footerLink: {
    fontSize: 14,
    fontWeight: '600',
    color: '#B072BB',
  },
});
