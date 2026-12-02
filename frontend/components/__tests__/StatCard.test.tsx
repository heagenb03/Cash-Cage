import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(global as any).IS_REACT_ACT_ENVIRONMENT = true;

import StatCard from '@/components/StatCard';
import { Text, View } from '@/components/Themed';

function render(el: React.ReactElement) {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el);
  });
  return r.root;
}

const flat = (n: any) => StyleSheet.flatten(n.props.style) as any;

const full = (extra: object = {}) => (
  <StatCard
    label="BIGGEST NIGHT"
    title="Mike"
    detail="Mar 4 · Friday Game"
    value="+$120"
    {...extra}
  />
);

describe('StatCard', () => {
  it('title, detail and value', () => {
    const texts = render(full()).findAllByType(Text);
    expect(texts.map((t) => t.props.children)).toEqual([
      'BIGGEST NIGHT',
      'Mike',
      'Mar 4 · Friday Game',
      '+$120',
    ]);
  });

  it('no title: detail sits alone on the left', () => {
    const texts = render(
      <StatCard label="L" detail="Only detail" value="1" />,
    ).findAllByType(Text);
    expect(texts.map((t) => t.props.children)).toEqual(['L', 'Only detail', '1']);
  });

  it('no detail: no muted line rendered', () => {
    const texts = render(
      <StatCard label="L" title="Mike" value="1" />,
    ).findAllByType(Text);
    expect(texts.map((t) => t.props.children)).toEqual(['L', 'Mike', '1']);
  });

  it('title and detail truncate on one line; nothing scales', () => {
    const texts = render(full()).findAllByType(Text);
    expect(texts.map((t) => t.props.numberOfLines)).toEqual([
      1,
      1,
      1,
      undefined,
    ]);
    for (const t of texts) expect(t.props.adjustsFontSizeToFit).toBeFalsy();
  });

  it('value uses SpaceMono regular; title and detail use the system font', () => {
    const texts = render(full()).findAllByType(Text);
    expect(flat(texts[3]).fontFamily).toBe('SpaceMono');
    expect([undefined, 'normal', '400']).toContain(flat(texts[3]).fontWeight);
    expect(flat(texts[1]).fontFamily).toBeUndefined();
    expect(flat(texts[2]).fontFamily).toBeUndefined();
  });

  it('value color defaults to near-white and can be overridden', () => {
    const plain = render(full()).findAllByType(Text)[3];
    expect(flat(plain).color).toBe('#EBEBEB');
    const colored = render(full({ valueColor: '#00D66F' })).findAllByType(Text)[3];
    expect(flat(colored).color).toBe('#00D66F');
  });

  it('pressing the title calls onPressTitle; a11y label passes through', () => {
    const onPress = jest.fn();
    const root = render(
      full({ onPressTitle: onPress, titleAccessibilityLabel: 'Mike, record' }),
    );
    const p = root.findAllByType(Pressable)[0];
    expect(p.props.accessibilityRole).toBe('button');
    expect(p.props.accessibilityLabel).toBe('Mike, record');
    expect(p.props.hitSlop).toBe(8);
    act(() => p.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('no onPressTitle: no Pressable rendered', () => {
    expect(render(full()).findAllByType(Pressable).length).toBe(0);
  });

  it('tag renders a PRO text and labels the label Text ", Pro"', () => {
    const root = render(full({ tag: true }));
    const texts = root.findAllByType(Text);
    expect(texts.map((t) => t.props.children)).toContain('PRO');
    expect(texts[0].props.accessibilityLabel).toBe('BIGGEST NIGHT, Pro');
  });

  it('no tag: no PRO text and no label override', () => {
    const texts = render(full()).findAllByType(Text);
    expect(texts.map((t) => t.props.children)).not.toContain('PRO');
    expect(texts[0].props.accessibilityLabel).toBeUndefined();
  });

  it('inner views are transparent', () => {
    const root = render(full({ onPressTitle: () => {} }));
    const views = root.findAllByType(View);
    const [card, ...inner] = views;
    expect(flat(card).backgroundColor).toBe('#1A1A1A');
    expect(inner.length).toBeGreaterThan(0);
    for (const v of inner) expect(flat(v).backgroundColor).toBe('transparent');
    for (const t of root.findAllByType(Text))
      expect(flat(t).backgroundColor).toBe('transparent');
  });
});
