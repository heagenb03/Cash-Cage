import React, { useState, useCallback, useRef } from 'react';
import {
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Linking,
  TextInput,
  ActivityIndicator,
  Alert,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { track } from '@/services/usageEvents';
import { Text, View } from '@/components/Themed';
import HudSectionHeader from '@/components/HudSectionHeader';
import NotificationSettings from '@/components/settings/NotificationSettings';
import ModalButton from '@/components/ModalButton';
import PaywallModal from '@/components/PaywallModal';
import AppModal, { appModalStyles } from '@/components/AppModal';
import {
  updateUserPassword,
  reauthenticateUser,
  callDeleteUserData,
  isAccountGone,
  linkGoogleCredential,
  linkAppleCredential,
} from '@/services/firebaseService';
import { getCustomerManagementURL } from '@/services/revenueCatService';
import { useAuth } from '@/contexts/AuthContext';
import { purgeAccountLocalData } from '@/services/accountKeys';
import { useCurrency } from '@/contexts/CurrencyContext';
import { useGame } from '@/contexts/GameContext';
import CurrencyPickerModal from '@/components/CurrencyPickerModal';
import CashUnitPickerModal from '@/components/CashUnitPickerModal';
import SettlementModeDefaultPicker from '@/components/SettlementModeDefaultPicker';
import TolerancePickerModal from '@/components/TolerancePickerModal';
import { useGameDefaults } from '@/contexts/GameDefaultsContext';
import { resolveCashUnit, EXACT_CASH_UNIT } from '@/constants/CashUnits';
import { resolveTolerance, EXACT_TOLERANCE } from '@/constants/Tolerances';
import { CurrencyCode } from '@/constants/Currencies';
import { SUPPORT_EMAIL } from '@/constants/Links';
import { getTrialLabel } from '@/utils/trialUtils';
import { runAccountDeletion } from '@/utils/accountDeletion';
import { signOutBody } from '@/utils/signOutCopy';
import { SyncService } from '@/services/syncService';
import { getSavedPlayers } from '@/services/savedPlayersService';
import { shareCsvFile } from '@/services/csvShareService';
import { exportOutcomeAlert, performExport } from '@/utils/csvExport';
import type { PaywallTrigger } from '@/utils/paywallTrigger';
import { useOAuthPrompt, isOAuthCancel } from '@/hooks/useOAuthPrompt';
import { isValidNumericInput } from '@/utils/validationUtils';
import { applyCurrencySelection, canChangeCurrency } from '@/utils/currencyChangeGate';
import { currencyRowLabel } from '@/utils/currencyFormat';
import Colors from '@/constants/Colors';
import {
  APPCHECK_SIGNIN_MESSAGE,
  appCheckUpdateMessage,
  isAuthAppCheckError,
  isCallableAppCheckRefusal,
} from '@/utils/appCheckErrors';

/** Currency picker fade-out; a refusal alert raised sooner can be dropped by iOS. */
const PICKER_CLOSE_DELAY_MS = 350;

// ---------------------------------------------------------------------------
// Error message helper
// ---------------------------------------------------------------------------

function friendlyFirebaseError(err: any): string {
  const code: string = err?.code ?? '';
  // Only deleteUserData can raise this (link paths are Auth calls), so mapping here is safe.
  if (isCallableAppCheckRefusal(err)) return appCheckUpdateMessage();
  if (isAuthAppCheckError(code)) return APPCHECK_SIGNIN_MESSAGE;
  switch (code) {
    case 'auth/requires-recent-login':
      return 'Please sign out and sign back in, then try again.';
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Password is incorrect.';
    case 'auth/email-already-in-use':
      return 'That email address is already in use.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 8 characters.';
    case 'auth/network-request-failed':
      return 'Network error. Check your connection and try again.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/user-not-found':
    case 'auth/user-disabled':
      return 'Account not found or disabled. Please contact support.';
    case 'auth/credential-already-in-use':
    case 'auth/account-exists-with-different-credential':
      return 'That account is already linked to a different Cash Cage account.';
    case 'auth/provider-already-linked':
      return 'That provider is already connected.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

// ---------------------------------------------------------------------------
// Modal state types
// ---------------------------------------------------------------------------

type ActiveModal =
  | 'none'
  | 'editDefaultBuyIn'
  | 'changePassword'
  | 'signOutConfirm'
  | 'deleteAccountConfirm'
  | 'deleteAccountReauth';

// ---------------------------------------------------------------------------
// Settings Screen
// ---------------------------------------------------------------------------

export default function SettingsScreen() {
  const nav = useGuardedRouter();
  const { user, userDoc, isPro, isTrialing, trialDaysRemaining, signOut, reloadUser, beginAccountDeletion, cancelAccountDeletion, markAccountDeletionUnresolved } = useAuth();

  // Derive auth providers from the full list. Reading only `providerData[0]` is
  // unreliable: linking a provider (e.g. Google) appends an entry and Firebase
  // does not guarantee order, so a positional check can hide the Change Password
  // affordance from a linked account whose password credential still works.
  const providerIds = user?.providerData?.map((p) => p.providerId) ?? [];
  const hasPassword = providerIds.includes('password');

  const { promptGoogle, promptApple, googleReady, appleAvailable } = useOAuthPrompt();
  const [linkingProvider, setLinkingProvider] = useState<null | 'google' | 'apple'>(null);

  const handleLinkGoogle = useCallback(async () => {
    if (linkingProvider) return;
    setLinkingProvider('google');
    try {
      const idToken = await promptGoogle();
      await linkGoogleCredential(idToken);
      track('account_linked', { provider: 'google' });
      await reloadUser();
    } catch (err) {
      if (!isOAuthCancel(err)) {
        Alert.alert('Link failed', friendlyFirebaseError(err));
      }
    } finally {
      setLinkingProvider(null);
    }
  }, [linkingProvider, promptGoogle, reloadUser]);

  const handleLinkApple = useCallback(async () => {
    if (linkingProvider) return;
    setLinkingProvider('apple');
    try {
      const { identityToken } = await promptApple();
      await linkAppleCredential(identityToken);
      track('account_linked', { provider: 'apple' });
      await reloadUser();
    } catch (err) {
      if (!isOAuthCancel(err)) {
        Alert.alert('Link failed', friendlyFirebaseError(err));
      }
    } finally {
      setLinkingProvider(null);
    }
  }, [linkingProvider, promptApple, reloadUser]);

  const email = userDoc?.email || user?.email || '';

  // ---------------------------------------------------------------------------
  // Modal state
  // ---------------------------------------------------------------------------

  const { currency, currencyReady, setCurrency, meta, formatAmount } = useCurrency();
  const { games, stampCurrencyForChange, loading: gamesLoading, remoteSettled } = useGame();
  const currencyChangeReady = canChangeCurrency(gamesLoading, currencyReady, remoteSettled);
  const { defaultCashUnit, defaultSettlementMode, defaultTolerance, defaultBuyIn, setDefaultCashUnit, setDefaultSettlementMode, setDefaultTolerance, setDefaultBuyIn } =
    useGameDefaults();
  const [showCurrencyPicker, setShowCurrencyPicker] = useState(false);
  const [showRoundingPicker, setShowRoundingPicker] = useState(false);
  const [showModePicker, setShowModePicker] = useState(false);
  const [showTolerancePicker, setShowTolerancePicker] = useState(false);

  const [showPaywall, setShowPaywall] = useState(false);
  const [paywallTrigger, setPaywallTrigger] = useState<PaywallTrigger | undefined>(undefined);
  const exportingRef = useRef(false);

  const handleExportGames = async () => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    try {
      const uid = user?.uid;
      const outcome = await performExport({
        isPro,
        gamesLoading,
        remoteSettled,
        currencyReady,
        games,
        accountCurrency: currency,
        getSaved: async () => (uid ? getSavedPlayers(uid) : []),
        share: shareCsvFile,
        now: () => new Date(),
        log: console.error,
      });
      if (outcome === 'paywall') {
        setPaywallTrigger({ kind: 'export' });
        setShowPaywall(true);
        return;
      }
      if (outcome === 'shared') track('export_games');
      const alertCopy = exportOutcomeAlert(outcome);
      if (alertCopy) Alert.alert(alertCopy.title, alertCopy.message);
    } finally {
      exportingRef.current = false;
    }
  };
  const [activeModal, setActiveModal] = useState<ActiveModal>('none');
  const [storedUnsavedCount, setStoredUnsavedCount] = useState<number | null>(null);
  const signOutCountRequestRef = useRef(0);
  const gamesRef = useRef(games);
  gamesRef.current = games;
  const [modalLoading, setModalLoading] = useState(false);
  const [modalError, setModalError] = useState('');

  // Edit default buy-in
  const [buyInInput, setBuyInInput] = useState('');

  // Change password
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Delete account confirm
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');

  // Delete account reauth
  const [reauthPassword, setReauthPassword] = useState('');

  const openModal = useCallback((modal: ActiveModal) => {
    setModalError('');
    setModalLoading(false);

    // Pre-fill inputs
    if (modal === 'editDefaultBuyIn') setBuyInInput(defaultBuyIn && defaultBuyIn > 0 ? String(defaultBuyIn) : '');
    if (modal === 'changePassword') {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    }
    if (modal === 'deleteAccountConfirm') setDeleteConfirmInput('');
    if (modal === 'deleteAccountReauth') setReauthPassword('');
    if (modal === 'signOutConfirm') {
      // The count comes from storage (the upload ack stamps serverKnown only there); until
      // the read lands the dialog shows the state-based count, never a lower one.
      const requestId = ++signOutCountRequestRef.current;
      setStoredUnsavedCount(null);
      SyncService.loadUnsavedGameCount(gamesRef.current).then(count => {
        if (requestId === signOutCountRequestRef.current) setStoredUnsavedCount(count);
      });
    }

    setActiveModal(modal);
  }, [defaultBuyIn]);

  const closeModal = useCallback(() => {
    setActiveModal('none');
    setModalError('');
    setModalLoading(false);
    // Clear all sensitive state so passwords don't linger in memory
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setReauthPassword('');
  }, []);

  // ---------------------------------------------------------------------------
  // Action handlers
  // ---------------------------------------------------------------------------

  // Before switching: unstamped finished games get the OLD currency so their
  // amounts keep their meaning, and active games move to the NEW one. A failed
  // stamp must not block the change.
  // Until games have loaded and the currency is real the pick is refused with an
  // alert (the row is disabled then too; this covers a picker opened just before
  // readiness dropped). The alert waits for the picker's fade-out so iOS doesn't
  // drop it while the Modal is dismissing.
  const handleCurrencySelect = useCallback(async (code: CurrencyCode) => {
    await applyCurrencySelection(code, {
      ready: currencyChangeReady,
      current: currency as CurrencyCode,
      stamp: stampCurrencyForChange,
      setCurrency,
      alert: (title, message) => { setTimeout(() => Alert.alert(title, message), PICKER_CLOSE_DELAY_MS); },
      warn: console.warn,
    });
    // A refused pick (not ready) or the same currency changed nothing.
    if (currencyChangeReady && code !== currency) track('currency_changed');
  }, [currencyChangeReady, currency, stampCurrencyForChange, setCurrency]);

  const handleSaveDefaultBuyIn = useCallback(() => {
    const raw = buyInInput.trim();
    // Empty = explicit Off. Otherwise require a valid non-negative number.
    if (raw !== '' && !isValidNumericInput(raw)) {
      Alert.alert('Error', 'Please enter a valid numeric amount (digits and decimal point only) or leave it empty');
      return;
    }
    const n = raw === '' ? 0 : parseFloat(raw);
    if (isNaN(n) || n < 0) {
      Alert.alert('Error', 'Please enter a valid amount or leave it empty');
      return;
    }
    setDefaultBuyIn(n);
    if (n > 0) track('default_buyin_set', { where: 'settings' });
    closeModal();
  }, [buyInInput, setDefaultBuyIn, closeModal]);

  const handleChangePassword = useCallback(async () => {
    if (!currentPassword) {
      setModalError('Please enter your current password.');
      return;
    }
    if (!newPassword) {
      setModalError('Please enter a new password.');
      return;
    }
    if (newPassword.length < 8) {
      setModalError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setModalError('New passwords do not match.');
      return;
    }
    setModalLoading(true);
    setModalError('');
    try {
      await reauthenticateUser(email, currentPassword);
      await updateUserPassword(newPassword);
      closeModal();
    } catch (err: any) {
      setModalError(friendlyFirebaseError(err));
    } finally {
      setModalLoading(false);
    }
  }, [currentPassword, newPassword, confirmPassword, email, closeModal]);

  const handleSignOut = useCallback(async () => {
    setModalLoading(true);
    try {
      await signOut();
      // Navigation is handled by _layout.tsx AuthNavigator
    } catch (err: any) {
      setModalError(friendlyFirebaseError(err));
      setModalLoading(false);
    }
  }, [signOut]);

  // handleDeleteAccount must be defined before handleDeleteConfirm and
  // handleDeleteAccountWithReauth so they can include it in their deps.
  const handleDeleteAccount = useCallback(async () => {
    const uid = user?.uid;
    setModalLoading(true);
    setModalError('');
    try {
      // Stops the user-doc listener first (it would recreate the deleted doc), calls the
      // Cloud Function (recursive Firestore delete + server-side Auth delete), then signs out
      // locally (onAuthStateChanged does not fire for server-side deletions) and only then
      // clears this account's device copies, so no context rewrites them afterwards.
      await runAccountDeletion(uid, {
        begin: beginAccountDeletion,
        callDelete: callDeleteUserData,
        signOut,
        purge: purgeAccountLocalData,
        cancel: cancelAccountDeletion,
        accountGone: isAccountGone,
        unresolved: () => {
          if (uid) markAccountDeletionUnresolved(uid);
        },
      });
    } catch (err: any) {
      setModalError(friendlyFirebaseError(err));
      setModalLoading(false);
    }
  }, [signOut, user?.uid, beginAccountDeletion, cancelAccountDeletion, markAccountDeletionUnresolved]);

  const handleDeleteConfirm = useCallback(() => {
    if (deleteConfirmInput !== 'DELETE') return;
    closeModal();

    if (hasPassword) {
      // Email accounts require re-authentication before deletion
      openModal('deleteAccountReauth');
    } else {
      // Social sign-in: skip re-auth for Phase 1B
      // NOTE: Re-auth for Google/Apple requires additional implementation (Phase 1C)
      return handleDeleteAccount();
    }
  }, [deleteConfirmInput, hasPassword, closeModal, openModal, handleDeleteAccount]);

  const handleDeleteAccountWithReauth = useCallback(async () => {
    if (!reauthPassword) {
      setModalError('Please enter your password.');
      return;
    }
    setModalLoading(true);
    setModalError('');
    try {
      await reauthenticateUser(email, reauthPassword);
      await handleDeleteAccount();
    } catch (err: any) {
      setModalError(friendlyFirebaseError(err));
      setModalLoading(false);
    }
  }, [reauthPassword, email, handleDeleteAccount]);

  const handleHelpPress = useCallback(() => {
    const subject = 'Cash Cage Support Request';
    const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}`;
    Linking.openURL(mailto).catch((err) => {
      console.error('Failed to open email client:', err);
    });
  }, []);

  // Tap entries only. handleDeleteAccount has no tap path of its own (handleDeleteConfirm and
  // handleDeleteAccountWithReauth call it internally), so it stays unwrapped.
  const handleLinkGoogleOnce = useSingleFlight(handleLinkGoogle);
  const handleLinkAppleOnce = useSingleFlight(handleLinkApple);
  const handleCurrencySelectOnce = useSingleFlight(handleCurrencySelect);
  const handleSaveDefaultBuyInOnce = useSingleFlight(handleSaveDefaultBuyIn);
  const handleChangePasswordOnce = useSingleFlight(handleChangePassword);
  const handleSignOutOnce = useSingleFlight(handleSignOut);
  const handleDeleteConfirmOnce = useSingleFlight(handleDeleteConfirm);
  const handleDeleteAccountWithReauthOnce = useSingleFlight(handleDeleteAccountWithReauth);
  const handleHelpPressOnce = useSingleFlight(handleHelpPress);

  const handleAboutPress = useCallback(() => {
    nav.push('/(tabs)/(profile)/about' as any);
  }, [nav]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const roundingDefaultUnit = resolveCashUnit(defaultCashUnit, currency as CurrencyCode);
  const roundingDefaultLabel =
    roundingDefaultUnit === EXACT_CASH_UNIT ? 'Exact' : formatAmount(roundingDefaultUnit);
  const modeDefaultLabel = defaultSettlementMode === 'banker' ? 'Banker' : 'Direct';
  const resolvedToleranceDefault = resolveTolerance(defaultTolerance, currency as CurrencyCode);
  const toleranceDefaultLabel =
    resolvedToleranceDefault === EXACT_TOLERANCE ? 'Exact' : formatAmount(resolvedToleranceDefault);

  return (
    <View style={styles.container}>
      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent}>

        {/* Profile section */}
        <View style={styles.section}>
          <HudSectionHeader label="Profile" centered={true} />
          <View style={styles.menuCard}>
            {/* Email (read-only) */}
            <View style={styles.menuItem}>
              <View style={styles.menuItemLeft}>
                <Ionicons name="mail-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Email</Text>
              </View>
              <View style={styles.menuItemRight}>
                <Text style={styles.menuItemValue} numberOfLines={1}>
                  {email}
                </Text>
              </View>
            </View>

            <View style={styles.menuDivider} />

            {/* Saved Players */}
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => nav.push('/(tabs)/(profile)/saved-players' as any)}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="people-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Saved Players</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#666" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Game Defaults section */}
        <View style={styles.section}>
          <HudSectionHeader label="Game Defaults" centered={true} />
          <View style={styles.menuCard}>
            {/* Currency */}
            <TouchableOpacity
              style={[styles.menuItem, !currencyChangeReady && styles.menuItemDisabled]}
              onPress={() => setShowCurrencyPicker(true)}
              disabled={!currencyChangeReady}
              accessibilityState={{ disabled: !currencyChangeReady }}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="cash-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Currency</Text>
              </View>
              <View style={styles.menuItemRight}>
                <Text style={styles.menuItemValue}>{currencyRowLabel(meta)}</Text>
                <Ionicons name="chevron-forward" size={20} color="#666" />
              </View>
            </TouchableOpacity>

            <View style={styles.menuDivider} />

            {/* Settlement mode */}
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => setShowModePicker(true)}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="swap-horizontal" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Settlement Mode</Text>
              </View>
              <View style={styles.menuItemRight}>
                <Text style={styles.menuItemValue}>{modeDefaultLabel}</Text>
                <Ionicons name="chevron-forward" size={20} color="#666" />
              </View>
            </TouchableOpacity>

            <View style={styles.menuDivider} />

            {/* Default buy-in */}
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => openModal('editDefaultBuyIn')}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="cash-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Default Buy-In</Text>
              </View>
              <View style={styles.menuItemRight}>
                <Text style={styles.menuItemValue}>
                  {defaultBuyIn && defaultBuyIn > 0 ? formatAmount(defaultBuyIn) : 'Off'}
                </Text>
                <Ionicons name="chevron-forward" size={20} color="#666" />
              </View>
            </TouchableOpacity>

            <View style={styles.menuDivider} />

            {/* Rounding */}
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => setShowRoundingPicker(true)}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="options-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Rounding</Text>
              </View>
              <View style={styles.menuItemRight}>
                <Text style={styles.menuItemValue}>{roundingDefaultLabel}</Text>
                <Ionicons name="chevron-forward" size={20} color="#666" />
              </View>
            </TouchableOpacity>

            <View style={styles.menuDivider} />

            {/* Tolerance */}
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => setShowTolerancePicker(true)}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="git-compare-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Tolerance</Text>
              </View>
              <View style={styles.menuItemRight}>
                <Text style={styles.menuItemValue}>{toleranceDefaultLabel}</Text>
                <Ionicons name="chevron-forward" size={20} color="#666" />
              </View>
            </TouchableOpacity>
          </View>
        </View>

        {/* Notifications section (iOS only) */}
        {Platform.OS === 'ios' && user ? (
          <View style={styles.section}>
            <HudSectionHeader label="Notifications" centered={true} />
            <NotificationSettings uid={user.uid} games={games} />
          </View>
        ) : null}

        {/* Subscription section */}
        <View style={styles.section}>
          <HudSectionHeader label="Subscription" centered={true} />
          <View style={styles.menuCard}>
            {/* Current Plan */}
            <View style={styles.menuItem}>
              <View style={styles.menuItemLeft}>
                <Ionicons name="layers-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Current Plan</Text>
              </View>
              <View style={styles.menuItemRight}>
                <Text style={[
                  styles.menuItemValue,
                  isTrialing && styles.menuItemValueTrial,
                  isPro && !isTrialing && styles.menuItemValuePro,
                ]}>
                  {isTrialing ? `Trial \u2014 ${getTrialLabel(trialDaysRemaining)}` : isPro ? 'Pro' : 'Free'}
                </Text>
              </View>
            </View>

            <View style={styles.menuDivider} />

            {isPro && !isTrialing ? (
              /* Manage Subscription — opens RC management URL */
              <TouchableOpacity
                style={styles.menuItem}
                onPress={async () => {
                  const url = await getCustomerManagementURL();
                  Linking.openURL(url).catch(() => {});
                }}
                activeOpacity={0.7}
              >
                <View style={styles.menuItemLeft}>
                  <Ionicons name="card-outline" size={24} color="#B072BB" />
                  <Text style={styles.menuItemLabel}>Manage Subscription</Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color="#666" />
              </TouchableOpacity>
            ) : (
              /* Upgrade to Pro — opens RevenueCat paywall */
              <TouchableOpacity
                style={styles.menuItem}
                onPress={() => { setPaywallTrigger(undefined); setShowPaywall(true); }}
                activeOpacity={0.7}
              >
                <View style={styles.menuItemLeft}>
                  <Ionicons name="lock-open-outline" size={24} color="#B072BB" />
                  <Text style={[styles.menuItemLabel, styles.menuItemLabelPurple]}>
                    {isTrialing ? 'Upgrade Now' : 'Upgrade to Pro'}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={20} color="#B072BB" />
              </TouchableOpacity>
            )}
          </View>
        </View>

        {/* Account section */}
        <View style={styles.section}>
          <HudSectionHeader label="Account" centered={true} />
          <View style={styles.menuCard}>

            {/* Sign-in methods */}
            <View style={styles.menuItem}>
              <View style={styles.menuItemLeft}>
                <Ionicons name="mail-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Email &amp; Password</Text>
              </View>
              <View style={styles.menuItemRight}>
                <Text style={[styles.menuItemValue, hasPassword && styles.providerConnected]}>{hasPassword ? 'Connected' : 'Not connected'}</Text>
              </View>
            </View>

            <View style={styles.menuDivider} />

            {/* Google */}
            <View style={styles.menuItem}>
              <View style={styles.menuItemLeft}>
                <Ionicons name="logo-google" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Google</Text>
              </View>
              <View style={styles.menuItemRight}>
                {providerIds.includes('google.com') ? (
                  <Text style={[styles.menuItemValue, styles.providerConnected]}>Connected</Text>
                ) : linkingProvider === 'google' ? (
                  <ActivityIndicator size="small" color="#B072BB" />
                ) : (
                  <TouchableOpacity
                    onPress={handleLinkGoogleOnce}
                    disabled={!googleReady || !!linkingProvider}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.menuItemValue, styles.menuItemLabelPurple]}>Connect</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>

            {/* Apple — link only on iOS; on other platforms show the row only if already connected */}
            {(appleAvailable || providerIds.includes('apple.com')) && (
              <>
                <View style={styles.menuDivider} />
                <View style={styles.menuItem}>
                  <View style={styles.menuItemLeft}>
                    <Ionicons name="logo-apple" size={24} color="#B072BB" />
                    <Text style={styles.menuItemLabel}>Apple</Text>
                  </View>
                  <View style={styles.menuItemRight}>
                    {providerIds.includes('apple.com') ? (
                      <Text style={[styles.menuItemValue, styles.providerConnected]}>Connected</Text>
                    ) : linkingProvider === 'apple' ? (
                      <ActivityIndicator size="small" color="#B072BB" />
                    ) : (
                      <TouchableOpacity
                        onPress={handleLinkAppleOnce}
                        disabled={!!linkingProvider}
                        activeOpacity={0.7}
                      >
                        <Text style={[styles.menuItemValue, styles.menuItemLabelPurple]}>Connect</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              </>
            )}

            <View style={styles.menuDivider} />

            {/* Change Password — shown whenever a password credential exists,
                including linked accounts (email/password + Google/Apple). */}
            {hasPassword && (
              <>
                <TouchableOpacity
                  style={styles.menuItem}
                  onPress={() => openModal('changePassword')}
                  activeOpacity={0.7}
                >
                  <View style={styles.menuItemLeft}>
                    <Ionicons name="lock-closed-outline" size={24} color="#B072BB" />
                    <Text style={styles.menuItemLabel}>Change Password</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={20} color="#666" />
                </TouchableOpacity>
              </>
            )}

            {hasPassword && <View style={styles.menuDivider} />}

            {/* Sign Out */}
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => openModal('signOutConfirm')}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                {/* bug-690: log-out-outline's ink weight sits 1.25pt left of the icon column (measured on iPhone 16); optical nudge, layout unchanged */}
                <Ionicons
                  name="log-out-outline"
                  size={24}
                  color="#DE6170"
                  style={{ transform: [{ translateX: 1.25 }] }}
                />
                <Text style={[styles.menuItemLabel, styles.menuItemLabelDanger]}>Sign Out</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#666" />
            </TouchableOpacity>

            <View style={styles.menuDivider} />

            {/* Delete Account */}
            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => openModal('deleteAccountConfirm')}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="trash-outline" size={24} color="#DE6170" />
                <Text style={[styles.menuItemLabel, styles.menuItemLabelDanger]}>
                  Delete Account
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#666" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Other section */}
        <View style={styles.section}>
          <HudSectionHeader label="Other" centered={true} />
          <View style={styles.menuCard}>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={handleExportGames}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="share-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Export Games (CSV)</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#666" />
            </TouchableOpacity>

            <View style={styles.menuDivider} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => nav.push('/how-it-works' as any)}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="book-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>How It Works</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#666" />
            </TouchableOpacity>

            <View style={styles.menuDivider} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={handleHelpPressOnce}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="help-circle-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Contact Support</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#666" />
            </TouchableOpacity>

            <View style={styles.menuDivider} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={() => nav.push('/(tabs)/(profile)/report' as any)}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="chatbubble-ellipses-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>Send Feedback</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#666" />
            </TouchableOpacity>

            <View style={styles.menuDivider} />

            <TouchableOpacity
              style={styles.menuItem}
              onPress={handleAboutPress}
              activeOpacity={0.7}
            >
              <View style={styles.menuItemLeft}>
                <Ionicons name="information-circle-outline" size={24} color="#B072BB" />
                <Text style={styles.menuItemLabel}>About</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color="#666" />
            </TouchableOpacity>
          </View>
        </View>

      </ScrollView>

      {/* ------------------------------------------------------------------- */}
      {/* Modal: Default Buy-In                                                */}
      {/* ------------------------------------------------------------------- */}
      <AppModal visible={activeModal === 'editDefaultBuyIn'} onClose={closeModal}>
        <Ionicons name="cash-outline" size={32} color="#B072BB" style={styles.modalIcon} />
        <Text style={appModalStyles.title}>Default Buy-In</Text>
        <Text style={styles.modalSubtitle}>
          Auto-applied when adding players. Leave empty or 0 to turn off.
        </Text>

        <TextInput
          style={styles.textInput}
          value={buyInInput}
          onChangeText={setBuyInInput}
          placeholder="Amount"
          placeholderTextColor={Colors.dark.textMuted}
          keyboardType="decimal-pad"
        />

        <View style={styles.modalButtons}>
          <ModalButton title="Cancel" variant="cancel" onPress={closeModal} />
          <ModalButton title="Save" variant="confirm" onPress={handleSaveDefaultBuyInOnce} />
        </View>
      </AppModal>

      {/* ------------------------------------------------------------------- */}
      {/* Modal: Change Password                                               */}
      {/* ------------------------------------------------------------------- */}
      <AppModal visible={activeModal === 'changePassword'} onClose={closeModal}>
        <Ionicons
          name="lock-closed-outline"
          size={32}
          color="#B072BB"
          style={styles.modalIcon}
        />
        <Text style={appModalStyles.title}>Change Password</Text>

        <TextInput
          style={styles.textInput}
          value={currentPassword}
          onChangeText={setCurrentPassword}
          placeholder="Current password"
          placeholderTextColor={Colors.dark.textMuted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          editable={!modalLoading}
        />
        <TextInput
          style={styles.textInput}
          value={newPassword}
          onChangeText={setNewPassword}
          placeholder="New password"
          placeholderTextColor={Colors.dark.textMuted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          editable={!modalLoading}
        />
        <TextInput
          style={styles.textInput}
          value={confirmPassword}
          onChangeText={setConfirmPassword}
          placeholder="Confirm new password"
          placeholderTextColor={Colors.dark.textMuted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          editable={!modalLoading}
        />

        {modalError ? (
          <Text style={styles.modalError}>{modalError}</Text>
        ) : null}

        <View style={styles.modalButtons}>
          <ModalButton
            title="Cancel"
            variant="cancel"
            onPress={closeModal}
            disabled={modalLoading}
          />
          <ModalButton
            title={modalLoading ? 'Saving…' : 'Save'}
            variant="confirm"
            onPress={handleChangePasswordOnce}
            disabled={modalLoading || !currentPassword || !newPassword || !confirmPassword}
          />
        </View>
      </AppModal>

      {/* ------------------------------------------------------------------- */}
      {/* Modal: Sign Out Confirmation                                          */}
      {/* ------------------------------------------------------------------- */}
      <AppModal visible={activeModal === 'signOutConfirm'} onClose={closeModal}>
        <Ionicons
          name="log-out-outline"
          size={32}
          color="#DE6170"
          style={styles.modalIcon}
        />
        <Text style={appModalStyles.title}>Sign Out</Text>
        <Text style={styles.modalBody}>
          {signOutBody(email, storedUnsavedCount ?? SyncService.unsavedGameCount(games))}
        </Text>

        {modalError ? (
          <Text style={styles.modalError}>{modalError}</Text>
        ) : null}

        {modalLoading ? (
          <ActivityIndicator color="#B072BB" style={styles.modalSpinner} />
        ) : (
          <View style={styles.modalButtons}>
            <ModalButton title="Cancel" variant="cancel" onPress={closeModal} />
            <ModalButton
              title="Sign Out"
              variant="destructive"
              onPress={handleSignOutOnce}
            />
          </View>
        )}
      </AppModal>

      {/* ------------------------------------------------------------------- */}
      {/* Modal: Delete Account — Step 1 (Type DELETE confirmation)            */}
      {/* ------------------------------------------------------------------- */}
      <AppModal
        visible={activeModal === 'deleteAccountConfirm'}
        onClose={closeModal}
        dismissOnBackdrop={false}
      >
        <Ionicons
          name="warning-outline"
          size={32}
          color="#DE6170"
          style={styles.modalIcon}
        />
        <Text style={appModalStyles.title}>Delete Account</Text>
        <Text style={styles.modalBody}>
          This will permanently delete your account and all associated data. This action cannot be undone.
        </Text>
        <Text style={styles.modalSubtitle}>Type DELETE to confirm.</Text>

        <TextInput
          style={styles.textInput}
          value={deleteConfirmInput}
          onChangeText={setDeleteConfirmInput}
          placeholder="DELETE"
          placeholderTextColor={Colors.dark.textMuted}
          autoCapitalize="characters"
          autoCorrect={false}
        />

        <View style={styles.modalButtons}>
          <ModalButton title="Cancel" variant="cancel" onPress={closeModal} />
          <ModalButton
            title="Continue"
            variant="destructive"
            onPress={handleDeleteConfirmOnce}
            disabled={deleteConfirmInput !== 'DELETE'}
          />
        </View>
      </AppModal>

      {/* ------------------------------------------------------------------- */}
      {/* Modal: Delete Account — Step 2 (Re-authentication for email accounts)*/}
      {/* ------------------------------------------------------------------- */}
      <AppModal
        visible={activeModal === 'deleteAccountReauth'}
        onClose={closeModal}
        dismissOnBackdrop={false}
      >
        <Ionicons
          name="shield-checkmark-outline"
          size={32}
          color="#DE6170"
          style={styles.modalIcon}
        />
        <Text style={appModalStyles.title}>Confirm Identity</Text>
        <Text style={styles.modalBody}>
          For your security, please enter your password to continue.
        </Text>

        <TextInput
          style={[styles.textInput, styles.textInputDisabled]}
          value={email}
          editable={false}
          selectTextOnFocus={false}
        />
        <TextInput
          style={styles.textInput}
          value={reauthPassword}
          onChangeText={setReauthPassword}
          placeholder="Password"
          placeholderTextColor={Colors.dark.textMuted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          editable={!modalLoading}
        />

        {modalError ? (
          <Text style={styles.modalError}>{modalError}</Text>
        ) : null}

        {modalLoading ? (
          <ActivityIndicator color="#DE6170" style={styles.modalSpinner} />
        ) : (
          <View style={styles.modalButtons}>
            <ModalButton title="Cancel" variant="cancel" onPress={closeModal} />
            <ModalButton
              title="Delete Account"
              variant="destructive"
              onPress={handleDeleteAccountWithReauthOnce}
              disabled={!reauthPassword}
            />
          </View>
        )}
      </AppModal>

      <CurrencyPickerModal
        visible={showCurrencyPicker}
        currentCode={currency}
        onSelect={handleCurrencySelectOnce}
        onClose={() => setShowCurrencyPicker(false)}
      />

      <CashUnitPickerModal
        visible={showRoundingPicker}
        currentUnit={defaultCashUnit}
        currency={currency as CurrencyCode}
        onSelect={(unit) => { setDefaultCashUnit(unit); }}
        onClose={() => setShowRoundingPicker(false)}
      />

      <SettlementModeDefaultPicker
        visible={showModePicker}
        currentMode={defaultSettlementMode ?? 'optimal'}
        onSelect={(mode) => { setDefaultSettlementMode(mode); }}
        onClose={() => setShowModePicker(false)}
      />

      <TolerancePickerModal
        visible={showTolerancePicker}
        currentTolerance={defaultTolerance}
        currency={currency as CurrencyCode}
        onSelect={(tol) => { setDefaultTolerance(tol); }}
        onClose={() => setShowTolerancePicker(false)}
      />

      <PaywallModal
        visible={showPaywall}
        onClose={() => {
          setShowPaywall(false);
          setPaywallTrigger(undefined);
        }}
        trigger={paywallTrigger}
      />
    </View>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  menuItemDisabled: {
    opacity: 0.5,
  },
  container: {
    flex: 1,
    backgroundColor: '#0A0A0A',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  section: {
    marginBottom: 28,
    backgroundColor: 'transparent',
  },

  // Menu card
  menuCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.2)',
    overflow: 'hidden',
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 16,
    paddingHorizontal: 20,
    backgroundColor: 'transparent',
  },
  menuItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    backgroundColor: 'transparent',
    flex: 1,
  },
  menuItemRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '50%',
    backgroundColor: 'transparent',
  },
  menuItemLabel: {
    fontSize: 16,
    color: Colors.dark.textPrimary,
    fontWeight: '500',
    backgroundColor: 'transparent',
  },
  menuItemLabelDanger: {
    color: '#DE6170',
  },
  menuItemLabelPurple: {
    color: '#B072BB',
  },
  menuItemValue: {
    fontSize: 14,
    color: Colors.dark.textMuted,
    backgroundColor: 'transparent',
    flexShrink: 1,
  },
  menuItemValuePro: {
    color: '#B072BB',
    fontWeight: '600',
  },
  menuItemValueTrial: {
    color: '#FFB547',
    fontWeight: '600',
  },
  providerConnected: {
    color: '#00D66F',
  },
  menuDivider: {
    height: 1,
    backgroundColor: 'rgba(176,114,187,0.1)',
    marginHorizontal: 20,
  },

  // Modal shared
  modalIcon: {
    alignSelf: 'center',
    marginBottom: 12,
  },
  modalSubtitle: {
    fontSize: 13,
    color: 'rgba(255,255,255,0.5)',
    textAlign: 'center',
    marginBottom: 16,
    backgroundColor: 'transparent',
  },
  modalBody: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.7)',
    textAlign: 'center',
    marginBottom: 16,
    lineHeight: 20,
    backgroundColor: 'transparent',
  },
  modalError: {
    fontSize: 13,
    color: '#DE6170',
    textAlign: 'center',
    marginBottom: 12,
    backgroundColor: 'transparent',
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
    backgroundColor: 'transparent',
  },
  modalSpinner: {
    marginTop: 16,
  },

  // Text inputs
  textInput: {
    backgroundColor: '#0A0A0A',
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.3)',
    borderRadius: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
    fontSize: 15,
    color: Colors.dark.textPrimary,
    marginBottom: 12,
  },
  textInputDisabled: {
    color: 'rgba(255,255,255,0.4)',
    borderColor: 'rgba(255,255,255,0.1)',
  },
});
