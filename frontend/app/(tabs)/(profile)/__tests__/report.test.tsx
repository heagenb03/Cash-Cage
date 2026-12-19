/**
 * In-app report screen: whitespace gate, single-flight Send, type toggle, screenshot pick/remove,
 * failure copy (text kept), success view with reply line, guarded Done, and the discard prompt.
 * Queried by testID/text: react-native-web rewrites accessibility props under jest-expo/node.
 */
import React from 'react';
import { Alert, Keyboard, Platform } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;
(global as any).document = { activeElement: null };

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// react-native-web's Image touches window.Image, which does not exist under jest-expo/node.
jest.mock('react-native-web/dist/exports/Image', () => ({ __esModule: true, default: () => null }));

const mockSendReport = jest.fn();
jest.mock('@/services/reportService', () => ({ sendReport: (...a: any[]) => mockSendReport(...a) }));

const mockPrepare = jest.fn();
jest.mock('@/utils/reportImage', () => ({ prepareScreenshot: (...a: any[]) => mockPrepare(...a) }));

const mockPick = jest.fn();
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: (...a: any[]) => mockPick(...a),
}));

const DEVICE = { appVersion: '2.1.1', profile: 'dev', platform: 'ios', osVersion: '18', model: 'iPhone', currency: 'USD' };
jest.mock('@/utils/reportDevice', () => ({ getReportDevice: () => DEVICE }));

jest.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { email: 'me@example.com' } }) }));
jest.mock('@/contexts/CurrencyContext', () => ({ useCurrency: () => ({ currency: 'USD' }) }));
let mockOnline = true;
jest.mock('@/contexts/NetworkContext', () => ({ useNetwork: () => ({ isOnline: mockOnline }) }));

const mockGoBack = jest.fn();
const mockDispatch = jest.fn();
const mockSetOptions = jest.fn();
const mockNavigation = {
  canGoBack: () => true,
  goBack: (...a: any[]) => mockGoBack(...a),
  dispatch: (...a: any[]) => mockDispatch(...a),
  setOptions: (...a: any[]) => mockSetOptions(...a),
};
jest.mock('expo-router', () => ({
  useNavigation: () => mockNavigation,
  useRouter: () => ({ push: jest.fn(), back: jest.fn() }),
}));
// The latest usePreventRemove arguments from the screen's last render.
let mockPreventRemove: { prevent: boolean; cb: (e: { data: { action: any } }) => void } | null = null;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  usePreventRemove: (prevent: boolean, cb: any) => {
    mockPreventRemove = { prevent, cb };
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));

import ReportScreen from '@/app/(tabs)/(profile)/report';
import { REPORT_COPY, REPORT_TEXT_MAX } from '@/constants/report';

const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

let tree: TestRenderer.ReactTestRenderer;

const byId = (id: string) => tree.root.findAll((n) => n.props.testID === id);
const first = (id: string) => {
  const found = byId(id);
  if (found.length === 0) throw new Error(`no node ${id}`);
  return found[0];
};
const texts = () =>
  JSON.stringify(tree.toJSON());

async function mount() {
  await act(async () => {
    tree = TestRenderer.create(<ReportScreen />);
  });
}
async function typeText(t: string) {
  await act(async () => {
    first('report-text').props.onChangeText(t);
  });
}
async function press(id: string) {
  await act(async () => {
    first(id).props.onPress?.();
  });
}
const sendDisabled = () => {
  const n = first('report-send');
  return n.props.disabled === true || n.props['aria-disabled'] === true || n.props.accessibilityState?.disabled === true;
};

beforeEach(async () => {
  jest.clearAllMocks();
  alertSpy.mockImplementation(() => {});
  mockOnline = true;
  mockPreventRemove = null;
  mockSendReport.mockResolvedValue({ ok: true });
  await mount();
});

