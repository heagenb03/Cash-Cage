import React, { useRef } from 'react';
import { StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { isNavLocked } from '@/utils/navLock';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { Text, View } from '@/components/Themed';
import HelpTopicRow from '@/components/HelpTopicRow';
import HudSectionHeader from '@/components/HudSectionHeader';
import { helpSampleRowAction } from '@/utils/sampleEntry';
import { GUIDE_SECTIONS, getTopicsByIds } from '@/constants/helpTopics';
import Colors from '@/constants/Colors';
import { useTrackScreen } from '@/hooks/useTrackScreen';

export default function HowItWorksScreen() {
  const nav = useGuardedRouter();
  const insets = useSafeAreaInsets();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const navigating = useRef(false);
  useTrackScreen('how_it_works_viewed');

  const onSamplePress = () => {
    if (navigating.current || isNavLocked()) return;
    navigating.current = true;
    if (helpSampleRowAction(from) === 'close') {
      if (!nav.back()) navigating.current = false;
      return;
    }
    if (!nav.push('/sample-game-sheet?from=help' as any)) {
      navigating.current = false;
      return;
    }
    // Help stays open under the sample; allow a later tap after it returns.
    setTimeout(() => {
      navigating.current = false;
    }, 600);
  };

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Text style={styles.headerTitle}>HOW IT WORKS</Text>
        <TouchableOpacity
          onPress={() => nav.back()}
          style={styles.closeButton}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Close"
        >
          <Ionicons name="close" size={24} color="#B072BB" />
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <TouchableOpacity
          style={[styles.card, styles.sampleRow]}
          onPress={onSamplePress}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel="See a sample game"
        >
          <Text style={styles.sampleText}>See a sample game</Text>
          <Ionicons name="chevron-forward" size={18} color="#666" />
        </TouchableOpacity>

        {GUIDE_SECTIONS.map((section) => (
          <View key={section.label} style={styles.section}>
            <HudSectionHeader label={section.label} centered />
            <View style={styles.card}>
              {getTopicsByIds(section.ids).map((t, i) => (
                <View key={t.id} style={styles.rowWrap}>
                  {i > 0 && <View style={styles.divider} />}
                  <HelpTopicRow topic={t} context="guide" />
                </View>
              ))}
            </View>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A0A' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 12,
    paddingHorizontal: 16,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    letterSpacing: 2,
    color: Colors.dark.textPrimary,
  },
  closeButton: {
    position: 'absolute',
    right: 12,
    bottom: 8,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  card: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.2)',
    overflow: 'hidden',
  },
  sampleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginBottom: 24,
  },
  sampleText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
  },
  section: { marginBottom: 16, backgroundColor: 'transparent' },
  rowWrap: { backgroundColor: 'transparent' },
  divider: {
    height: 1,
    marginHorizontal: 16,
    backgroundColor: '#2A2A2A',
  },
});
