import React from 'react';
import { StyleSheet } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

import StatTile, { StatTileGrid } from '@/components/StatTile';
import { Text } from '@/components/Themed';

function render(el: React.ReactElement) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el);
  });
  return r.root;
}

const flat = (n: any) => StyleSheet.flatten(n.props.style) as any;

describe('StatTile', () => {
  const tile = () => (
    <StatTile label="WIN RATE" value="58%" sub="+ €120" width={100} />
  );

  it('renders label, value and sub', () => {
    const texts = render(tile())
      .findAllByType(Text)
      .map((t) => t.props.children);
    expect(texts).toEqual(['WIN RATE', '58%', '+ €120']);
  });

  it('no text in a tile scales its font', () => {
    const texts = render(tile()).findAllByType(Text);
    expect(texts.length).toBe(3);
    for (const t of texts) expect(t.props.adjustsFontSizeToFit).toBeFalsy();
  });

  it('label and value truncate on one line, sub on two', () => {
    const texts = render(tile()).findAllByType(Text);
    expect(texts.map((t) => t.props.numberOfLines)).toEqual([1, 1, 2]);
  });

  it('value uses SpaceMono regular, label uses the system font', () => {
    const texts = render(tile()).findAllByType(Text);
    expect(flat(texts[1]).fontFamily).toBe('SpaceMono');
    expect(flat(texts[1]).fontSize).toBe(17);
    expect([undefined, 'normal', '400']).toContain(flat(texts[1]).fontWeight);
    expect(flat(texts[0]).fontFamily).toBeUndefined();
  });

  it('valueColor colors the value, default is near-white', () => {
    const colored = render(
      <StatTile label="A" value="1" valueColor="#00D66F" width={100} />,
    ).findAllByType(Text)[1];
    expect(flat(colored).color).toBe('#00D66F');
    const plain = render(tile()).findAllByType(Text)[1];
    expect(flat(plain).color).toBe('#EBEBEB');
  });

  it('omits the sub line when sub is null', () => {
    const texts = render(
      <StatTile label="A" value="1" sub={null} width={100} />,
    ).findAllByType(Text);
    expect(texts.length).toBe(2);
  });
});

describe('StatTileGrid', () => {
  const mk = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      key: `k${i}`,
      label: `L${i}`,
      value: `V${i}`,
    }));

  it('three tiles plus two 8pt gaps fit in the width, including a fractional width', () => {
    for (const w of [350, 351.5, 335]) {
      const root = render(<StatTileGrid width={w} tiles={mk(3)} />);
      const tiles = root.findAllByType(StatTile);
      expect(tiles.length).toBe(3);
      for (const t of tiles) {
        const tw = t.props.width;
        expect(tw).toBe(Math.floor((w - 16) / 3));
        expect(3 * tw + 16).toBeLessThanOrEqual(w);
      }
    }
  });

  it('lays out as a wrapping row with an 8pt gap', () => {
    const root = render(<StatTileGrid width={350} tiles={mk(3)} />);
    const host = root.findAll(
      (n) => n.props.style && flat(n).flexWrap === 'wrap',
    )[0];
    expect(flat(host)).toMatchObject({ flexDirection: 'row', gap: 8 });
  });

  it('six tiles render in order', () => {
    const root = render(<StatTileGrid width={350} tiles={mk(6)} />);
    const labels = root.findAllByType(StatTile).map((t) => t.props.label);
    expect(labels).toEqual(['L0', 'L1', 'L2', 'L3', 'L4', 'L5']);
  });
});
