import { CONTENT_MAX_WIDTH, contentWidth } from '@/constants/Layout';

describe('contentWidth', () => {
  it('passes phone widths through', () => {
    expect(contentWidth(411)).toBe(411);
  });
  it('stops at the column width', () => {
    expect(CONTENT_MAX_WIDTH).toBe(640);
    expect(contentWidth(640)).toBe(640);
    expect(contentWidth(1024)).toBe(640);
  });
});
