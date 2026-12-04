import React from 'react';
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { PRIVACY_POLICY_URL, TERMS_URL } from '@/constants/Links';
import { annualSavePercent, renewalLine, type PlanKey } from '@/utils/paywallPricing';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PlanDisplay {
  /** Store-formatted billed price, e.g. "$10.99". */
  priceString: string;
  /** Raw price in the store currency. */
  price: number;
  /** Store-currency per-month figure, null when it cannot be produced. */
  pricePerMonthString: string | null;
}

/** Numbers shown in the Free vs Pro table. The caller reads them from the cap constants. */
export interface PaywallLimits {
  freeSaved: number;
  proSaved: number;
  freePlayers: number;
  proPlayers: number;
  freeHistory: number;
}

export interface PaywallContentProps {
  label: string;
  headline: string;
  plans: Record<PlanKey, PlanDisplay | null>;
  limits: PaywallLimits;
  offeringsState: 'loading' | 'ready' | 'failed';
  selected: PlanKey;
  onSelect: (k: PlanKey) => void;
  onPurchase: () => void;
  onRetry: () => void;
  onRestore: () => void;
  purchasing: boolean;
  restoring: boolean;
  error: string;
  os: string;
  width: number;
}

// Muted text on the canvas: never below #8A8A8A (5.73:1 on #0A0A0A).
const MUTED = '#8A8A8A';
const MONO = Platform.select({
  ios: 'SpaceMono',
  android: 'SpaceMono',
  default: 'monospace',
}) as string;

const PLAN_NAMES: Record<PlanKey, string> = {
  monthly: 'Monthly',
  annual: 'Annual',
  lifetime: 'Lifetime',
};
const PLAN_ORDER: PlanKey[] = ['monthly', 'annual', 'lifetime'];

// ---------------------------------------------------------------------------
// Table
// ---------------------------------------------------------------------------

type Cell = { text: string } | { check: true } | { dash: true };

interface TableRow {
  id: string;
  label: string;
  free: Cell;
  pro: Cell;
  a11y: string;
}

function buildRows(l: PaywallLimits): TableRow[] {
  return [
    {
      id: 'saved',
      label: 'Saved players',
      free: { text: String(l.freeSaved) },
      pro: { text: String(l.proSaved) },
      a11y: `Saved players, free ${l.freeSaved}, Pro ${l.proSaved}`,
    },
    {
      id: 'players',
      label: 'Players a game',
      free: { text: String(l.freePlayers) },
      pro: { text: String(l.proPlayers) },
      a11y: `Players a game, free ${l.freePlayers}, Pro ${l.proPlayers}`,
    },
    {
      id: 'history',
      label: 'Past games',
      free: { text: `Last ${l.freeHistory}` },
      pro: { text: 'All' },
      a11y: `Past games, free last ${l.freeHistory}, Pro all`,
    },
    {
      id: 'stats',
      label: 'Player stats',
      free: { text: 'Basic' },
      pro: { text: 'All' },
      a11y: 'Player stats, free basic, Pro all',
    },
    { id: 'csv', label: 'CSV export', free: { dash: true }, pro: { check: true }, a11y: 'CSV export, Pro only' },
    {
      id: 'bulk',
      label: 'Bulk manage players',
      free: { dash: true },
      pro: { check: true },
      a11y: 'Bulk manage players, Pro only',
    },
  ];
}

function CellView({ cell, pro }: { cell: Cell; pro: boolean }) {
  if ('check' in cell) {
    return <Ionicons name="checkmark" size={18} color={Colors.dark.purp} />;
  }
  if ('dash' in cell) {
    return <Text style={[styles.cellText, styles.cellFree]}>{'—'}</Text>;
  }
  return <Text style={[styles.cellText, pro ? styles.cellPro : styles.cellFree]}>{cell.text}</Text>;
}

/** Today's column widths; a column widens past them only to fit its longest value. */
export const FREE_MIN_WIDTH = 72;
export const PRO_MIN_WIDTH = 56;
const CELL_PAD = 8;

/** Width for a value column: the minimum, or the widest measured value plus padding (bug-645). */
export function fitColumnWidth(min: number, measured: number[]): number {
  if (measured.length === 0) return min;
  return Math.max(min, Math.ceil(Math.max(0, ...measured)) + CELL_PAD);
}

