import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Text, View } from '@/components/Themed';
import ModalButton from '@/components/ModalButton';
import Colors from '@/constants/Colors';
import { CurrencyCode, SUPPORTED_CURRENCIES } from '@/constants/Currencies';
import { createCurrencyFormatters } from '@/utils/currencyFormat';
import { formatShortDate, netBalanceDisplay } from '@/utils/formatUtils';
import { linkButtonLabel, olderGamesLabel } from '@/utils/linkFlow';
import {
  distinctGameCount,
  normalizePlayerName,
  type EntryRef,
  type LinkEntry,
  type LinkGroup,
} from '@/utils/linkPastGames';
import { outcomeOf } from '@/utils/tableStats';

const MUTED = 'rgba(255,255,255,0.5)';
const EVEN = 'rgba(255,255,255,0.6)';
// Header, subheader, footer, paddings and the sheet's own chrome around the list.
const CHROME = 260;

interface LinkPastGamesSheetProps {
  visible: boolean;
  onClose: () => void;
  targetName: string;
  groups: LinkGroup[];
  accountCurrency: string;
  busy: boolean;
  onConfirm: (refs: EntryRef[]) => void;
}

const refKey = (r: EntryRef): string => `${r.gameId}|${r.playerId}`;

const initialTicked = (groups: LinkGroup[], targetName: string): Set<string> => {
  const target = normalizePlayerName(targetName);
  const out = new Set<string>();
  const first = groups[0];
  if (first && first.key === target) first.entries.forEach((e) => out.add(refKey(e.ref)));
  return out;
};

type CheckState = 'all' | 'some' | 'none';

const stateOf = (entries: LinkEntry[], ticked: Set<string>): CheckState => {
  const n = entries.filter((e) => ticked.has(refKey(e.ref))).length;
  return n === 0 ? 'none' : n === entries.length ? 'all' : 'some';
};

function Check({
  state,
  onPress,
  label,
  testID,
}: {
  state: CheckState;
  onPress: () => void;
  label: string;
  testID: string;
}) {
  const icon =
    state === 'all' ? 'checkmark-circle' : state === 'some' ? 'remove-circle' : 'ellipse-outline';
  return (
    <TouchableOpacity
      onPress={onPress}
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: state === 'all' ? true : state === 'some' ? 'mixed' : false }}
      hitSlop={8}
      style={styles.check}
    >
      <Ionicons
        name={icon}
        size={24}
        color={state === 'none' ? 'rgba(255,255,255,0.35)' : Colors.dark.purp}
      />
    </TouchableOpacity>
  );
}

const netColor = (net: number): string => {
  const o = outcomeOf(net);
  return o === 'up' ? Colors.dark.success : o === 'down' ? Colors.dark.danger : EVEN;
};

