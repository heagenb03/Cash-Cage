import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('react-native-reanimated', () => ({ runOnJS: (fn: any) => fn }));
jest.mock('react-native-gesture-handler', () => {
  const build = () => {
    const g: Record<string, any> = {};
    [
      'maxDuration', 'maxDistance', 'hitSlop', 'enabled',
      'onBegin', 'onEnd', 'onFinalize', 'requireExternalGestureToFail',
    ].forEach((m) => { g[m] = () => g; });
    return g;
  };
  return {
    Gesture: { Tap: build },
    GestureDetector: ({ children }: { children: React.ReactNode }) => children,
    TouchableOpacity: require('react-native').TouchableOpacity,
  };
});
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import SavedPlayerCard from '@/components/SavedPlayerCard';
import { SavedPlayer } from '@/services/savedPlayersService';

const player: SavedPlayer = { id: 'sp1', name: 'Ada' };
const noop = () => {};

const texts = (node: any, out: string[] = []): string[] => {
  if (node == null) return out;
  if (typeof node === 'string') { out.push(node); return out; }
  if (Array.isArray(node)) { node.forEach((n) => texts(n, out)); return out; }
  if (node.children) node.children.forEach((c: any) => texts(c, out));
  return out;
};

const mount = async (onLinkPastGames?: (p: SavedPlayer) => void) => {
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(
      <SavedPlayerCard
        player={player}
        onRename={noop}
        onEditPayment={noop}
        onDelete={noop}
        onLinkPastGames={onLinkPastGames}
        reduceMotion
      />,
    );
  });
  return tree;
};

describe('SavedPlayerCard Link past games link', () => {
  it('renders when onLinkPastGames is passed', async () => {
    const tree = await mount(jest.fn());
    expect(texts(tree.toJSON())).toContain('Link past games');
  });

  it('is absent without onLinkPastGames', async () => {
    const tree = await mount();
    expect(texts(tree.toJSON())).not.toContain('Link past games');
  });

  it('calls onLinkPastGames with the player on press', async () => {
    const onLink = jest.fn();
    const tree = await mount(onLink);
    const node = tree.root.findAll(
      (n: any) => n.props.accessibilityLabel === 'Link past games for Ada' && !!n.props.onPress,
    )[0];
    await act(async () => { node.props.onPress(); });
    expect(onLink).toHaveBeenCalledWith(player);
  });
});
