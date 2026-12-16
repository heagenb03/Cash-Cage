import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View as RNView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { usePreventRemove } from '@react-navigation/native';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { APPCHECK_UPDATE_MESSAGE } from '@/utils/appCheckErrors';
import { REPORT_COPY, REPORT_TEXT_MAX, type ReportType } from '@/constants/report';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrency } from '@/contexts/CurrencyContext';
import { useNetwork } from '@/contexts/NetworkContext';
import { useSingleFlight } from '@/hooks/useSingleFlight';
import { sendReport, type SendReportFailure } from '@/services/reportService';
import { keyboardEventNames } from '@/utils/keyboardEvents';
import { prepareScreenshot } from '@/utils/reportImage';
import { getReportDevice } from '@/utils/reportDevice';

const DANGER = Colors.dark.danger;
/**
 * Height of the custom tab header row above this screen (`height: 48` in the header in
 * `app/(tabs)/_layout.tsx`), below the top safe-area inset. iOS KeyboardAvoidingView measures its
 * frame relative to its parent, so it needs this offset to pad by the true keyboard overlap.
 */
const TAB_HEADER_ROW_HEIGHT = 48;
/** The n / 2000 counter only shows once the text is this close to the limit. */
const COUNTER_FROM = REPORT_TEXT_MAX - 200;

const PLACEHOLDER: Record<ReportType, string> = {
  bug: 'What happened?',
  feature: 'What would you like to see?',
};

/** Space kept between the end of the form (Send) and the keyboard's top edge, in dp. */
const KEYBOARD_GAP = 16;
/** The text box's normal minimum height, in dp. */
const INPUT_MIN_HEIGHT = 130;
/** The least the text box shrinks to while the Android keyboard is up (4 lines), in dp. */
const INPUT_MIN_HEIGHT_FLOOR = 88;
/** Space kept between the top of the ScrollView and the top of the text box, in dp. */
const INPUT_TOP_GAP = 8;
/** How many times one keyboard show may pull the scroll back to the end. */
const MAX_REASSERTS = 5;
/** How long after a keyboard show the form is held at the end, at most, in ms. */
const LIFT_MS = 500;

/**
 * The hold-at-the-end window after a hidden-to-shown keyboard transition (Android). It ends on the
 * first of: a drag, a text change, the keyboard hiding, or the LIFT_MS deadline.
 */
interface Lift {
  active: boolean;
  reasserts: number;
  deadline: ReturnType<typeof setTimeout> | null;
}

/**
 * Android minimum height for the text box while the keyboard is up, in dp. Android keeps the
 * focused text field visible inside the ScrollView: when the end of the form plus the top of the
 * text box do not both fit between the ScrollView's top and the keyboard, it scrolls back up and
 * Send lands under the keyboard. So the box gives up just enough height for both to fit.
 * `band` is the visible height (ScrollView top to keyboard top); `rest` is the content from the
 * bottom of the text box to the bottom of Send.
 */
function inputMinHeightFor(band: number, rest: number): number {
  const fit = Math.floor(band - rest - KEYBOARD_GAP - INPUT_TOP_GAP);
  return Math.max(INPUT_MIN_HEIGHT_FLOOR, Math.min(INPUT_MIN_HEIGHT, fit));
}

/**
 * Android bottom padding for the scroll content while the keyboard is up, in dp.
 *
 * `keyboardScreenY` is `endCoordinates.screenY` from keyboardDidShow: the bottom of the window's
 * visible display frame (the keyboard's top edge), in screen coordinates. `frameBottom` is
 * `pageY + height` from `measure()`, which Fabric reports relative to the React root with no
 * viewport offset; on this full-screen edge-to-edge window the root starts at screen y 0, so both
 * share the screen origin. (`measureInWindow` would not: it subtracts the visible frame's top,
 * i.e. the status bar.) Returns 0 when the keyboard does not reach the ScrollView.
 */
function keyboardPadFor(keyboardScreenY: number, frameBottom: number): number {
  const overlap = frameBottom - keyboardScreenY;
  return overlap > 0 ? Math.ceil(overlap) + KEYBOARD_GAP : 0;
}

