// What is being written right where it stands: the words of a card, the name of a section.
import { create } from 'zustand';

/** The card whose words are being changed by hand, which of its fields the cursor is put in, and whether it was just made. */
export const useCardEditing = create<{ id: string | null; at: 'title' | 'takeaway' | 'key'; isNew: boolean }>()(() => ({ id: null, at: 'takeaway', isNew: false }));
export const stopEditing = () => useCardEditing.setState({ id: null, at: 'takeaway', isNew: false });

/** The section that is being given a name; ROOT_ID for the paper itself. */
export const useNaming = create<{ id: string | null }>()(() => ({ id: null }));
