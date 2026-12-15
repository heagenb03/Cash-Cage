import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View as RNView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation } from 'expo-router';

import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { REPORT_COPY, REPORT_TEXT_MAX, type ReportType } from '@/constants/report';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrency } from '@/contexts/CurrencyContext';
import { useNetwork } from '@/contexts/NetworkContext';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { sendReport, type SendReportFailure } from '@/services/reportService';
import { keyboardEventNames } from '@/utils/keyboardEvents';
import { prepareScreenshot } from '@/utils/reportImage';
import { getReportDevice } from '@/utils/reportDevice';

const DANGER = '#FF3B5C';
/** The n / 2000 counter only shows once the text is this close to the limit. */
const COUNTER_FROM = REPORT_TEXT_MAX - 200;

const PLACEHOLDER: Record<ReportType, string> = {
  bug: 'What happened?',
  feature: 'What would you like to see?',
};

/** Space kept between the end of the form (Send) and the keyboard's top edge, in dp. */
const KEYBOARD_GAP = 16;

/**
 * Android bottom padding for the scroll content while the keyboard is up, in dp.
 *
 * `keyboardScreenY` is `endCoordinates.screenY` from keyboardDidShow: the bottom of the window's
 * visible display frame, which is in screen coordinates. `frameBottom` comes from
 * `measureInWindow`, which React Native reports relative to the TOP of that visible display
 * frame, i.e. shifted up by the status bar on an edge-to-edge window. `topInset`
 * (StatusBar.currentHeight) undoes that shift so both values share the screen origin.
 * Returns 0 when the keyboard does not reach the ScrollView.
 */
function keyboardPadFor(keyboardScreenY: number, frameBottom: number, topInset: number): number {
  const overlap = frameBottom + topInset - keyboardScreenY;
  return overlap > 0 ? Math.ceil(overlap) + KEYBOARD_GAP : 0;
}

const FAILURE_COPY: Record<SendReportFailure, string> = {
  offline: REPORT_COPY.offline,
  'user-limit': REPORT_COPY.userLimit,
  'daily-limit': REPORT_COPY.dailyLimit,
  failed: REPORT_COPY.failed,
};

interface Screenshot {
  base64: string;
  uri: string;
}

/**
 * In-app bug report / feature request. Sends through the submitReport callable; never opens
 * the mail app. A failed send keeps the text and screenshot in the form.
 */
