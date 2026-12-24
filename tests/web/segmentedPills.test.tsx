import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SegmentedPills } from '../../src/web/components/ui/SegmentedPills';

const options = [
  { value: 'html', label: '离线网页', shortcut: '1' },
  { value: 'pdf', label: 'PDF', shortcut: '2' },
  { value: 'png', label: '图片', title: '一张图' },
] as const;

describe('SegmentedPills', () => {
  it('marks the selected option and reports clicks and arrow keys', () => {
    const onChange = vi.fn();
    render(<SegmentedPills ariaLabel="格式" value="pdf" options={options} onChange={onChange} />);
    expect(screen.getByRole('radio', { name: 'PDF' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('radio', { name: '图片' }));
    expect(onChange).toHaveBeenLastCalledWith('png');
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('html');
  });

  it('says the key of an option on hover, or what the option says itself', () => {
    render(<SegmentedPills ariaLabel="格式" value="pdf" options={options} onChange={() => {}} />);
    expect(screen.getAllByRole('radio').map((r) => r.title)).toEqual(['离线网页 (1)', 'PDF (2)', '一张图']);
  });

  it('a button at its end is in the same capsule, but neither an option nor reached with the arrow keys', () => {
    const onChange = vi.fn();
    render(<SegmentedPills ariaLabel="格式" value="pdf" options={options} onChange={onChange} trailing={<button type="button">更多</button>} />);
    const group = screen.getByRole('radiogroup');
    const more = screen.getByRole('button', { name: '更多' });
    expect(within(group).queryByRole('button', { name: '更多' })).toBeNull();
    expect(group.parentElement).toContainElement(more);
    fireEvent.keyDown(more, { key: 'ArrowLeft' });
    expect(onChange).not.toHaveBeenCalled();
  });
});
