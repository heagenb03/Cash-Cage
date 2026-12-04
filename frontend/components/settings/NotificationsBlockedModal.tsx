import React from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import AppModal from '@/components/AppModal';
import ModalButton from '@/components/ModalButton';
import Colors from '@/constants/Colors';

interface Props {
  visible: boolean;
  onClose(): void;
}

/** Shown when the user tries to turn notifications on while iOS has them blocked. */
export default function NotificationsBlockedModal({ visible, onClose }: Props) {
  const openSettings = () => {
    void Linking.openSettings();
    onClose();
  };

  return (
    <AppModal
      visible={visible}
      onClose={onClose}
      title="Notifications are off"
      footer={
        <View style={styles.buttons}>
          <ModalButton title="Not now" variant="cancel" onPress={onClose} />
          <ModalButton title="Open Settings" variant="confirm" onPress={openSettings} />
        </View>
      }
    >
      <Text style={styles.body}>
        Cash Cage can't send reminders until notifications are on in iOS Settings.
      </Text>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  buttons: { flexDirection: 'row', gap: 12, marginTop: 20 },
  body: { fontSize: 14, color: Colors.dark.textPrimary, textAlign: 'center' },
});