export default function LinkPastGamesSheet({
  visible,
  onClose,
  targetName,
  groups,
  accountCurrency,
  busy,
  onConfirm,
}: LinkPastGamesSheetProps) {
  const { height } = useWindowDimensions();
  const [ticked, setTicked] = useState<Set<string>>(() => initialTicked(groups, targetName));
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  // Fresh selection every time the sheet opens. The initializer above covers the
  // first mount; this covers every later open.
  useEffect(() => {
    if (visible) {
      setTicked(initialTicked(groups, targetName));
      setExpanded(new Set());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const formatters = useMemo(() => {
    const cache = new Map<string, (n: number) => string>();
    const known = (c: string): CodeOrNull => (c in SUPPORTED_CURRENCIES ? (c as CurrencyCode) : null);
    return (code: string | undefined): ((n: number) => string) => {
      const use = (code && known(code)) || known(accountCurrency) || 'USD';
      let f = cache.get(use);
      if (!f) {
        f = createCurrencyFormatters(use).formatAmount;
        cache.set(use, f);
      }
      return f;
    };
  }, [accountCurrency]);

  const allEntries = useMemo(() => groups.flatMap((g) => g.entries), [groups]);
  const tickedRefs = allEntries.filter((e) => ticked.has(refKey(e.ref))).map((e) => e.ref);
  const n = distinctGameCount(tickedRefs);

  const toggle = (entries: LinkEntry[]) => {
    setTicked((prev) => {
      const next = new Set(prev);
      const allOn = entries.every((e) => next.has(refKey(e.ref)));
      entries.forEach((e) => (allOn ? next.delete(refKey(e.ref)) : next.add(refKey(e.ref))));
      return next;
    });
  };

  const toggleExpanded = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const listMax = Math.max(160, height * 0.9 - CHROME);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={styles.overlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityLabel="Close link past games"
          />
          <View style={styles.sheet}>
            <View style={styles.sheetAccent} />
            <View style={styles.header}>
              <Text style={styles.title}>Link past games</Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {`Pick the games ${targetName} played.`}
              </Text>
            </View>

            {groups.length === 0 ? (
              <Text style={styles.empty}>No unlinked past games.</Text>
            ) : (
              <ScrollView
                style={{ maxHeight: listMax, flexGrow: 0 }}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.list}
              >
                {groups.map((g) => {
                  const state = stateOf(g.entries, ticked);
                  const open = expanded.has(g.key);
                  const shown = g.entries.filter((e) => e.visible);
                  const hidden = g.entries.filter((e) => !e.visible);
                  const countText = `${g.gameCount} ${g.gameCount === 1 ? 'game' : 'games'}`;
                  return (
                    <View key={g.key} style={styles.card}>
                      <View style={styles.groupRow}>
                        <Check
                          state={state}
                          onPress={() => toggle(g.entries)}
                          label={`${g.displayName}, ${countText}`}
                          testID={`link-group-check-${g.key}`}
                        />
                        <TouchableOpacity
                          style={styles.groupTap}
                          onPress={() => toggleExpanded(g.key)}
                          testID={`link-group-toggle-${g.key}`}
                          accessibilityRole="button"
                          accessibilityLabel={`${open ? 'Collapse' : 'Expand'} ${g.displayName}`}
                          accessibilityState={{ expanded: open }}
                        >
                          <Text style={styles.groupName} numberOfLines={1}>
                            {g.displayName}
                          </Text>
                          <Text style={styles.count}>{countText}</Text>
                          <Ionicons
                            name={open ? 'chevron-up' : 'chevron-down'}
                            size={18}
                            color={MUTED}
                          />
                        </TouchableOpacity>
                      </View>

                      {open && (
                        <View style={styles.entries}>
                          {shown.map((e) => {
                            const rowState = stateOf([e], ticked);
                            return (
                              <View key={refKey(e.ref)} style={styles.entryRow}>
                                <Check
                                  state={rowState}
                                  onPress={() => toggle([e])}
                                  label={`${e.gameName}, ${formatShortDate(e.date)}`}
                                  testID={`link-entry-check-${refKey(e.ref)}`}
                                />
                                <View style={styles.entryLeft}>
                                  <Text style={styles.entryName} numberOfLines={1}>
                                    {e.gameName}
                                  </Text>
                                  <Text style={styles.entryDate}>{formatShortDate(e.date)}</Text>
                                </View>
                                <Text style={[styles.entryNet, { color: netColor(e.net) }]}>
                                  {netBalanceDisplay(e.net, formatters(e.currency ?? accountCurrency))}
                                </Text>
                              </View>
                            );
                          })}
                          {hidden.length > 0 && (
                            <View style={styles.entryRow}>
                              <Check
                                state={stateOf(hidden, ticked)}
                                onPress={() => toggle(hidden)}
                                label={olderGamesLabel(distinctGameCount(hidden.map((h) => h.ref)))}
                                testID={`link-hidden-check-${g.key}`}
                              />
                              <Text style={styles.olderText}>
                                {olderGamesLabel(distinctGameCount(hidden.map((h) => h.ref)))}
                              </Text>
                            </View>
                          )}
                        </View>
                      )}
                    </View>
                  );
                })}
              </ScrollView>
            )}

            <View style={styles.footer}>
              <View style={styles.footerButton}>
                <ModalButton title="Cancel" variant="cancel" onPress={onClose} />
              </View>
              {groups.length > 0 && (
                <View style={styles.footerButton}>
                  <ModalButton
                    title={linkButtonLabel(n)}
                    variant="confirm"
                    disabled={n === 0 || busy}
                    onPress={() => onConfirm(tickedRefs)}
                  />
                </View>
              )}
            </View>
          </View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}

type CodeOrNull = CurrencyCode | null;

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#0A0A0A',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderColor: '#242424',
    overflow: 'hidden',
    paddingBottom: 32,
    maxHeight: '90%',
  },
  sheetAccent: { height: 1, backgroundColor: 'rgba(176,114,187,0.15)' },
  header: { paddingHorizontal: 24, paddingTop: 20, paddingBottom: 12, backgroundColor: 'transparent' },
  title: { fontSize: 22, fontWeight: 'bold', color: '#FFFFFF', backgroundColor: 'transparent' },
  subtitle: { fontSize: 13, color: MUTED, marginTop: 2, backgroundColor: 'transparent' },
  list: { paddingHorizontal: 24, paddingBottom: 8, backgroundColor: 'transparent' },
  empty: {
    fontSize: 14,
    color: MUTED,
    paddingHorizontal: 24,
    paddingVertical: 16,
    backgroundColor: 'transparent',
  },
  card: {
    backgroundColor: '#161616',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#242424',
    borderTopColor: 'rgba(176,114,187,0.2)',
    marginBottom: 12,
    overflow: 'hidden',
  },
  groupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    backgroundColor: 'transparent',
  },
  check: { padding: 4, marginRight: 8, backgroundColor: 'transparent' },
  groupTap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingRight: 14,
    backgroundColor: 'transparent',
  },
  groupName: {
    flex: 1,
    fontSize: 17,
    fontWeight: '600',
    color: '#FFFFFF',
    marginRight: 8,
    backgroundColor: 'transparent',
  },
  count: { fontSize: 13, color: MUTED, marginRight: 8, backgroundColor: 'transparent' },
  entries: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#242424',
    paddingVertical: 4,
    backgroundColor: 'transparent',
  },
  entryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingLeft: 12,
    paddingRight: 14,
    backgroundColor: 'transparent',
  },
  entryLeft: { flex: 1, marginRight: 12, backgroundColor: 'transparent' },
  entryName: { fontSize: 14, color: 'rgba(255,255,255,0.92)', backgroundColor: 'transparent' },
  entryDate: { fontSize: 12, color: MUTED, marginTop: 2, backgroundColor: 'transparent' },
  entryNet: { fontSize: 14, fontWeight: '600', backgroundColor: 'transparent' },
  olderText: { flex: 1, fontSize: 14, color: MUTED, backgroundColor: 'transparent' },
  footer: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 24,
    paddingTop: 12,
    backgroundColor: 'transparent',
  },
  footerButton: { flex: 1, backgroundColor: 'transparent' },
});