describe('report screen', () => {
  it('disables Send for empty and whitespace-only text', async () => {
    expect(sendDisabled()).toBe(true);
    await typeText('   \n ');
    expect(sendDisabled()).toBe(true);
    await press('report-send');
    expect(mockSendReport).not.toHaveBeenCalled();
    await typeText('hi');
    expect(sendDisabled()).toBe(false);
  });

  it('sends trimmed text as a bug with the device and online flag', async () => {
    await typeText('  app froze  ');
    await press('report-send');
    expect(mockSendReport).toHaveBeenCalledTimes(1);
    expect(mockSendReport).toHaveBeenCalledWith(
      { type: 'bug', text: 'app froze', device: DEVICE, screenshot: undefined },
      true,
    );
  });

  it('passes the offline flag through', async () => {
    mockOnline = false;
    await mount();
    await typeText('x');
    await press('report-send');
    expect(mockSendReport.mock.calls[0][1]).toBe(false);
  });

  it('two quick Send presses call sendReport once', async () => {
    let resolve!: (v: any) => void;
    mockSendReport.mockReturnValue(new Promise((r) => { resolve = r; }));
    await typeText('hello');
    await act(async () => {
      first('report-send').props.onPress();
      first('report-send').props.onPress();
    });
    expect(mockSendReport).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolve({ ok: true });
    });
  });

  it('Feature changes the placeholder and the sent type', async () => {
    expect(first('report-text').props.placeholder).toBe('What happened?');
    await press('report-type-feature');
    expect(first('report-text').props.placeholder).toBe('What would you like to see?');
    await typeText('dark mode');
    await press('report-send');
    expect(mockSendReport.mock.calls[0][0].type).toBe('feature');
  });

  it('enforces maxLength on the text input', () => {
    expect(first('report-text').props.maxLength).toBe(REPORT_TEXT_MAX);
  });

  describe('screenshot', () => {
    const asset = { uri: 'file:///a.png', width: 100, height: 200 };
    beforeEach(() => {
      mockPick.mockResolvedValue({ canceled: false, assets: [asset] });
    });

    it('picks with the expected options and sends the accepted image', async () => {
      mockPrepare.mockResolvedValue({ ok: true, base64: 'QUJD', uri: 'file:///thumb.jpg' });
      await typeText('see pic');
      await press('report-add-screenshot');
      expect(mockPick).toHaveBeenCalledWith({ mediaTypes: ['images'], allowsMultipleSelection: false, quality: 1 });
      expect(mockPrepare).toHaveBeenCalledWith({ uri: asset.uri, width: 100, height: 200 });
      await press('report-send');
      expect(mockSendReport.mock.calls[0][0].screenshot).toBe('QUJD');
    });

    it('removing the screenshot sends none', async () => {
      mockPrepare.mockResolvedValue({ ok: true, base64: 'QUJD', uri: 'file:///thumb.jpg' });
      await typeText('see pic');
      await press('report-add-screenshot');
      await press('report-remove-screenshot');
      expect(byId('report-remove-screenshot')).toHaveLength(0);
      await press('report-send');
      expect(mockSendReport.mock.calls[0][0].screenshot).toBeUndefined();
    });

    it('shows the too-large copy and keeps no image', async () => {
      mockPrepare.mockResolvedValue({ ok: false, reason: 'too-large' });
      await press('report-add-screenshot');
      expect(texts()).toContain(REPORT_COPY.tooLarge);
      expect(byId('report-remove-screenshot')).toHaveLength(0);
    });

    it('a cancelled pick changes nothing', async () => {
      mockPick.mockResolvedValue({ canceled: true, assets: null });
      await press('report-add-screenshot');
      expect(mockPrepare).not.toHaveBeenCalled();
      expect(byId('report-remove-screenshot')).toHaveLength(0);
    });
  });

  describe('failures keep the text', () => {
    const cases: Array<['offline' | 'user-limit' | 'daily-limit' | 'failed', string]> = [
      ['offline', REPORT_COPY.offline],
      ['user-limit', REPORT_COPY.userLimit],
      ['daily-limit', REPORT_COPY.dailyLimit],
      ['failed', REPORT_COPY.failed],
    ];
    it.each(cases)('%s', async (reason, copy) => {
      mockSendReport.mockResolvedValue({ ok: false, reason });
      mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///a.png', width: 100, height: 200 }] });
      mockPrepare.mockResolvedValue({ ok: true, base64: 'QUJD', uri: 'file:///thumb.jpg' });
      await typeText('keep me');
      await press('report-add-screenshot');
      await press('report-send');
      expect(texts()).toContain(JSON.stringify(copy).slice(1, -1));
      expect(first('report-text').props.value).toBe('keep me');
      // The picked screenshot survives the failed send.
      expect(byId('report-remove-screenshot').length).toBeGreaterThan(0);
    });
  });

  describe('success', () => {
    it('shows the title and reply line only after sending, and Done leaves without a prompt', async () => {
      const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
      try {
        expect(texts()).not.toContain('We may reply to');
        await typeText('works');
        await press('report-send');
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(texts()).toContain(REPORT_COPY.successTitle);
        expect(texts()).toContain('We may reply to me@example.com');
        expect(mockPreventRemove?.prevent).toBe(false);
        await press('report-done');
        expect(mockGoBack).toHaveBeenCalledTimes(1);
        expect(alertSpy).not.toHaveBeenCalled();
      } finally {
        dismiss.mockRestore();
      }
    });
  });

  describe('discard prompt', () => {
    const ACTION = { type: 'POP' };
    // usePreventRemove only calls back while it holds (header back arrow, Android back).
    const holds = () => mockPreventRemove?.prevent === true;
    const leave = () => {
      if (holds()) mockPreventRemove!.cb({ data: { action: ACTION } });
    };
    const buttons = () => (alertSpy.mock.calls[0] as any)[2] as Array<{ text: string; onPress?: () => void }>;

    it('does not hold when the text is empty or whitespace', async () => {
      expect(holds()).toBe(false);
      await typeText('  \n');
      expect(holds()).toBe(false);
    });

    it('prompts with Keep editing / Discard when text is unsent', async () => {
      await typeText('draft');
      expect(holds()).toBe(true);
      leave();
      const [title] = alertSpy.mock.calls[0] as any;
      expect(title).toBe('Discard this report?');
      expect(buttons().map((b) => b.text)).toEqual(['Keep editing', 'Discard']);
    });

    it('Discard dispatches the blocked action; Keep editing does not', async () => {
      await typeText('draft');
      leave();
      buttons()[0].onPress?.();
      expect(mockDispatch).not.toHaveBeenCalled();
      buttons()[1].onPress?.();
      expect(mockDispatch).toHaveBeenCalledTimes(1);
      expect(mockDispatch).toHaveBeenCalledWith(ACTION);
    });

    it('does not hold while a send is in flight', async () => {
      mockSendReport.mockReturnValue(new Promise(() => {}));
      await typeText('draft');
      await press('report-send');
      expect(holds()).toBe(false);
    });
  });

  describe('android keyboard', () => {
    const realOS = Platform.OS;
    const g = global as any;
    const realRaf = g.requestAnimationFrame;
    const realCancel = g.cancelAnimationFrame;
    let raf: jest.Mock;
    let addListenerSpy: jest.SpyInstance | null = null;

    beforeEach(() => {
      // Only setTimeout/clearTimeout are faked (the lift deadline); React's act needs the rest.
      jest.useFakeTimers({
        doNotFake: [
          'Date', 'hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame',
          'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate',
          'clearImmediate', 'setInterval', 'clearInterval',
        ],
      });
      // No requestAnimationFrame in this test environment; run the frame callback at once.
      raf = jest.fn((cb: (t: number) => void) => {
        cb(0);
        return 1;
      });
      g.requestAnimationFrame = raf;
      g.cancelAnimationFrame = jest.fn();
    });
    afterEach(() => {
      addListenerSpy?.mockRestore();
      addListenerSpy = null;
      g.requestAnimationFrame = realRaf;
      g.cancelAnimationFrame = realCancel;
      jest.useRealTimers();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
    });

    // From the SE-sized emulator shots (2 px/dp): keyboard top 737 px = 368.5 dp, ScrollView
    // bottom = tab bar top 1189 px = 594.5 dp, ScrollView top = header bottom ~200 px = 100 dp.
    const FRAME = { pageY: 100, h: 494.5 }; // bottom 594.5 dp

    async function mountAndroid() {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      const handlers: Record<string, (e?: any) => void> = {};
      addListenerSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, cb: any) => {
        handlers[name] = cb;
        return { remove: jest.fn() };
      }) as any);
      const measure = jest.fn(
        (cb: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void) =>
          cb(0, 0, 375, FRAME.h, 0, FRAME.pageY),
      );
      const scrollTo = jest.fn();
      const scrollToEnd = jest.fn();
      // react-native-web assigns its own methods onto the host node; keep ours.
      const createNodeMock = () => {
        const node: any = {};
        Object.defineProperty(node, 'measure', { get: () => measure, set: () => {} });
        Object.defineProperty(node, 'scrollTo', { get: () => scrollTo, set: () => {} });
        Object.defineProperty(node, 'scrollToEnd', { get: () => scrollToEnd, set: () => {} });
        return node;
      };
      await act(async () => {
        tree.unmount();
        // The installed typings omit the options argument; the renderer honors it.
        tree = (TestRenderer.create as any)(<ReportScreen />, { createNodeMock });
      });
      const scroll = () => tree.root.findAll((n) => n.props.keyboardShouldPersistTaps === 'handled')[0];
      const pads = () =>
        [scroll().props.contentContainerStyle]
          .flat(3)
          .filter(Boolean)
          .map((s: any) => s.paddingBottom)
          .filter((v: any) => v !== undefined);
      return { handlers, measure, scroll, pads, scrollTo, scrollToEnd };
    }

    const show = async (handlers: Record<string, (e?: any) => void>) => {
      await act(async () => {
        handlers.keyboardDidShow({ endCoordinates: { screenY: 368.5, height: 274.5 } });
      });
    };
    const hide = async (handlers: Record<string, (e?: any) => void>) => {
      await act(async () => {
        handlers.keyboardDidHide();
      });
    };
    const grow = async (scroll: () => any, h: number) => {
      await act(async () => {
        scroll().props.onContentSizeChange(375, h);
      });
    };
    const scrollEvent = (y: number) => ({
      nativeEvent: {
        contentOffset: { x: 0, y },
        contentSize: { width: 375, height: 700 },
        layoutMeasurement: { width: 375, height: 494.5 },
      },
    });

    it('pads by the measured overlap of keyboard and ScrollView plus 16, and clears it on hide', async () => {
      const { handlers, measure, pads } = await mountAndroid();
      expect(pads()).toEqual([40]);
      await show(handlers);
      expect(measure).toHaveBeenCalledTimes(1);
      // overlap = 594.5 - 368.5 = 226 -> 226 + 16; Send ends 16 dp above the keyboard.
      expect(pads()).toEqual([40, 242]);
      await hide(handlers);
      expect(pads()).toEqual([40]);
      // Re-measured on every show.
      await show(handlers);
      expect(measure).toHaveBeenCalledTimes(2);
      expect(pads()).toEqual([40, 242]);
    });

    it('adds no padding when the keyboard does not reach the ScrollView', async () => {
      const { handlers, pads } = await mountAndroid();
      await act(async () => {
        // Keyboard top below the frame's screen bottom (594.5).
        handlers.keyboardDidShow({ endCoordinates: { screenY: 600, height: 60 } });
      });
      expect(pads()).toEqual([40]);
    });

    const layout = (n: any, y: number, height: number) =>
      act(async () => {
        n.props.onLayout({ nativeEvent: { layout: { x: 0, y, width: 335, height } } });
      });
    const inputMinHeight = () =>
      [first('report-text').props.style].flat(3).filter(Boolean).reduce((m: any, s: any) => s.minHeight ?? m, undefined);

    it('shrinks the text box just enough for its top and Send to fit above the keyboard', async () => {
      const { handlers } = await mountAndroid();
      // The text card: the innermost node with an onLayout that contains the text box (the
      // ScrollView's content container also has one, for onContentSizeChange).
      const cardNode = tree.root
        .findAll(
          (n) =>
            typeof n.props.onLayout === 'function' &&
            n.props.testID !== 'report-text' &&
            n.findAll((c) => c.props.testID === 'report-text').length > 0,
        )
        .pop()!;
      await layout(cardNode, 90, 164);
      await layout(first('report-text'), 17, 130);
      const send = byId('report-send').find((n) => typeof n.props.onLayout === 'function')!;
      await layout(send, 338, 54); // rest below the box = 392 - (90 + 17 + 130) = 155
      expect(inputMinHeight()).toBe(130);
      await show(handlers);
      // band 368.5 - 100 = 268.5; 268.5 - 155 - 16 - 8 = 89.5 -> 89
      expect(inputMinHeight()).toBe(89);
      await hide(handlers);
      expect(inputMinHeight()).toBe(130);
    });

    const inputMaxHeight = () =>
      [first('report-text').props.style].flat(3).filter(Boolean).reduce((m: any, s: any) => s.maxHeight ?? m, undefined);

    it('caps the text box at its min height so it scrolls inside (bug-774)', async () => {
      const { handlers } = await mountAndroid();
      const cardNode = tree.root
        .findAll(
          (n) =>
            typeof n.props.onLayout === 'function' &&
            n.props.testID !== 'report-text' &&
            n.findAll((c) => c.props.testID === 'report-text').length > 0,
        )
        .pop()!;
      await layout(cardNode, 90, 164);
      await layout(first('report-text'), 17, 130);
      const send = byId('report-send').find((n) => typeof n.props.onLayout === 'function')!;
      await layout(send, 338, 54);
      expect(inputMaxHeight()).toBe(130);
      expect(first('report-text').props.scrollEnabled).not.toBe(false);
      await show(handlers);
      expect(inputMinHeight()).toBe(89);
      expect(inputMaxHeight()).toBe(89);
      await hide(handlers);
      expect(inputMaxHeight()).toBe(130);
    });

    it('scrolls to the end without animation one frame after the content grows', async () => {
      const { handlers, scroll, scrollToEnd } = await mountAndroid();
      await grow(scroll, 600);
      expect(scrollToEnd).not.toHaveBeenCalled(); // keyboard down
      await show(handlers);
      await grow(scroll, 800);
      expect(raf).toHaveBeenCalled();
      expect(scrollToEnd).toHaveBeenCalledWith({ animated: false });
    });

    it('does not scroll on content growth after a text change', async () => {
      const { handlers, scroll, scrollToEnd } = await mountAndroid();
      await show(handlers);
      await typeText('a line that wraps');
      await grow(scroll, 820);
      expect(scrollToEnd).not.toHaveBeenCalled();
    });

    it('does not scroll on content growth after a drag', async () => {
      const { handlers, scroll, scrollToEnd } = await mountAndroid();
      await show(handlers);
      await act(async () => scroll().props.onScrollBeginDrag());
      await grow(scroll, 820);
      expect(scrollToEnd).not.toHaveBeenCalled();
    });

    it('does not scroll on content growth after the lift deadline', async () => {
      const { handlers, scroll, scrollToEnd } = await mountAndroid();
      await show(handlers);
      await act(async () => {
        jest.advanceTimersByTime(499);
      });
      await grow(scroll, 800);
      expect(scrollToEnd).toHaveBeenCalledTimes(1); // still inside the lift
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      await grow(scroll, 820);
      expect(scrollToEnd).toHaveBeenCalledTimes(1);
    });

    it('a second show without a hide does not re-arm the lift; hide then show does', async () => {
      const { handlers, scroll, scrollToEnd, pads } = await mountAndroid();
      await show(handlers);
      await typeText('typing'); // ends the lift
      // Keyboard height change (emoji panel): another show with no hide; padding still updates.
      await act(async () => {
        handlers.keyboardDidShow({ endCoordinates: { screenY: 300.5, height: 342.5 } });
      });
      expect(pads()).toEqual([40, 294 + 16]);
      await grow(scroll, 820);
      expect(scrollToEnd).not.toHaveBeenCalled();
      await hide(handlers);
      await show(handlers);
      await grow(scroll, 840);
      expect(scrollToEnd).toHaveBeenCalledTimes(1);
    });

    it('pulls a scroll that lands short of the end back, until the user drags', async () => {
      const { handlers, scroll, scrollTo } = await mountAndroid();
      await act(async () => scroll().props.onScroll(scrollEvent(50)));
      expect(scrollTo).not.toHaveBeenCalled(); // keyboard down
      await show(handlers);
      await act(async () => scroll().props.onScroll(scrollEvent(205.5)));
      expect(scrollTo).not.toHaveBeenCalled(); // already at the end
      await act(async () => scroll().props.onScroll(scrollEvent(120)));
      expect(scrollTo).toHaveBeenCalledWith({ y: 205.5, animated: false });
      await act(async () => scroll().props.onScrollBeginDrag());
      await act(async () => scroll().props.onScroll(scrollEvent(80)));
      expect(scrollTo).toHaveBeenCalledTimes(1);
    });

    it('stops pulling back after a text change', async () => {
      const { handlers, scroll, scrollTo } = await mountAndroid();
      await show(handlers);
      await typeText('x');
      await act(async () => scroll().props.onScroll(scrollEvent(120)));
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('stops pulling back after five attempts per keyboard show', async () => {
      const { handlers, scroll, scrollTo } = await mountAndroid();
      await show(handlers);
      for (let i = 0; i < 8; i += 1) {
        await act(async () => scroll().props.onScroll(scrollEvent(100)));
      }
      expect(scrollTo).toHaveBeenCalledTimes(5);
    });
  });
});

describe('edge swipe (bug-775)', () => {
  const lastGesture = () => mockSetOptions.mock.calls.at(-1)?.[0]?.gestureEnabled;

  it('turns the swipe off while there is unsent text', async () => {
    expect(lastGesture()).toBe(true);
    await typeText('x');
    expect(lastGesture()).toBe(false);
  });

  it('turns it back on when the text is cleared', async () => {
    await typeText('x');
    await typeText('  ');
    expect(lastGesture()).toBe(true);
  });

  it('turns it back on after a successful send', async () => {
    await typeText('x');
    await press('report-send');
    expect(mockSendReport).toHaveBeenCalledTimes(1);
    expect(lastGesture()).toBe(true);
  });

  it('restores it on unmount', async () => {
    await typeText('x');
    expect(lastGesture()).toBe(false);
    await act(async () => {
      tree.unmount();
    });
    expect(lastGesture()).toBe(true);
  });
});
