import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Modal,
  Platform,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { View } from '@/components/Themed';
import PaywallContent, { PaywallLimits, PlanDisplay } from '@/components/paywall/PaywallContent';
import { PurchasesPackage } from 'react-native-purchases';
import {
  getOfferings,
  purchasePackage,
  restorePurchases,
  PRO_ENTITLEMENT_ID,
} from '@/services/revenueCatService';
import { useAuth } from '@/contexts/AuthContext';
import { useGame } from '@/contexts/GameContext';
import { useCurrency } from '@/contexts/CurrencyContext';
import { setProSince, setProTrigger } from '@/services/firebaseService';
import { track } from '@/services/usageEvents';
import { FREE_SAVED_CAP, PRO_SAVED_CAP } from '@/services/savedPlayersService';
import { FREE_HISTORY_LIMIT, FREE_PLAYER_CAP, PRO_PLAYER_CAP } from '@/utils/tierLimits';
import { contentWidth } from '@/constants/Layout';
import { countedGames } from '@/utils/tableStats';
import {
  PaywallTrigger,
  paywallHeadline,
  paywallLabel,
  proTriggerId,
} from '@/utils/paywallTrigger';
import type { PlanKey } from '@/utils/paywallPricing';

// ---------------------------------------------------------------------------
// Types and helpers
// ---------------------------------------------------------------------------

interface PaywallModalProps {
  visible: boolean;
  onClose: () => void;
  /** What sent the user here; undefined is a general upsell. */
  trigger?: PaywallTrigger;
}

type Offerings = Record<PlanKey, PurchasesPackage | null>;
const EMPTY_OFFERINGS: Offerings = { monthly: null, annual: null, lifetime: null };

const LIMITS: PaywallLimits = {
  freeSaved: FREE_SAVED_CAP,
  proSaved: PRO_SAVED_CAP,
  freePlayers: FREE_PLAYER_CAP,
  proPlayers: PRO_PLAYER_CAP,
  freeHistory: FREE_HISTORY_LIMIT,
};

/** Store-currency per-month figure; null when it cannot be produced. */
function perMonthString(pkg: PurchasesPackage | null): string | null {
  const product = pkg?.product;
  if (!product) return null;
  if (product.pricePerMonthString) return product.pricePerMonthString;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: product.currencyCode,
    }).format(product.price / 12);
  } catch {
    return null;
  }
}

function toDisplay(pkg: PurchasesPackage | null, plan: PlanKey): PlanDisplay | null {
  const product = pkg?.product;
  if (!product?.priceString) return null;
  return {
    priceString: product.priceString,
    price: product.price,
    pricePerMonthString: plan === 'annual' ? perMonthString(pkg) : product.pricePerMonthString ?? null,
  };
}

// ---------------------------------------------------------------------------
// PaywallModal
// ---------------------------------------------------------------------------

