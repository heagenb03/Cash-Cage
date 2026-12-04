import React, { useState } from 'react';
import { StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text, View } from '@/components/Themed';
import { HelpTopic, HelpContext, topicVisual } from '@/constants/helpTopics';
import SwipeHelpVisual from '@/components/SwipeHelpVisual';
import SettlementModesVisual from '@/components/SettlementModesVisual';
import Colors from '@/constants/Colors';

interface Props {
  topic: HelpTopic;
  /** 'guide' = row inside the How It Works group card (no card, no icon). Default 'sheet'. */
  context?: HelpContext;
}

/** One tap-to-expand help topic. Used by the Guide and every HelpSheet. */
export default function HelpTopicRow({ topic, context = 'sheet' }: Props) {
  const [expanded, setExpanded] = useState(false);
  const isGuide = context === 'guide';
  const visual = topicVisual(topic, context);

  return (
    <View style={isGuide ? styles.guideRow : styles.card}>
      <TouchableOpacity
        style={isGuide ? styles.guideHeader : styles.header}
        onPress={() => setExpanded((e) => !e)}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={topic.title}
        accessibilityState={{ expanded }}
      >
        <View style={styles.headerLeft}>
          {!isGuide && <Ionicons name={topic.icon as any} size={20} color="#B072BB" />}
          <Text style={styles.title}>{topic.title}</Text>
        </View>
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={18}
          color="#666"
        />
      </TouchableOpacity>

      {expanded && (
        <View style={isGuide ? styles.guideBody : styles.body}>
          {topic.paragraphs.map((p, i) => (
            <Text key={i} style={styles.paragraph}>
              {p}
            </Text>
          ))}
          {visual === 'swipe' && <SwipeHelpVisual />}
          {visual === 'modes' && <SettlementModesVisual />}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.2)',
    marginBottom: 12,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
  },
  guideRow: { backgroundColor: 'transparent' },
  guideHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 16,
    backgroundColor: 'transparent',
  },
  guideBody: {
    paddingHorizontal: 16,
    paddingBottom: 14,
    backgroundColor: 'transparent',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    backgroundColor: 'transparent',
  },
  title: { fontSize: 15, fontWeight: '600', color: Colors.dark.textPrimary, flex: 1 },
  body: {
    paddingHorizontal: 16,
    paddingBottom: 16,
    backgroundColor: 'transparent',
  },
  paragraph: {
    fontSize: 14,
    lineHeight: 22,
    color: Colors.dark.textPrimary,
    opacity: 0.85,
    marginBottom: 10,
  },
});
