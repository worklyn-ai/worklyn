import { createContext, useContext } from 'react';

/** Whether a page is in a pane of the desktop app (D231), where the frame has its title. */
export const OnDesk = createContext(false);
export const useOnDesk = () => useContext(OnDesk);