type Col = 'free' | 'pro';

function cellTexts(rows: TableRow[], col: Col): string[] {
  const out = new Set<string>();
  for (const row of rows) {
    const cell = row[col];
    if ('text' in cell) out.add(cell.text);
    else if ('dash' in cell) out.add('—');
  }
  return [...out];
}

function FeatureTable({ limits }: { limits: PaywallLimits }) {
  const rows = buildRows(limits);
  // Natural (unwrapped) widths of each column's values, from hidden one-line copies.
  const [measured, setMeasured] = React.useState<Record<Col, Record<string, number>>>({ free: {}, pro: {} });
  const onMeasure = React.useCallback((col: Col, key: string, width: number) => {
    setMeasured((m) => (m[col][key] === width ? m : { ...m, [col]: { ...m[col], [key]: width } }));
  }, []);
  const freeWidth = fitColumnWidth(FREE_MIN_WIDTH, Object.values(measured.free));
  const proWidth = fitColumnWidth(PRO_MIN_WIDTH, Object.values(measured.pro));
  const measurers: { col: Col; text: string; style: any }[] = [
    { col: 'free', text: 'FREE', style: styles.colHead },
    { col: 'pro', text: 'PRO', style: styles.colHead },
    ...cellTexts(rows, 'free').map((text) => ({ col: 'free' as Col, text, style: [styles.cellText, styles.cellFree] })),
    ...cellTexts(rows, 'pro').map((text) => ({ col: 'pro' as Col, text, style: [styles.cellText, styles.cellPro] })),
  ];
  return (
    <View style={styles.table}>
      <View
        testID="paywall-measure"
        style={styles.measureLayer}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {measurers.map(({ col, text, style }) => (
          <Text
            key={`${col}-${text}`}
            testID={`paywall-measure-${col}-${text}`}
            numberOfLines={1}
            style={[style, styles.measureText]}
            onLayout={(e) => onMeasure(col, text, e.nativeEvent.layout.width)}
          >
            {text}
          </Text>
        ))}
      </View>
      <View style={styles.tableHeader} accessible={false}>
        <View style={styles.rowLabelCol} />
        <Text testID="paywall-free-head" style={[styles.colHead, styles.colFree, { width: freeWidth }]}>FREE</Text>
        <Text testID="paywall-pro-head" style={[styles.colHead, styles.colPro, { width: proWidth, color: Colors.dark.purp }]}>PRO</Text>
      </View>
      {rows.map((row) => (
        <View
          key={row.id}
          testID={`row-${row.id}`}
          accessible
          accessibilityLabel={row.a11y}
          style={styles.tableRow}
        >
          <Text style={styles.rowLabel}>{row.label}</Text>
          <View testID={`paywall-free-${row.id}`} style={[styles.cell, styles.colFree, { width: freeWidth }]}>
            <CellView cell={row.free} pro={false} />
          </View>
          <View testID={`paywall-pro-${row.id}`} style={[styles.cell, styles.colPro, { width: proWidth }]}>
            <CellView cell={row.pro} pro />
          </View>
        </View>
      ))}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Plan card
// ---------------------------------------------------------------------------

function subLine(plan: PlanKey, d: PlanDisplay): string {
  if (plan === 'monthly') return 'Billed monthly';
  if (plan === 'lifetime') return 'Pay once';
  return d.pricePerMonthString ? `Billed yearly · ${d.pricePerMonthString}/mo` : 'Billed yearly';
}

function PlanCard({
  plan,
  display,
  selected,
  savePercent,
  onSelect,
}: {
  plan: PlanKey;
  display: PlanDisplay;
  selected: boolean;
  savePercent: number | null;
  onSelect: (k: PlanKey) => void;
}) {
  const perUnit = plan === 'monthly' ? ' per month' : plan === 'annual' ? ' per year' : '';
  const a11y =
    plan === 'lifetime'
      ? `Lifetime, ${display.priceString}, one payment`
      : `${PLAN_NAMES[plan]}, ${display.priceString}${perUnit}` +
        (plan === 'annual' && savePercent ? `, save ${savePercent}%` : '');
  return (
    <Pressable
      testID={`plan-${plan}`}
      onPress={() => onSelect(plan)}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={a11y}
      style={[styles.planCard, selected && styles.planCardSelected]}
    >
      <View style={[styles.radio, selected && styles.radioSelected]}>
        {selected && <View style={styles.radioDot} />}
      </View>
      <View style={styles.planMid}>
        <Text style={styles.planName}>{PLAN_NAMES[plan]}</Text>
        <Text style={styles.planSub} numberOfLines={1}>
          {subLine(plan, display)}
        </Text>
      </View>
      <Text style={styles.planPrice}>{display.priceString}</Text>
      {plan === 'annual' && savePercent ? (
        <View style={styles.savePill}>
          <Text style={styles.savePillText}>{`Save ${savePercent}%`}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// PaywallContent
// ---------------------------------------------------------------------------

export default function PaywallContent({
  label,
  headline,
  plans,
  limits,
  offeringsState,
  selected,
  onSelect,
  onPurchase,
  onRetry,
  onRestore,
  purchasing,
  restoring,
  error,
  os,
  width,
}: PaywallContentProps) {
  const ready = offeringsState === 'ready';
  const selectedPlan = plans[selected];
  const canBuy = ready && selectedPlan != null && !purchasing;
  const savePercent = annualSavePercent(plans.monthly?.price ?? null, plans.annual?.price ?? null);
  const renewal = ready ? renewalLine(selected, selectedPlan?.priceString ?? null, os) : null;

  return (
    <View style={[styles.column, { width }]}>
      <ScrollView
        style={styles.topScroll}
        contentContainerStyle={styles.topContent}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.headline}>{headline}</Text>
        <FeatureTable limits={limits} />
      </ScrollView>

      <View style={styles.bottom}>
        {offeringsState === 'loading' && (
          <View style={styles.plansPlaceholder}>
            <ActivityIndicator color={Colors.dark.purp} />
          </View>
        )}
        {offeringsState === 'failed' && (
          <View style={styles.plansPlaceholder}>
            <Text style={styles.unavailable}>Prices unavailable</Text>
            <Pressable
              testID="retry"
              onPress={onRetry}
              accessibilityRole="button"
              accessibilityLabel="Try again"
              hitSlop={8}
              style={styles.retryButton}
            >
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        )}
        {ready && (
          <View style={styles.plans}>
            {PLAN_ORDER.map((k) => {
              const d = plans[k];
              return d ? (
                <PlanCard
                  key={k}
                  plan={k}
                  display={d}
                  selected={selected === k}
                  savePercent={savePercent}
                  onSelect={onSelect}
                />
              ) : null;
            })}
          </View>
        )}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Pressable
          testID="get-pro"
          onPress={() => {
            if (canBuy) onPurchase();
          }}
          disabled={!canBuy}
          accessibilityRole="button"
          accessibilityLabel="Get Pro"
          accessibilityState={{ disabled: !canBuy }}
          style={[styles.cta, !canBuy && !purchasing && styles.ctaDisabled]}
        >
          {purchasing ? (
            <ActivityIndicator color={Colors.dark.textPrimary} />
          ) : (
            <Text style={styles.ctaText}>Get Pro</Text>
          )}
        </Pressable>

        {renewal ? <Text style={styles.renewal}>{renewal}</Text> : null}

        <View style={styles.footer}>
          <Pressable
            onPress={onRestore}
            disabled={restoring}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Restore purchases"
          >
            {restoring ? (
              <ActivityIndicator size="small" color={MUTED} />
            ) : (
              <Text style={styles.footerLink}>Restore</Text>
            )}
          </Pressable>
          <Text style={styles.footerDot}>{'·'}</Text>
          <Text
            style={styles.footerLink}
            onPress={() => Linking.openURL(TERMS_URL).catch(() => {})}
            accessibilityRole="link"
            suppressHighlighting
          >
            Terms
          </Text>
          <Text style={styles.footerDot}>{'·'}</Text>
          <Text
            style={styles.footerLink}
            onPress={() => Linking.openURL(PRIVACY_POLICY_URL).catch(() => {})}
            accessibilityRole="link"
            suppressHighlighting
          >
            Privacy
          </Text>
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  column: {
    flexShrink: 1,
    backgroundColor: 'transparent',
  },
  topScroll: {
    flexShrink: 1,
  },
  topContent: {
    paddingHorizontal: 24,
    paddingBottom: 16,
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 2,
    color: Colors.dark.purp,
    backgroundColor: 'transparent',
    marginBottom: 8,
  },
  headline: {
    fontSize: 26,
    fontWeight: '700',
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
    marginBottom: 20,
  },

  // Table
  table: {
    backgroundColor: '#1A1A1A',
    borderWidth: 1,
    borderColor: '#2A2A2A',
    borderRadius: 12,
    overflow: 'hidden',
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: 'transparent',
  },
  rowLabelCol: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  colHead: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 2,
    color: MUTED,
    textAlign: 'center',
    backgroundColor: 'transparent',
  },
  // Widths are set inline from fitColumnWidth (FREE_MIN_WIDTH / PRO_MIN_WIDTH are the minimums).
  colFree: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  // Hidden one-line copies of the values, measured to size the FREE / PRO columns.
  measureLayer: { position: 'absolute', top: 0, left: 0, right: 0, opacity: 0, backgroundColor: 'transparent' },
  measureText: { position: 'absolute', left: 0, top: 0 },
  colPro: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 42,
    paddingHorizontal: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#2A2A2A',
    backgroundColor: 'transparent',
  },
  rowLabel: {
    flex: 1,
    fontSize: 14,
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
  },
  cell: {
    backgroundColor: 'transparent',
  },
  cellText: {
    fontSize: 14,
    fontFamily: MONO,
    textAlign: 'center',
    backgroundColor: 'transparent',
  },
  cellFree: { color: MUTED },
  cellPro: { color: Colors.dark.purp, fontWeight: '700' },

  // Bottom (pinned)
  bottom: {
    paddingHorizontal: 24,
    paddingTop: 4,
    paddingBottom: 28,
    backgroundColor: 'transparent',
  },
  plans: {
    gap: 8,
    marginBottom: 14,
    backgroundColor: 'transparent',
  },
  plansPlaceholder: {
    height: 120,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
    backgroundColor: 'transparent',
  },
  unavailable: {
    fontSize: 15,
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
  },
  retryButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  retryText: {
    fontSize: 14,
    color: Colors.dark.purp,
    textDecorationLine: 'underline',
  },
  planCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1A1A1A',
    borderWidth: 1,
    borderColor: '#2A2A2A',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    minHeight: 56,
  },
  planCardSelected: {
    backgroundColor: '#1E1520',
    borderColor: Colors.dark.purp,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: MUTED,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
    backgroundColor: 'transparent',
  },
  radioSelected: { borderColor: Colors.dark.purp },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: Colors.dark.purp,
  },
  planMid: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  planName: {
    fontSize: 16,
    fontWeight: '600',
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
  },
  planSub: {
    fontSize: 12,
    color: MUTED,
    marginTop: 2,
    backgroundColor: 'transparent',
  },
  planPrice: {
    fontSize: 17,
    fontFamily: MONO,
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
  },
  savePill: {
    position: 'absolute',
    top: -9,
    right: 12,
    backgroundColor: '#B072BB',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  savePillText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
    backgroundColor: 'transparent',
  },
  error: {
    fontSize: 13,
    color: Colors.dark.danger ?? '#FF3B5C',
    textAlign: 'center',
    marginBottom: 10,
    backgroundColor: 'transparent',
  },
  cta: {
    height: 52,
    borderRadius: 12,
    backgroundColor: Colors.dark.purp,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaDisabled: { opacity: 0.4 },
  ctaText: {
    fontSize: 17,
    fontWeight: '700',
    color: '#FFFFFF',
    backgroundColor: 'transparent',
  },
  renewal: {
    fontSize: 11,
    color: MUTED,
    textAlign: 'center',
    marginTop: 10,
    backgroundColor: 'transparent',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 12,
    backgroundColor: 'transparent',
  },
  footerLink: {
    fontSize: 12,
    color: Colors.dark.textSecondary,
    backgroundColor: 'transparent',
  },
  footerDot: {
    fontSize: 12,
    color: MUTED,
    backgroundColor: 'transparent',
  },
});
