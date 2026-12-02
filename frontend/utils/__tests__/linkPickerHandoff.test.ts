import { createPickerHandoff } from '../linkPickerHandoff';

describe('createPickerHandoff', () => {
  it('on iOS closes the sheet but waits for its dismissal before opening', () => {
    const open = jest.fn();
    const close = jest.fn();
    const h = createPickerHandoff<string>('ios', open);
    h.request('mike', close);
    expect(close).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    h.onDismiss();
    expect(open).toHaveBeenCalledWith('mike');
  });

  it('on iOS a dismissal opens it only once', () => {
    const open = jest.fn();
    const h = createPickerHandoff<string>('ios', open);
    h.request('mike', () => {});
    h.onDismiss();
    h.onDismiss();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('a plain close with no pending target opens nothing', () => {
    const open = jest.fn();
    const h = createPickerHandoff<string>('ios', open);
    h.onDismiss();
    expect(open).not.toHaveBeenCalled();
  });

  it('a reset (sheet reopened) drops the pending target so the later dismiss opens nothing', () => {
    const open = jest.fn();
    const h = createPickerHandoff<string>('ios', open);
    h.request('mike', () => {});
    h.reset();
    h.onDismiss();
    expect(open).not.toHaveBeenCalled();
  });

  it('on Android closes the sheet and opens right away; a later dismiss is a no-op', () => {
    const open = jest.fn();
    const close = jest.fn();
    const h = createPickerHandoff<string>('android', open);
    h.request('mike', close);
    expect(close).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('mike');
    h.onDismiss();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('paywall target waits for onDismiss on ios', () => {
    type T = { kind: 'link'; player: string } | { kind: 'paywall'; message: string };
    const open = jest.fn();
    const close = jest.fn();
    const target: T = { kind: 'paywall', message: 'm' };
    const ios = createPickerHandoff<T>('ios', open);
    ios.request(target, close);
    expect(close).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    ios.onDismiss();
    expect(open).toHaveBeenCalledWith(target);

    const openA = jest.fn();
    const closeA = jest.fn();
    const android = createPickerHandoff<T>('android', openA);
    android.request(target, closeA);
    expect(closeA).toHaveBeenCalledTimes(1);
    expect(openA).toHaveBeenCalledWith(target);
  });
});
