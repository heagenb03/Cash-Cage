import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import AppModal from '@/components/AppModal';
import ModalButton from '@/components/ModalButton';
import ReminderTimePicker from '@/components/ReminderTimePicker';
import Colors from '@/constants/Colors';
import type { ReminderTime } from '@/utils/reminderSchedule';

interface Props {
  visible: boolean;
  suggestion: ReminderTime;
  onAccept(times: ReminderTime[]): void;
  onNotNow(): void;
}

export default function ReminderAskSheet({ visible, suggestion, onAccept, onNotNow }: Props) {
  // The picker edits a local copy, re-seeded from the suggestion each time the sheet opens
  // (during render, so the first frame already shows it).
  const [times, setTimes] = useState<ReminderTime[]>([suggestion]);
  const [wasVisible, setWasVisible] = useState(visible);
  if (wasVisible !== visible) {
    setWasVisible(visible);
    if (visible) setTimes([suggestion]);
  }

  return (
    <AppModal
      visible={visible}
      onClose={onNotNow}
      title="Want a reminder before game night?"
      dismissOnBackdrop={false}
      footer={
        <View style={styles.buttons}>
          <ModalButton title="Not now" variant="cancel" onPress={onNotNow} />
          <ModalButton title="Turn on reminders" variant="confirm" onPress={() => onAccept(times)} />
        </View>
      }
    >
      <ReminderTimePicker value={times} onChange={setTimes} fallbackHour={suggestion.hour} />
      <Text style={styles.note}>
        We'll also check in if it's been 2 weeks since your last game, and again at 4 and 8 weeks.
      </Text>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: 'row', gap: 12, marginTop: 20 },
  note: { marginTop: 16, fontSize: 14, color: Colors.dark.textPrimary, textAlign: 'center' },
});
