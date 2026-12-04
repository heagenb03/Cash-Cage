import React, { useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';

import { AppModalCard } from '@/components/AppModal';
import ModalButton from '@/components/ModalButton';
import ReminderTimePicker from '@/components/ReminderTimePicker';
import Colors from '@/constants/Colors';
import type { ReminderTime } from '@/utils/reminderSchedule';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

interface Props {
  visible: boolean;
  suggestion: ReminderTime;
  onAccept(t: ReminderTime): void;
  onNotNow(): void;
}

export default function ReminderAskSheet({ visible, suggestion, onAccept, onNotNow }: Props) {
  // The picker edits a local copy, re-seeded from the suggestion each time the sheet opens
  // (during render, so the first frame already shows it).
  const [time, setTime] = useState(suggestion);
  const [wasVisible, setWasVisible] = useState(visible);
  if (wasVisible !== visible) {
    setWasVisible(visible);
    if (visible) setTime(suggestion);
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onNotNow}
    >
      <GestureHandlerRootView style={styles.root}>
        <AppModalCard
          onClose={onNotNow}
          title="Want a reminder before game night?"
          dismissOnBackdrop={false}
          footer={
            <View style={styles.buttons}>
              <ModalButton title="Not now" variant="cancel" onPress={onNotNow} />
              <ModalButton title="Turn on reminders" variant="confirm" onPress={() => onAccept(time)} />
            </View>
          }
        >
          <ReminderTimePicker value={time} onChange={setTime} />
          <Text style={styles.note}>
            We'll also check in once if it's been a few weeks since your last game.
          </Text>
        </AppModalCard>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  buttons: { flexDirection: 'row', gap: 12, marginTop: 20 },
  note: { marginTop: 16, fontSize: 14, color: Colors.dark.textPrimary, textAlign: 'center' },
});