export default function PaywallModal({ visible, onClose, trigger }: PaywallModalProps) {
  const { user, refreshEntitlements, lapsed, trialExpired } = useAuth();
  const { games } = useGame();
  const { currency } = useCurrency();
  const { width: windowWidth } = useWindowDimensions();

  const [selectedPeriod, setSelectedPeriod] = useState<PlanKey>('annual');
  const [offerings, setOfferings] = useState<Offerings>(EMPTY_OFFERINGS);
  const [offeringsState, setOfferingsState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const completed = games.filter((g) => g.status === 'completed');
  const liveLabel = paywallLabel(lapsed, trialExpired);
  const liveHeadline = paywallHeadline(trigger, countedGames(completed, currency).length);

  // Callers clear their trigger when the modal closes, and Modal keeps rendering
  // children while it slides out: keep showing what was last shown while visible.
  const shown = useRef({ label: liveLabel, headline: liveHeadline });
  if (visible) shown.current = { label: liveLabel, headline: liveHeadline };

  // Usage events: one `paywall_shown` per opening and, unless a purchase or restore happened
  // during it, one `paywall_dismissed` on close. The trigger id is captured when it opens
  // because callers clear `trigger` as they close.
  const opening = useRef<{ trigger: string; converted: boolean } | null>(null);
  useEffect(() => {
    if (visible && !opening.current) {
      const id = proTriggerId(trigger);
      opening.current = { trigger: id, converted: false };
      track('paywall_shown', { trigger: id });
    } else if (!visible && opening.current) {
      const { trigger: id, converted } = opening.current;
      opening.current = null;
      if (!converted) track('paywall_dismissed', { trigger: id });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a visibility change opens or closes
  }, [visible]);

  // Reset on open
  useEffect(() => {
    if (!visible) return;
    setError('');
    setSelectedPeriod('annual');
  }, [visible]);

  // Fetch offerings when the modal opens or the user retries
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setOfferingsState('loading');
    (async () => {
      try {
        const result = await getOfferings();
        const pkgs = result?.current?.availablePackages ?? [];
        const find = (type: string, word: string) =>
          pkgs.find((p) => p.packageType === type || p.product.identifier.includes(word)) ?? null;
        const next: Offerings = {
          monthly: find('MONTHLY', 'monthly'),
          annual: find('ANNUAL', 'annual'),
          lifetime: find('LIFETIME', 'lifetime'),
        };
        if (cancelled) return;
        if (!next.monthly && !next.annual && !next.lifetime) {
          setOfferings(EMPTY_OFFERINGS);
          setOfferingsState('failed');
        } else {
          setOfferings(next);
          setOfferingsState('ready');
        }
      } catch {
        if (cancelled) return;
        setOfferings(EMPTY_OFFERINGS);
        setOfferingsState('failed');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, attempt]);

  // The chosen plan may have no package (e.g. only monthly offered): fall back so a
  // plan with a package is always selected once offerings are ready.
  const effectiveSelected: PlanKey =
    offeringsState === 'ready' && !offerings[selectedPeriod]
      ? (['annual', 'monthly', 'lifetime'] as PlanKey[]).find((k) => offerings[k]) ?? selectedPeriod
      : selectedPeriod;
  const selectedPackage = offerings[effectiveSelected];

  const handlePurchase = useCallback(async () => {
    if (!selectedPackage) {
      setError('Unable to load pricing. Please check your connection and try again.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const customerInfo = await purchasePackage(selectedPackage);
      if (customerInfo) {
        if (opening.current) opening.current.converted = true;
        track('paywall_purchased', { trigger: opening.current?.trigger ?? proTriggerId(trigger) });
        if (user?.uid) {
          setProSince(user.uid).catch(err => console.warn('setProSince failed:', err));
          setProTrigger(user.uid, proTriggerId(trigger));
        }
        await refreshEntitlements(customerInfo.entitlements?.active?.[PRO_ENTITLEMENT_ID] !== undefined);
        onClose();
      }
      // null = user cancelled — stay on paywall
    } catch (err: any) {
      setError(err?.message ?? 'Purchase failed. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [selectedPackage, refreshEntitlements, onClose, user?.uid, trigger]);

  const handleRestore = useCallback(async () => {
    setRestoring(true);
    setError('');
    try {
      const customerInfo = await restorePurchases();
      if (customerInfo?.entitlements?.active?.[PRO_ENTITLEMENT_ID] !== undefined) {
        if (opening.current) opening.current.converted = true;
        track('paywall_restored', { trigger: opening.current?.trigger ?? proTriggerId(trigger) });
        if (user?.uid) {
          setProSince(user.uid).catch(err => console.warn('setProSince failed:', err));
        }
        await refreshEntitlements(true);
        onClose();
      } else {
        setError('No active Pro subscription found to restore.');
      }
    } catch {
      setError('Restore failed. Please try again.');
    } finally {
      setRestoring(false);
    }
  }, [refreshEntitlements, onClose, user?.uid, trigger]);

  const plans: Record<PlanKey, PlanDisplay | null> = {
    monthly: toDisplay(offerings.monthly, 'monthly'),
    annual: toDisplay(offerings.annual, 'annual'),
    lifetime: toDisplay(offerings.lifetime, 'lifetime'),
  };
  const sheetWidth = contentWidth(windowWidth);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={styles.overlay}>
          <View style={[styles.sheet, { width: sheetWidth, alignSelf: 'center' }]}>
            <View style={styles.sheetAccent} />
            <TouchableOpacity
              style={styles.dismissButton}
              onPress={onClose}
              accessibilityLabel="Close paywall"
            >
              <Ionicons name="close" size={22} color="rgba(255,255,255,0.5)" />
            </TouchableOpacity>
            <PaywallContent
              label={shown.current.label}
              headline={shown.current.headline}
              plans={plans}
              limits={LIMITS}
              offeringsState={offeringsState}
              selected={effectiveSelected}
              onSelect={setSelectedPeriod}
              onPurchase={handlePurchase}
              onRetry={() => setAttempt((n) => n + 1)}
              onRestore={handleRestore}
              purchasing={loading}
              restoring={restoring}
              error={error}
              os={Platform.OS}
              width={sheetWidth - 2}
            />
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#0A0A0A',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderColor: '#242424',
    overflow: 'hidden',
    maxHeight: '90%',
  },
  sheetAccent: {
    height: 1,
    backgroundColor: 'rgba(176,114,187,0.15)',
  },
  dismissButton: {
    alignSelf: 'flex-end',
    padding: 16,
    paddingBottom: 4,
  },
});