const FAILURE_COPY: Record<SendReportFailure, string> = {
  offline: REPORT_COPY.offline,
  'user-limit': REPORT_COPY.userLimit,
  'daily-limit': REPORT_COPY.dailyLimit,
  'app-check': APPCHECK_UPDATE_MESSAGE,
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
  const insets = useSafeAreaInsets();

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
  // Visible height between the ScrollView's top and the keyboard's top, while the keyboard is up.
  const [keyboardBand, setKeyboardBand] = useState(0);
  // Content height from the bottom of the text box to the bottom of Send (layout, in dp).
  const [restBelowInput, setRestBelowInput] = useState(0);
  const layoutRef = useRef({ cardY: 0, inputY: 0, inputH: 0, sendBottom: 0 });
  // After the keyboard opens, scroll to the end as the padding lands and pull the scroll back if
  // something else moves it, but only for a short window (see Lift): afterwards the user's own
  // typing and Android's cursor-follow scroll are left alone.
  const liftRef = useRef<Lift>({ active: false, reasserts: 0, deadline: null });
  const endLift = useCallback(() => {
    const lift = liftRef.current;
    lift.active = false;
    if (lift.deadline !== null) {
      clearTimeout(lift.deadline);
      lift.deadline = null;
    }
  }, []);
  const frameRequestRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (frameRequestRef.current !== null) cancelAnimationFrame(frameRequestRef.current);
      endLift();
    },
    [endLift],
  );
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    let alive = true;
    let shownAt = 0; // bumps on every show/hide, so a late measure result for an old show is dropped
    // Whether this keyboard visit (hide to hide) has armed the lift. Android can fire another
    // show without a hide when the keyboard changes height (emoji panel, suggestion strip); that
    // only updates the padding and never re-arms, or it would jump the view mid-edit.
    let armedThisVisit = false;
    const names = keyboardEventNames(Platform.OS);
    const show = Keyboard.addListener(names.show, (e) => {
      const token = ++shownAt;
      const keyboardTop = e.endCoordinates.screenY;
      // Re-measure on every show: the ScrollView can move or change size between shows.
      frameRef.current?.measure((_x, _y, _w, h, _pageX, pageY) => {
        if (!alive || token !== shownAt) return;
        if (!armedThisVisit) {
          armedThisVisit = true;
          endLift();
          liftRef.current = { active: true, reasserts: 0, deadline: setTimeout(endLift, LIFT_MS) };
        }
        setKeyboardPad(keyboardPadFor(keyboardTop, pageY + h));
        setKeyboardBand(keyboardTop - pageY);
      });
    });
    const hide = Keyboard.addListener(names.hide, () => {
      shownAt += 1;
      armedThisVisit = false;
      endLift();
      setKeyboardPad(0);
      setKeyboardBand(0);
    });
    return () => {
      alive = false;
      show.remove();
      hide.remove();
    };
  }, [endLift]);

  const updateRest = () => {
    const l = layoutRef.current;
    if (l.sendBottom <= 0 || l.inputH <= 0) return;
    const rest = l.sendBottom - (l.cardY + l.inputY + l.inputH);
    setRestBelowInput((prev) => (Math.abs(prev - rest) < 0.5 ? prev : rest));
  };
  const onCardLayout = (e: LayoutChangeEvent) => {
    layoutRef.current.cardY = e.nativeEvent.layout.y;
    updateRest();
  };
  const onInputLayout = (e: LayoutChangeEvent) => {
    layoutRef.current.inputY = e.nativeEvent.layout.y;
    layoutRef.current.inputH = e.nativeEvent.layout.height;
    updateRest();
  };
  const onSendLayout = (e: LayoutChangeEvent) => {
    layoutRef.current.sendBottom = e.nativeEvent.layout.y + e.nativeEvent.layout.height;
    updateRest();
  };
  const inputMinHeight =
    keyboardPad > 0 && keyboardBand > 0 && restBelowInput > 0
      ? inputMinHeightFor(keyboardBand, restBelowInput)
      : INPUT_MIN_HEIGHT;

  const scrollToEndAfterMount = () => {
    // Fabric runs view commands BEFORE the same frame's mount items (MountItemDispatcher), so a
    // scroll sent straight from onContentSizeChange can run against the old, shorter content and
    // be clamped short. One frame later the new content height is mounted.
    if (frameRequestRef.current !== null) cancelAnimationFrame(frameRequestRef.current);
    frameRequestRef.current = requestAnimationFrame(() => {
      frameRequestRef.current = null;
      scrollRef.current?.scrollToEnd({ animated: false });
    });
  };
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const lift = liftRef.current;
    if (keyboardPad <= 0 || !lift.active) return;
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    const end = contentSize.height - layoutMeasurement.height;
    if (end <= 0 || contentOffset.y >= end - 1) return;
    if (lift.reasserts >= MAX_REASSERTS) return;
    lift.reasserts += 1;
    scrollRef.current?.scrollTo({ y: end, animated: false });
  };

  const trimmed = text.trim();

  // usePreventRemove (not a raw beforeRemove listener) also turns off native-stack's iOS edge
  // swipe while it holds, so the swipe cannot pop the screen past the prompt. No prompt when the
  // text is empty, while a send is in flight, or after a successful send (Done leaves freely).
  usePreventRemove(trimmed.length > 0 && !sending && !sent, ({ data }) => {
    Alert.alert('Discard this report?', undefined, [
      { text: 'Keep editing', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => navigation.dispatch(data.action),
      },
    ]);
  });

  const canSend = trimmed.length > 0 && !sending;

  const handleSend = useCallback(async () => {
    if (trimmed.length === 0) return;
    setSending(true);
    setError(null);
    try {
      const result = await sendReport(
        { type, text: trimmed, device: getReportDevice(currency), screenshot: screenshot?.base64 },
        isOnline,
      );
      if (result.ok) {
        // keyboardShouldPersistTaps="handled" leaves the keyboard up after the Send tap.
        Keyboard.dismiss();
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
      keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top + TAB_HEADER_ROW_HEIGHT : 0}
    >
      <RNView ref={frameRef} style={styles.scroll} collapsable={false}>
        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={[styles.scrollContent, keyboardPad > 0 && { paddingBottom: keyboardPad }]}
          onContentSizeChange={() => {
            // Scroll only once the padding is part of the content size, and only during the lift:
            // later growth (line wraps, the counter, the error row) must not jump the view.
            if (keyboardPad > 0 && liftRef.current.active) scrollToEndAfterMount();
          }}
          onScroll={onScroll}
          onScrollBeginDrag={endLift}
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

          <View style={styles.textCard} onLayout={onCardLayout}>
            <TextInput
              testID="report-text"
              style={[styles.textInput, { minHeight: inputMinHeight }]}
              onLayout={onInputLayout}
              value={text}
              onChangeText={(t) => {
                endLift();
                setText(t);
              }}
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
            onLayout={onSendLayout}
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
    minHeight: INPUT_MIN_HEIGHT,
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