export default function ReportScreen() {
  const { user } = useAuth();
  const { currency } = useCurrency();
  const { isOnline } = useNetwork();
  const navigation = useNavigation();

  const [type, setType] = useState<ReportType>('bug');
  const [text, setText] = useState('');
  const [screenshot, setScreenshot] = useState<Screenshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  // Android is edge-to-edge here: the window is not resized when the keyboard opens, and
  // KeyboardAvoidingView mis-sizes the overlap. Pad the scroll content by exactly how much of the
  // ScrollView the keyboard covers, worked out from window positions; iOS keeps
  // KeyboardAvoidingView.
  const scrollRef = useRef<ScrollView>(null);
  // Plain (non-Themed) view with the ScrollView's bounds, kept as a real native view so it can be
  // measured.
  const frameRef = useRef<RNView>(null);
  const [keyboardPad, setKeyboardPad] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    let alive = true;
    let shownAt = 0; // bumps on every show/hide, so a late measure result for an old show is dropped
    const names = keyboardEventNames(Platform.OS);
    const show = Keyboard.addListener(names.show, (e) => {
      const token = ++shownAt;
      const keyboardTop = e.endCoordinates.screenY;
      // Re-measure on every show: the ScrollView can move or change size between shows.
      frameRef.current?.measureInWindow((_x, y, _w, h) => {
        if (!alive || token !== shownAt) return;
        setKeyboardPad(keyboardPadFor(keyboardTop, y + h, StatusBar.currentHeight ?? 0));
      });
    });
    const hide = Keyboard.addListener(names.hide, () => {
      shownAt += 1;
      setKeyboardPad(0);
    });
    return () => {
      alive = false;
      show.remove();
      hide.remove();
    };
  }, []);

  // The beforeRemove listener is registered once; it reads the latest state through this ref.
  const guardRef = useRef({ dirty: false, sending: false, sent: false });
  guardRef.current = { dirty: text.trim().length > 0, sending, sent };

  useEffect(() => {
    const unsubscribe = navigation.addListener('beforeRemove', (e: any) => {
      const g = guardRef.current;
      if (g.sent || g.sending || !g.dirty) return;
      e.preventDefault();
      Alert.alert('Discard this report?', undefined, [
        { text: 'Keep editing', style: 'cancel' },
        {
          text: 'Discard',
          style: 'destructive',
          onPress: () => navigation.dispatch(e.data.action),
        },
      ]);
    });
    return unsubscribe;
  }, [navigation]);

  const trimmed = text.trim();
  const canSend = trimmed.length > 0 && !sending;

  const handleSend = useCallback(async () => {
    if (trimmed.length === 0) return;
    setSending(true);
    setError(null);
    guardRef.current = { ...guardRef.current, sending: true };
    try {
      const result = await sendReport(
        { type, text: trimmed, device: getReportDevice(currency), screenshot: screenshot?.base64 },
        isOnline,
      );
      if (result.ok) {
        guardRef.current = { ...guardRef.current, sent: true, sending: false };
        setSent(true);
      } else {
        setError(FAILURE_COPY[result.reason]);
      }
    } catch {
      setError(REPORT_COPY.failed);
    } finally {
      setSending(false);
    }
  }, [trimmed, type, currency, screenshot, isOnline]);
  const handleSendOnce = useSingleFlight(handleSend);

  const handlePickScreenshot = useCallback(async () => {
    setError(null);
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: false,
        quality: 1,
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      const prepared = await prepareScreenshot({
        uri: asset.uri,
        width: asset.width,
        height: asset.height,
      });
      if (prepared.ok) {
        setScreenshot({ base64: prepared.base64, uri: prepared.uri });
      } else {
        setScreenshot(null);
        setError(prepared.reason === 'too-large' ? REPORT_COPY.tooLarge : REPORT_COPY.failed);
      }
    } catch {
      setError(REPORT_COPY.failed);
    }
  }, []);
  const handlePickOnce = useSingleFlight(handlePickScreenshot);

  const handleDone = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
  }, [navigation]);

  if (sent) {
    return (
      <View style={styles.container}>
        <View style={styles.successWrap}>
          <View style={styles.checkCircle}>
            <Ionicons name="checkmark" size={36} color="#FFFFFF" />
          </View>
          <Text style={styles.successTitle}>{REPORT_COPY.successTitle}</Text>
          <Text style={styles.replyLine} numberOfLines={2} ellipsizeMode="middle">
            {REPORT_COPY.replyLine(user?.email ?? '')}
          </Text>
        </View>
        <View style={styles.footer}>
          <TouchableOpacity
            testID="report-done"
            style={styles.primaryButton}
            onPress={handleDone}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Done"
          >
            <Text style={styles.primaryButtonText}>Done</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <RNView ref={frameRef} style={styles.scroll} collapsable={false}>
        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={[styles.scrollContent, keyboardPad > 0 && { paddingBottom: keyboardPad }]}
          onContentSizeChange={() => {
            // Scroll only once the padding is part of the content size, not on a timer.
            if (keyboardPad > 0) scrollRef.current?.scrollToEnd({ animated: true });
          }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.segment}>
            {(['bug', 'feature'] as const).map((t) => {
              const selected = type === t;
              return (
                <TouchableOpacity
                  key={t}
                  testID={`report-type-${t}`}
                  style={[styles.segmentItem, selected && styles.segmentItemSelected]}
                  onPress={() => setType(t)}
                  activeOpacity={0.8}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.segmentLabel, selected && styles.segmentLabelSelected]}>
                    {t === 'bug' ? 'Bug' : 'Feature'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.textCard}>
            <TextInput
              testID="report-text"
              style={styles.textInput}
              value={text}
              onChangeText={setText}
              placeholder={PLACEHOLDER[type]}
              placeholderTextColor={Colors.dark.textMuted}
              multiline
              textAlignVertical="top"
              maxLength={REPORT_TEXT_MAX}
              editable={!sending}
            />
            {text.length >= COUNTER_FROM ? (
              <Text style={styles.counter}>
                {text.length} / {REPORT_TEXT_MAX}
              </Text>
            ) : null}
          </View>

          {screenshot ? (
            <View style={styles.attachedRow}>
              <Image source={{ uri: screenshot.uri }} style={styles.thumb} />
              <Text style={styles.attachedLabel}>Screenshot attached</Text>
              <TouchableOpacity
                testID="report-remove-screenshot"
                onPress={() => setScreenshot(null)}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                accessibilityRole="button"
                accessibilityLabel="Remove screenshot"
                disabled={sending}
              >
                <Ionicons name="close-circle" size={26} color="#B072BB" />
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              testID="report-add-screenshot"
              style={styles.addButton}
              onPress={handlePickOnce}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Add screenshot"
              disabled={sending}
            >
              <Ionicons name="image-outline" size={22} color="#B072BB" />
              <Text style={styles.addButtonText}>Add screenshot</Text>
            </TouchableOpacity>
          )}

          {error ? (
            <View style={styles.errorRow}>
              <Ionicons name="alert-circle" size={20} color={DANGER} />
              <Text testID="report-error" style={styles.errorText}>
                {error}
              </Text>
            </View>
          ) : null}

          <TouchableOpacity
            testID="report-send"
            style={[styles.primaryButton, !canSend && styles.primaryButtonDisabled]}
            onPress={handleSendOnce}
            disabled={!canSend}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: !canSend }}
          >
            <Text style={styles.primaryButtonText}>{sending ? 'Sending…' : 'Send'}</Text>
          </TouchableOpacity>
        </ScrollView>
      </RNView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A0A' },
  scroll: { flex: 1 },
  scrollContent: { padding: 20, paddingBottom: 40 },

  segment: {
    flexDirection: 'row',
    backgroundColor: '#1A1A1A',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.2)',
    padding: 4,
    marginBottom: 16,
  },
  segmentItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: 'transparent',
  },
  segmentItemSelected: {
    backgroundColor: '#49264F',
    borderColor: '#B072BB',
  },
  segmentLabel: {
    fontSize: 16,
    fontWeight: '500',
    color: Colors.dark.textMuted,
    backgroundColor: 'transparent',
  },
  segmentLabelSelected: { color: '#FFFFFF', fontWeight: '600' },

  textCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.2)',
    padding: 16,
    marginBottom: 16,
  },
  textInput: {
    minHeight: 130,
    fontSize: 16,
    lineHeight: 22,
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
  },
  counter: {
    alignSelf: 'flex-end',
    marginTop: 8,
    fontSize: 12,
    color: Colors.dark.textMuted,
    backgroundColor: 'transparent',
  },

  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#B072BB',
    marginBottom: 16,
  },
  addButtonText: {
    fontSize: 16,
    fontWeight: '500',
    color: '#B072BB',
    backgroundColor: 'transparent',
  },
  attachedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#1A1A1A',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(176,114,187,0.2)',
    padding: 12,
    marginBottom: 16,
  },
  thumb: { width: 56, height: 56, borderRadius: 8, backgroundColor: '#0A0A0A' },
  attachedLabel: {
    flex: 1,
    fontSize: 15,
    color: Colors.dark.textPrimary,
    backgroundColor: 'transparent',
  },

  errorRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginBottom: 12,
    backgroundColor: 'transparent',
  },
  errorText: {
    flex: 1,
    fontSize: 15,
    lineHeight: 20,
    color: DANGER,
    backgroundColor: 'transparent',
  },

  primaryButton: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 16,
    backgroundColor: '#B072BB',
  },
  primaryButtonDisabled: { opacity: 0.4 },
  primaryButtonText: {
    fontSize: 17,
    fontWeight: '600',
    color: '#FFFFFF',
    backgroundColor: 'transparent',
  },

  successWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    backgroundColor: 'transparent',
  },
  checkCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#49264F',
    borderWidth: 1,
    borderColor: '#B072BB',
    marginBottom: 20,
  },
  successTitle: {
    fontSize: 22,
    fontWeight: '600',
    color: Colors.dark.textPrimary,
    textAlign: 'center',
    marginBottom: 8,
    backgroundColor: 'transparent',
  },
  replyLine: {
    fontSize: 15,
    color: Colors.dark.textMuted,
    textAlign: 'center',
    backgroundColor: 'transparent',
  },
  footer: { padding: 20, paddingBottom: 32, backgroundColor: 'transparent' },
});
